import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createConsent } from "./headless.js";
import { noRestrictions } from "./types.js";
import type { ConsentController, PublicConfig, ReceiptRequest, RegionSelection } from "./types.js";
import {
  regionalProfiles,
  previewRegion,
  applicableProfiles,
  regionalNotices,
  regionalRulesVersion,
  serviceRestricted,
} from "./regional.js";
import { validRegionSelection, validatePolicy } from "./validation.js";

const all = { preferences: true, analytics: true, marketing: true };
const optOut = { sale: true, sharing: true, targeted_advertising: true, sensitive_data: false };
function region(profile = "us-ca", id = "a"): RegionSelection {
  return {
    country: "US",
    subdivision: profile.toUpperCase(),
    source: "host",
    profile_id: profile,
    applicable_profiles: ["global-strict", "us", profile],
    rules_version: regionalRulesVersion,
    selection_id: id.repeat(64),
  };
}
function config(): PublicConfig {
  return {
    enabled: true,
    policy: {
      schema_version: 1,
      site: "regional",
      epoch: "epoch",
      version: 1,
      expires_after_days: 180,
      retention_days: 365,
      notices: {
        en: { title: "Privacy", description: "Optional services", privacy_url: "/privacy" },
      },
      regional: { rules_version: regionalRulesVersion, applicable_profiles: [] },
      services: [
        {
          id: "service",
          name: "Example",
          description: "Optional service",
          provider: "Example",
          category: "analytics",
          kind: "custom",
          processing: { ...noRestrictions(), sale: true },
          policy_url: "/privacy",
          storage: [],
        },
      ],
    },
    allowed_services: ["service"],
    recheck_after_seconds: 10,
    region: region(),
    privacy_signals: { gpc: false },
  };
}
function memory(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    key: (index) => [...data.keys()][index] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}
const controllers: ConsentController[] = [];
function setup(extra: Partial<Parameters<typeof createConsent>[0]> = {}) {
  const storage = memory();
  const events = new EventTarget();
  const controller = createConsent({
    config: config(),
    storage,
    events,
    origin: "https://example.test",
    privacySignal: () => false,
    reload: vi.fn(),
    ...extra,
  });
  controllers.push(controller);
  return { controller, storage, events };
}
function response(value: unknown) {
  return new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
}
function ack(value: ReceiptRequest) {
  return response({
    event_id: value.event_id,
    receipt_id: value.event_id,
    received_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 86400000).toISOString(),
  });
}
afterEach(() => controllers.splice(0).forEach((controller) => controller.destroy()));

describe("regional enforcement", () => {
  it("applies GPC before restored grants or adapter registration and keeps opt-outs after the signal disappears", async () => {
    const storage = memory();
    const seed = setup({ storage }).controller;
    await seed.decide(all);
    seed.destroy();
    const active = setup({ storage, privacySignal: () => true }).controller;
    const activate = vi.fn();
    active.register("service", { activate });
    expect(activate).not.toHaveBeenCalled();
    expect(active.state.restrictions).toEqual(optOut);
    await active.decide(all);
    expect(active.isAllowed("service")).toBe(false);
    active.destroy();
    const reopened = setup({ storage }).controller;
    await reopened.decide(all);
    expect(reopened.state.restrictions).toEqual(optOut);
    expect(reopened.isAllowed("service")).toBe(false);
  });

  it("allows reviewed unrelated processing only after opt-in, while GPC always blocks marketing", async () => {
    const initial = config();
    initial.policy.services[0]!.processing = noRestrictions();
    const c = setup({ config: initial, privacySignal: () => true }).controller;
    expect(c.isAllowed("service")).toBe(false);
    await c.decide(all);
    expect(c.isAllowed("service")).toBe(true);
    initial.policy.services[0]!.category = "marketing";
    const marketing = setup({ config: initial, privacySignal: () => true }).controller;
    await marketing.decide(all);
    expect(marketing.isAllowed("service")).toBe(false);
  });

  it("stops sale processing outside marketing and keeps ordinary preference consent separate", async () => {
    const initial = config();
    initial.policy.services[0]!.category = "preferences";
    initial.policy.services[0]!.processing = { ...noRestrictions(), sale: true };
    const c = setup({ config: initial }).controller;
    const cleanup = vi.fn();
    c.register("service", { activate: () => cleanup });
    await c.decide(all);
    await Promise.resolve();
    const update = c.restrict({ ...noRestrictions(), sale: true });
    expect(c.isAllowed("service")).toBe(false);
    expect(cleanup).toHaveBeenCalledOnce();
    await update;
    expect(c.state.choices.preferences).toBe(true);
  });

  it("does not lift an opt-out using an old acknowledged category grant", async () => {
    const initial = config();
    initial.receipt_url = "/receipts";
    let release: (() => void) | undefined;
    const fetcher = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body !== "string") throw new Error("Expected JSON body");
      const value = JSON.parse(init.body) as ReceiptRequest;
      return new Promise<Response>((resolve) => {
        release = () => resolve(ack(value));
      });
    });
    const c = setup({ config: initial, fetcher }).controller;
    const first = c.decide(all, "en", optOut);
    release!();
    await first;
    expect(c.isAllowed("service")).toBe(false);
    expect(await c.decide(all, "en", noRestrictions())).toBe(false);
    const lift = c.decide(all, "en", noRestrictions(), "confirm");
    expect(c.isAllowed("service")).toBe(false);
    release!();
    expect(await lift).toBe(true);
    expect(c.isAllowed("service")).toBe(true);
  });

  it("cancels a pending grant when GPC turns on", async () => {
    const initial = config();
    initial.receipt_url = "/receipts";
    let signal = false;
    const pending: (() => void)[] = [];
    const fetcher = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body !== "string") throw new Error("Expected JSON body");
      const value = JSON.parse(init.body) as ReceiptRequest;
      return new Promise<Response>((resolve) => pending.push(() => resolve(ack(value))));
    });
    const { controller, events } = setup({ config: initial, fetcher, privacySignal: () => signal });
    const grant = controller.decide(all);
    signal = true;
    events.dispatchEvent(new Event("focus"));
    expect(controller.isAllowed("service")).toBe(false);
    pending.splice(0).forEach((resolve) => resolve());
    expect(await grant).toBe(false);
    expect(controller.state.restrictions).toEqual(optOut);
    expect(controller.isAllowed("service")).toBe(false);
  });

  it("invalidates grants on region changes without discarding privacy restrictions", async () => {
    const initial = config();
    const next = config();
    next.region = region("us-co", "b");
    let current = initial;
    const fetcher = vi.fn(() => Promise.resolve(response(current)));
    const c = setup({ config: initial, configURL: "/config", fetcher }).controller;
    await c.recheck();
    await c.decide(all, "en", { ...noRestrictions(), sensitive_data: true });
    current = next;
    await c.recheck();
    expect(c.state.decided).toBe(false);
    expect(c.state.restrictions.sensitive_data).toBe(true);
    expect(c.isAllowed("service")).toBe(false);
  });

  it("shows additional applicable notices and uses the displayed regional locale in receipts", async () => {
    const initial = config();
    initial.policy.regional!.notices = {
      "us-ca": {
        uk: { title: "Приватність", description: "Регіональні права", privacy_url: "/uk/privacy" },
      },
    };
    expect(regionalNotices(initial, "uk-UA")[0]?.locale).toBe("uk");
    const { controller, storage } = setup({ config: initial });
    await controller.decide(all, "uk-UA");
    expect(
      (JSON.parse(storage.getItem("rcooler.consent.v1.regional")!) as ReceiptRequest).locale,
    ).toBe("uk");
    expect(regionalNotices(initial, "uk-UA")).toHaveLength(2);
  });

  it("does not reuse a grant when the separate privacy preference record is corrupt", async () => {
    const storage = memory();
    const seed = setup({ storage }).controller;
    await seed.decide(all);
    seed.destroy();
    storage.setItem("rcooler.consent.privacy.v1.regional", "broken");
    const c = setup({ storage }).controller;
    expect(c.isAllowed("service")).toBe(false);
  });

  it("retains a receipt's restrictions when only the separate privacy write fails", async () => {
    const storage = memory();
    const write = storage.setItem.bind(storage);
    storage.setItem = (key, value) => {
      if (key.includes(".privacy.")) throw new Error("Privacy storage unavailable");
      write(key, value);
    };
    const seed = setup({ storage }).controller;
    await seed.decide(all, "en", optOut);
    seed.destroy();
    const restored = setup({ storage }).controller;
    expect(restored.state.restrictions).toEqual(optOut);
    expect(restored.isAllowed("service")).toBe(false);
  });

  it("records an initial GPC denial without hiding the category notice or extending affirmative consent", async () => {
    const initial = config();
    initial.receipt_url = "/receipts";
    const posted: ReceiptRequest[] = [];
    const fetcher = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body !== "string") throw new Error("Expected JSON body");
      const value = JSON.parse(init.body) as ReceiptRequest;
      posted.push(value);
      return Promise.resolve(ack(value));
    });
    const c = setup({ config: initial, fetcher, privacySignal: () => true }).controller;
    await Promise.resolve();
    await Promise.resolve();
    expect(posted).toHaveLength(1);
    expect(posted[0]!.privacy_signals?.gpc).toBe(true);
    expect(posted[0]!.choices).toEqual({ preferences: false, analytics: false, marketing: false });
    expect(c.state.decided).toBe(false);
  });

  it("does not restore marketing when GPC disappears, even for a reviewed all-false declaration", async () => {
    const initial = config();
    initial.policy.services[0]!.processing = noRestrictions();
    initial.policy.services[0]!.category = "marketing";
    let signal = true;
    const { controller, events } = setup({ config: initial, privacySignal: () => signal });
    await controller.decide(all);
    signal = false;
    expect(controller.isAllowed("service")).toBe(false);
    events.dispatchEvent(new Event("focus"));
    expect(controller.state.decided).toBe(true);
    expect(controller.isAllowed("service")).toBe(false);
  });

  it("makes exported service filtering honor GPC independently and prioritizes country before fallback notices", () => {
    const initial = config();
    initial.policy.services[0]!.processing = { ...noRestrictions(), sale: true };
    expect(serviceRestricted(initial.policy.services[0]!, noRestrictions(), true)).toBe(true);
    initial.region!.applicable_profiles = ["global-strict", "us", "us-ca"];
    const notice = initial.policy.notices.en!;
    initial.policy.regional!.notices = {
      "global-strict": { en: { ...notice, title: "Fallback" } },
      us: { en: { ...notice, title: "Country" } },
    };
    expect(regionalNotices(initial, "en")[0]?.notice.title).toBe("Country");
  });

  it("does not remove its own persisted privacy restrictions during service cleanup", async () => {
    const initial = config();
    initial.policy.services[0]!.storage = [
      { type: "localStorage", name: "rcooler.consent.privacy.v1.regional" },
    ];
    const { controller, storage } = setup({ config: initial });
    await controller.decide(all, "en", optOut);
    expect(JSON.parse(storage.getItem("rcooler.consent.privacy.v1.regional")!)).toEqual(optOut);
  });

  it("rejects restrictive necessary services and incomplete processing declarations", () => {
    const p = config().policy;
    p.services[0]!.category = "necessary";
    p.services[0]!.processing = optOut;
    expect(validatePolicy(p)).toBe(false);
    p.services[0]!.category = "analytics";
    (p.services[0] as unknown as Record<string, unknown>).processing = { sale: false };
    expect(validatePolicy(p)).toBe(false);
  });
});

describe("shared regional wire validation", () => {
  const fixtures = JSON.parse(
    readFileSync(new URL("../../../../testdata/regions.json", import.meta.url), "utf8"),
  ) as { name: string; valid: boolean; selection: unknown }[];
  for (const fixture of fixtures)
    it(fixture.name, () => expect(validRegionSelection(fixture.selection)).toBe(fixture.valid));
});

describe("restoration and purpose limits", () => {
  it("does not restore suppressed marketing after a restart without GPC", async () => {
    const initial = config();
    initial.policy.services[0]!.category = "marketing";
    initial.policy.services[0]!.processing = noRestrictions();
    const storage = memory();
    const seed = setup({ config: initial, storage, privacySignal: () => true }).controller;
    await seed.decide(all);
    seed.destroy();
    const next = setup({ config: initial, storage }).controller;
    await next.recheck();
    expect(next.state.decided).toBe(true);
    expect(next.state.choices.marketing).toBe(false);
    expect(next.isAllowed("service")).toBe(false);
  });
  it("preserves refusals across a location change", async () => {
    const { storage, controller } = setup();
    await controller.decide({ preferences: false, analytics: false, marketing: false });
    controller.destroy();
    const c = setup({ storage, config: { ...config(), region: region("us-co", "c") } }).controller;
    expect(c.state.decided).toBe(true);
    expect(c.isAllowed("service")).toBe(false);
  });
  it("inherits operator parents and rejects sensitive, unknown and regionally excluded uses", async () => {
    const initial = config();
    delete initial.region;
    const regional = initial.policy.regional!;
    regional.applicable_profiles = ["us-ca"];
    regional.notices = { us: { en: { ...initial.policy.notices.en!, title: "Parent" } } };
    expect(regionalNotices(initial, "en")[0]?.notice.title).toBe("Parent");
    const service = initial.policy.services[0]!;
    delete service.processing;
    for (const kind of ["unknown", "sensitive", "authorization", "regional"]) {
      if (kind === "sensitive") service.processing = { ...noRestrictions(), sensitive_data: true };
      if (kind === "authorization") {
        service.processing = noRestrictions();
        service.requires_authorization = true;
      }
      if (kind === "regional") {
        delete service.requires_authorization;
        regional.blocked_services = { us: ["service"] };
      }
      const c = setup({ config: initial }).controller;
      await c.decide(all);
      expect(c.isEligible("service")).toBe(false);
      expect(c.isAllowed("service")).toBe(false);
    }
  });
  it("preserves unrelated preferences and the original expiry on opt-out", async () => {
    const initial = config();
    initial.policy.services[0]!.processing = noRestrictions();
    let time = Date.now();
    const { controller } = setup({ config: initial, now: () => time });
    await controller.decide(all);
    time += 170 * 86400000;
    await controller.restrict(optOut);
    expect(controller.isAllowed("service")).toBe(true);
    time += 11 * 86400000;
    expect(controller.isAllowed("service")).toBe(false);
  });
});

it("matches every catalogue country and subdivision with its parent", () => {
  const rows = JSON.parse(
    readFileSync(new URL("../../../../testdata/jurisdictions.json", import.meta.url), "utf8"),
  ) as [string, string, string][];
  expect(rows).toHaveLength(327);
  expect(regionalProfiles).toHaveLength(rows.length + 2);
  for (const [code, id, parent] of rows) {
    const region = previewRegion(id, []);
    expect(region.subdivision ?? region.country).toBe(code);
    expect(region.profile_id).toBe(id);
    expect(validRegionSelection(region)).toBe(true);
    expect(applicableProfiles({ ...config(), region })).toContain(parent);
  }
});
