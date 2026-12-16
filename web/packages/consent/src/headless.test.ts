import { afterEach, describe, expect, it, vi } from "vitest";
import { createConsent } from "./headless.js";
import type { Choices, ConsentController, PublicConfig, ReceiptRequest } from "./types.js";

class MemoryStorage implements Storage {
  data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  clear() {
    this.data.clear();
  }
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  key(index: number) {
    return [...this.data.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
}
const all: Choices = { preferences: true, analytics: true, marketing: true };
const none: Choices = { preferences: false, analytics: false, marketing: false };
const config = (): PublicConfig => ({
  enabled: true,
  policy: {
    schema_version: 1,
    site: "example",
    epoch: "install-1",
    version: 1,
    expires_after_days: 180,
    retention_days: 365,
    notices: {
      en: { title: "Privacy", description: "Optional services.", privacy_url: "/privacy" },
    },
    services: [
      {
        id: "analytics",
        name: "Analytics",
        description: "Audience counts.",
        provider: "Example",
        category: "analytics",
        kind: "custom",
        processing: {
          sale: false,
          sharing: false,
          targeted_advertising: false,
          sensitive_data: false,
        },
        policy_url: "/privacy",
        storage: [],
      },
    ],
  },
  allowed_services: ["analytics"],
  recheck_after_seconds: 10,
});
const json = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
const controllers: ConsentController[] = [];
function setup(extra: Partial<Parameters<typeof createConsent>[0]> = {}) {
  const storage = new MemoryStorage();
  const events = new EventTarget();
  const controller = createConsent({
    config: config(),
    storage,
    events,
    origin: "https://example.test",
    reload: vi.fn(),
    ...extra,
  });
  controllers.push(controller);
  return { controller, storage, events };
}
function receipt(request: ReceiptRequest) {
  return json({
    event_id: request.event_id,
    receipt_id: "receipt-1",
    received_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 86400000).toISOString(),
  });
}
afterEach(() => {
  controllers.splice(0).forEach((controller) => controller.destroy());
  vi.useRealTimers();
});

describe("consent state", () => {
  it("uses the displayed notice locale when a regional locale falls back", async () => {
    const initial = config();
    initial.receipt_url = "/receipts";
    initial.policy.notices.uk = {
      title: "Приватність",
      description: "Оберіть сервіси.",
      privacy_url: "/privacy",
    };
    let submitted: ReceiptRequest | undefined;
    const fetcher = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body !== "string") throw new Error("Expected JSON");
      submitted = JSON.parse(init.body) as ReceiptRequest;
      return Promise.resolve(receipt(submitted));
    });
    const { controller } = setup({ config: initial, locale: "uk-UA", fetcher });
    expect(await controller.decide(all)).toBe(true);
    expect(submitted?.locale).toBe("uk");
  });
  it("withholds restored grants from every adapter until initial first-party revalidation", async () => {
    const storage = new MemoryStorage();
    const seed = setup({ storage }).controller;
    await seed.decide(all);
    let release: ((response: Response) => void) | undefined;
    const fetcher = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    const { controller } = setup({ storage, configURL: "/config", fetcher });
    const start = vi.fn();
    controller.register("analytics", { activate: start });
    expect(controller.isAllowed("analytics")).toBe(false);
    expect(start).not.toHaveBeenCalled();
    await Promise.resolve();
    if (!release) throw new Error("Missing recheck");
    release(json(config()));
    await controller.recheck();
    expect(start).toHaveBeenCalledOnce();
  });
  it("does not let an old asynchronous rejection stop a new activation", async () => {
    const { controller } = setup();
    let reject: ((reason: Error) => void) | undefined;
    let currentSignal: AbortSignal | undefined;
    let first = true;
    controller.register("analytics", {
      activate(context) {
        if (first) {
          first = false;
          return new Promise<void>((_resolve, fail) => {
            reject = fail;
          });
        }
        currentSignal = context.signal;
        return undefined;
      },
    });
    await controller.decide(all);
    await controller.decide(none);
    await controller.decide(all);
    if (!reject) throw new Error("Missing first activation");
    reject(new Error("Old provider failed"));
    await Promise.resolve();
    await Promise.resolve();
    expect(currentSignal?.aborted).toBe(false);
    expect(controller.isAllowed("analytics")).toBe(true);
    expect(controller.state.error).toBeNull();
  });
  it("cleans denied storage even for an unregistered, ineligible service", async () => {
    const initial = config();
    initial.allowed_services = [];
    initial.policy.services[0]!.storage = [{ name: "provider-state", type: "localStorage" }];
    const { controller, storage } = setup({ config: initial });
    storage.setItem("provider-state", "previous visit");
    await controller.decide(none);
    expect(storage.getItem("provider-state")).toBeNull();
  });
  it("rejects malformed persisted receipt identifiers", async () => {
    const storage = new MemoryStorage();
    await setup({ storage }).controller.decide(all);
    const raw = JSON.parse(storage.getItem("rcooler.consent.v1.example") ?? "null") as Record<
      string,
      unknown
    >;
    raw.receipt_id = { invalid: true };
    storage.setItem("rcooler.consent.v1.example", JSON.stringify(raw));
    const initial = config();
    initial.receipt_url = "/receipts";
    const { controller } = setup({ storage, config: initial });
    expect(controller.state.decided).toBe(false);
    expect(controller.isAllowed("analytics")).toBe(false);
  });
  it("migrates only a current same-service Kit refusal, never an acceptance or old epoch", () => {
    for (const [allow, epoch, expected] of [
      [false, "install-1", true],
      [true, "install-1", false],
      [false, "old-install", false],
    ] as const) {
      const storage = new MemoryStorage();
      storage.setItem(
        "rcooler.measurement-consent.v1.example",
        JSON.stringify({ allow, epoch, id: "G-A1", policy: 4 }),
      );
      const initial = config();
      const service = initial.policy.services[0]!;
      service.kind = "ga4";
      service.measurement_id = "G-A1";
      const { controller } = setup({ storage, config: initial });
      expect(controller.state.decided).toBe(expected);
      expect(controller.state.choices).toEqual(none);
      expect(controller.isAllowed("analytics")).toBe(false);
    }
  });
  it("requires both category permission and host service eligibility", async () => {
    const initial = config();
    initial.allowed_services = [];
    const { controller } = setup({ config: initial });
    const start = vi.fn();
    controller.register("analytics", { activate: start });
    expect(controller.isAllowed("analytics")).toBe(false);
    await controller.decide(all);
    expect(start).not.toHaveBeenCalled();
    expect(controller.isAllowed("unknown")).toBe(false);
  });
  it("starts once after an explicit grant and stops immediately on withdrawal", async () => {
    const { controller } = setup();
    const cleanup = vi.fn();
    const start = vi.fn(() => cleanup);
    controller.register("analytics", { activate: start });
    expect(start).not.toHaveBeenCalled();
    expect(await controller.decide(all)).toBe(true);
    await Promise.resolve();
    expect(start).toHaveBeenCalledOnce();
    expect(controller.isAllowed("analytics")).toBe(true);
    await controller.decide(none);
    expect(controller.isAllowed("analytics")).toBe(false);
    expect(cleanup).toHaveBeenCalledOnce();
  });
  it("waits for receipt acknowledgement and ignores a late grant response after rejection", async () => {
    const initial = config();
    initial.receipt_url = "/receipts";
    let release: ((value: Response) => void) | undefined;
    let submitted: ReceiptRequest | undefined;
    const fetcher = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body !== "string") throw new Error("Expected a JSON request");
      const request = JSON.parse(init.body) as ReceiptRequest;
      if (!request.choices.analytics) return Promise.resolve(receipt(request));
      submitted = request;
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    }) as typeof fetch;
    const { controller } = setup({ config: initial, fetcher });
    const start = vi.fn();
    controller.register("analytics", { activate: start });
    const grant = controller.decide(all);
    expect(controller.state.pending).toBe(true);
    expect(start).not.toHaveBeenCalled();
    await controller.decide(none);
    expect(controller.state.choices).toEqual(none);
    if (!release || !submitted) throw new Error("Missing pending receipt");
    release(receipt(submitted));
    expect(await grant).toBe(false);
    expect(start).not.toHaveBeenCalled();
    expect(controller.state.choices).toEqual(none);
  });
  it("keeps optional services off when persistence fails", async () => {
    const storage = new MemoryStorage();
    storage.setItem = () => {
      throw new Error("blocked");
    };
    const { controller } = setup({ storage });
    expect(await controller.decide(all)).toBe(false);
    expect(controller.state.error).toBe("storage_unavailable");
    expect(controller.isAllowed("analytics")).toBe(false);
    expect(await controller.decide(none)).toBe(true);
  });
  it("keeps optional services off when the required receipt fails", async () => {
    const initial = config();
    initial.receipt_url = "/receipts";
    const { controller } = setup({
      config: initial,
      fetcher: vi.fn().mockRejectedValue(new Error("offline")),
    });
    expect(await controller.decide(all)).toBe(false);
    expect(controller.state.error).toBe("save_failed");
    expect(controller.isAllowed("analytics")).toBe(false);
  });
  it("cleans up an asynchronous adapter which resolves after a withdrawal", async () => {
    const { controller } = setup();
    let release: ((value: () => void) => void) | undefined;
    controller.register("analytics", {
      activate: () =>
        new Promise<() => void>((resolve) => {
          release = resolve;
        }),
    });
    await controller.decide(all);
    await controller.decide(none);
    const cleanup = vi.fn();
    if (!release) throw new Error("Missing activation");
    release(cleanup);
    await Promise.resolve();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(controller.isAllowed("analytics")).toBe(false);
  });
  it("denies cross-tab removal immediately and aborts activation", async () => {
    const { controller, storage, events } = setup();
    let signal: AbortSignal | undefined;
    controller.register("analytics", {
      activate: (context) => {
        signal = context.signal;
      },
    });
    await controller.decide(all);
    storage.clear();
    const event = new Event("storage");
    Object.defineProperty(event, "key", { value: null });
    events.dispatchEvent(event);
    expect(controller.state.choices).toEqual(none);
    expect(signal?.aborted).toBe(true);
  });
  it("ignores a delayed cross-tab denial event which has been superseded by a local grant", async () => {
    const initial = config();
    initial.receipt_url = "/receipts";
    let release: ((value: Response) => void) | undefined;
    let request: ReceiptRequest | undefined;
    const fetcher = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body !== "string") throw new Error("Expected JSON");
      const value = JSON.parse(init.body) as ReceiptRequest;
      if (!value.choices.analytics) return Promise.resolve(receipt(value));
      request = value;
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    });
    const { controller, storage, events } = setup({ config: initial, fetcher });
    await controller.decide(none);
    const stale = storage.getItem("rcooler.consent.v1.example");
    const grant = controller.decide(all);
    const event = new Event("storage");
    Object.defineProperties(event, {
      key: { value: "rcooler.consent.v1.example" },
      newValue: { value: stale },
    });
    events.dispatchEvent(event);
    expect(controller.state.pending).toBe(true);
    if (!release || !request) throw new Error("Missing affirmative receipt");
    release(receipt(request));
    expect(await grant).toBe(true);
    expect(controller.isAllowed("analytics")).toBe(true);
  });
  it("invalidates policy/epoch changes and failed revalidation", async () => {
    let fresh = config();
    const fetcher = vi.fn(() => Promise.resolve(json(fresh)));
    const reload = vi.fn();
    const { controller } = setup({ configURL: "/config", fetcher, reload });
    controller.register("analytics", { activate: vi.fn(), reloadOnRevoke: true });
    await controller.decide(all);
    fresh = { ...fresh, policy: { ...fresh.policy, epoch: "restored" } };
    await controller.recheck();
    expect(controller.state.choices).toEqual(none);
    expect(reload).toHaveBeenCalledOnce();
    await controller.decide(all);
    fetcher.mockRejectedValueOnce(new Error("offline"));
    expect(await controller.recheck()).toBe(false);
    expect(controller.isAllowed("analytics")).toBe(false);
  });
  it("expires a saved choice without waiting for another network request", async () => {
    let clock = Date.now();
    const { controller } = setup({ now: () => clock });
    await controller.decide(all);
    clock += 181 * 86400000;
    expect(controller.isAllowed("analytics")).toBe(false);
    await controller.recheck();
    expect(controller.state.decided).toBe(false);
  });
  it("never restores a grant after a refusal which storage could not accept", async () => {
    const storage = new MemoryStorage();
    const { controller } = setup({ storage });
    await controller.decide(all);
    storage.setItem = () => {
      throw new Error("quota exceeded");
    };
    expect(await controller.decide(none)).toBe(true);
    const reloaded = setup({ storage }).controller;
    expect(reloaded.isAllowed("analytics")).toBe(false);
    expect(reloaded.state.choices).toEqual(none);
  });
  it("keeps a refusal which storage cannot hold across a revalidation", async () => {
    const storage = new MemoryStorage();
    storage.setItem = () => {
      throw new Error("blocked");
    };
    const fetcher = vi.fn(() => Promise.resolve(json(config())));
    const { controller } = setup({ storage, configURL: "/config", fetcher });
    await controller.recheck();
    await controller.decide(none);
    await controller.recheck();
    expect(controller.state.decided).toBe(true);
    fetcher.mockRejectedValueOnce(new Error("offline"));
    await controller.recheck();
    await controller.recheck();
    expect(controller.state.decided).toBe(true);
  });
  it("pauses services on failed revalidation and recovers the saved choice without another prompt", async () => {
    for (const [requested, kept] of [
      [none, true],
      [all, true],
    ] as const) {
      const fetcher = vi.fn(() => Promise.resolve(json(config())));
      const { controller } = setup({ configURL: "/config", fetcher });
      await controller.recheck();
      await controller.decide(requested);
      fetcher.mockRejectedValueOnce(new Error("rate limited"));
      expect(await controller.recheck()).toBe(false);
      expect(controller.state.error).toBe("config_unavailable");
      expect(controller.isAllowed("analytics")).toBe(false);
      expect(await controller.recheck()).toBe(true);
      expect(controller.state.error).toBeNull();
      expect(controller.state.decided).toBe(kept);
      expect(controller.isAllowed("analytics")).toBe(requested.analytics);
    }
  });
  it("keeps a grant when only JSON key order changes and invalidates it on a content change", async () => {
    const fresh = config();
    const fetcher = () => Promise.resolve(json(fresh));
    const { controller } = setup({ configURL: "/config", fetcher });
    await controller.recheck();
    const activate = vi.fn();
    controller.register("analytics", { activate });
    await controller.decide(all);
    const event = controller.state.event_id;
    const service = fresh.policy.services[0]!;
    fresh.policy.services[0] = {
      ...service,
      processing: {
        sensitive_data: false,
        targeted_advertising: false,
        sharing: false,
        sale: false,
      },
    };
    await controller.recheck();
    expect(controller.state.event_id).toBe(event);
    expect(controller.isAllowed("analytics")).toBe(true);
    expect(activate).toHaveBeenCalledOnce();
    fresh.policy.services[0].description = "Another purpose.";
    await controller.recheck();
    expect(controller.state.decided).toBe(false);
    expect(controller.isAllowed("analytics")).toBe(false);
  });
  it("restores a choice saved while the clock was advancing", async () => {
    const storage = new MemoryStorage();
    let clock = Date.now();
    await setup({ storage, now: () => ++clock }).controller.decide(all);
    expect(setup({ storage, now: () => clock }).controller.isAllowed("analytics")).toBe(true);
  });
  it("reapplies stored choices to a static page restored from the page cache", async () => {
    const { controller, storage, events } = setup();
    const start = vi.fn();
    controller.register("analytics", { activate: start });
    await controller.decide(all);
    const restored = () => {
      const event = new Event("pageshow");
      Object.defineProperty(event, "persisted", { value: true });
      events.dispatchEvent(event);
    };
    restored();
    expect(controller.isAllowed("analytics")).toBe(true);
    expect(start).toHaveBeenCalledOnce();
    storage.clear();
    restored();
    expect(controller.isAllowed("analytics")).toBe(false);
  });
  it("keeps withdrawal attached after an earlier disposer runs twice", async () => {
    const { controller } = setup();
    const first = controller.register("analytics", { activate: vi.fn() });
    first();
    let signal: AbortSignal | undefined;
    controller.register("analytics", {
      activate: (context) => {
        signal = context.signal;
      },
    });
    first();
    await controller.decide(all);
    expect(signal?.aborted).toBe(false);
    await controller.decide(none);
    expect(signal?.aborted).toBe(true);
  });
  it("expires prefixed cookies with Secure and defaults an empty path", () => {
    const written: string[] = [];
    const initial = config();
    initial.policy.services[0]!.storage = [
      { name: "__Host-visitor", type: "cookie", path: "/" },
      { name: "plain", type: "cookie", path: "" },
    ];
    setup({
      config: initial,
      cookies: {
        get cookie() {
          return "";
        },
        set cookie(value: string) {
          written.push(value);
        },
      },
    });
    expect(written).toEqual([
      "__Host-visitor=; Max-Age=0; Path=/; SameSite=Lax; Secure",
      "plain=; Max-Age=0; Path=/; SameSite=Lax",
      // Vendors write on the parent domain, which this declaration does not name.
      "plain=; Max-Age=0; Path=/; Domain=.example.test; SameSite=Lax",
    ]);
  });
  it("treats corrupt storage as no consent and never adopts an old installation", async () => {
    const storage = new MemoryStorage();
    storage.setItem("rcooler.consent.v1.example", "{bad json");
    const { controller } = setup({ storage });
    expect(controller.state.decided).toBe(false);
    await controller.decide(all);
    const changed = config();
    changed.policy.epoch = "other-install";
    const restored = setup({ storage, config: changed }).controller;
    expect(restored.isAllowed("analytics")).toBe(false);
  });
});

describe("durable consent", () => {
  it("retries the same pending grant after a browser restart and requires acknowledgement", async () => {
    const initial = { ...config(), receipt_url: "/receipts", receipt_version: 2 as const };
    const sent: ReceiptRequest[] = [];
    let online = false;
    const fetcher: typeof fetch = async (_url, init) => {
      const event = JSON.parse(init?.body as string) as ReceiptRequest;
      sent.push(event);
      if (!online) throw new Error("offline");
      return Promise.resolve(receipt(event));
    };
    const storage = new MemoryStorage();
    const first = setup({ config: initial, storage, fetcher }).controller;
    expect(await first.decide(all, "en", undefined, "accept")).toBe(false);
    expect(first.state.delivery).toBe("failed");
    expect(first.state.decided).toBe(true);
    expect(first.isAllowed("analytics")).toBe(false);
    first.destroy();
    online = true;
    const second = setup({ config: initial, storage, fetcher }).controller;
    expect(second.state.decided).toBe(true);
    expect(second.isAllowed("analytics")).toBe(false);
    await vi.waitFor(() => expect(second.isAllowed("analytics")).toBe(true));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[0]?.evidence).toMatchObject({ action: "accept", notices: { base: "en" } });
    second.destroy();
    const reopened = setup({ config: initial, storage, fetcher }).controller;
    expect(reopened.isAllowed("analytics")).toBe(true);
    expect(sent).toHaveLength(2);
  });
  it("replays an offline refusal on reconnect with the original ID", async () => {
    const initial = { ...config(), receipt_url: "/receipts" };
    const fetcher = vi.fn((_url: RequestInfo | URL, init?: RequestInit) =>
      Promise.resolve(receipt(JSON.parse(init?.body as string) as ReceiptRequest)),
    );
    fetcher.mockRejectedValueOnce(new Error("offline"));
    const { controller, events } = setup({ config: initial, fetcher });
    expect(await controller.decide(none)).toBe(true);
    await vi.waitFor(() => expect(controller.state.delivery).toBe("failed"));
    events.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(controller.state.delivery).toBe("received"));
    expect(fetcher.mock.calls[0]?.[1]?.body).toBe(fetcher.mock.calls[1]?.[1]?.body);
    expect(controller.state.decided).toBe(true);
  });
  it("never promotes a public adapter to denied mode", async () => {
    const initial = config();
    initial.policy.vendors = { mode: "advanced" };
    const { controller } = setup({ config: initial });
    const activate = vi.fn();
    controller.register("analytics", { loadWithoutConsent: true, activate });
    expect(activate).not.toHaveBeenCalled();
    await controller.decide(all);
    expect(activate).toHaveBeenCalledOnce();
  });
});

it("keeps an until-change choice across years and ends it on a new policy", async () => {
  const initial = config();
  initial.policy.remember_until_change = true;
  let time = Date.now();
  const { controller, storage } = setup({ config: initial, now: () => time });
  await controller.decide(all);
  controller.destroy();
  time += 365 * 15 * 86400000;
  const reopened = setup({ config: initial, storage, now: () => time }).controller;
  expect(reopened.state.decided).toBe(true);
  expect(reopened.isAllowed("analytics")).toBe(true);
  initial.policy.version++;
  const replaced = setup({ config: initial, storage, now: () => time }).controller;
  expect(replaced.state.decided).toBe(false);
  expect(replaced.isAllowed("analytics")).toBe(false);
});
