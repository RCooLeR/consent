// @vitest-environment jsdom
// Vendor adapters against local stubs: no vendor script ever loads. Each inserted script records
// what its vendor queue held at that moment, which proves the order of consent calls.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { googleSignals } from "./google.js";
import { createConsent } from "./headless.js";
import { mountDeclaredResources, mountIframePlaceholder } from "./integrations.js";
import type { ConsentController, PublicConfig, Service, VendorSettings } from "./types.js";
import type { ConsentUI } from "./ui.js";
import { registerVendors } from "./vendors.js";

const none = { preferences: false, analytics: false, marketing: false };
const all = { preferences: true, analytics: true, marketing: true };
const analyticsOnly = { ...none, analytics: true };
const marketingOnly = { ...none, marketing: true };

const denied = {
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
  analytics_storage: "denied",
  functionality_storage: "denied",
  personalization_storage: "denied",
  security_storage: "granted",
};
const adsGranted = {
  ad_storage: "granted",
  ad_user_data: "granted",
  ad_personalization: "granted",
};

function service(id: string, fields: Partial<Service> & Pick<Service, "kind">): Service {
  return {
    id,
    name: id,
    description: "Optional service",
    provider: "Example",
    category: "marketing",
    processing: { sale: false, sharing: false, targeted_advertising: false, sensitive_data: false },
    policy_url: "/privacy",
    storage: [],
    ...fields,
  };
}
const ga4 = service("ga4", { kind: "ga4", category: "analytics", measurement_id: "G-A1" });
const ads = service("ads", { kind: "google_ads", tag_id: "AW-12345" });
const gtm = service("tags", { kind: "gtm", category: "analytics", tag_id: "GTM-AB12CDE" });
// Without a reviewed declaration a restriction keeps the container from loading at all.
const reviewed: Service = {
  ...gtm,
  processing: { sale: false, sharing: false, targeted_advertising: false, sensitive_data: false },
};
const clarity = service("clarity", { kind: "clarity", category: "analytics", tag_id: "abc123" });
const uet = service("uet", { kind: "uet", tag_id: "12345678" });
const meta = service("meta", { kind: "meta_pixel", tag_id: "1234567" });
const tiktok = service("tiktok", { kind: "tiktok_pixel", tag_id: "C4ABCDEFGHIJ" });
const linkedin = service("linkedin", { kind: "linkedin_insight", tag_id: "123456" });

function config(services: Service[], vendors?: VendorSettings): PublicConfig {
  return {
    enabled: true,
    policy: {
      schema_version: 1,
      site: "vendors",
      epoch: "install-1",
      version: 1,
      expires_after_days: 180,
      retention_days: 365,
      notices: { en: { title: "Privacy", description: "Choose.", privacy_url: "/privacy" } },
      services,
      ...(vendors ? { vendors } : {}),
    },
    allowed_services: services.map((item) => item.id),
    recheck_after_seconds: 3600,
  };
}

const page = window as unknown as Record<string, unknown>;
const globals = [
  "dataLayer",
  "rcoolerConsentLayer",
  "clarity",
  "uetq",
  "UET",
  "fbq",
  "_fbq",
  "ttq",
  "TiktokAnalyticsObject",
  "lintrk",
  "_linkedin_partner_id",
  "_linkedin_data_partner_ids",
  "pintrk",
  "twq",
  "rdt",
  "snaptr",
  "_paq",
  "posthog",
  "hj",
  "_hjSettings",
];
/** A queue's entries as plain arrays, whichever way the vendor stub stores them. */
function calls(queue: unknown): unknown[] {
  return Array.from((queue ?? []) as ArrayLike<unknown>, (entry) =>
    Object.prototype.toString.call(entry) === "[object Arguments]"
      ? Array.from(entry as ArrayLike<unknown>)
      : entry,
  );
}
const queued = (): Record<string, unknown[]> => ({
  layer: calls(page.rcoolerConsentLayer),
  dataLayer: calls(page.dataLayer),
  clarity: calls((page.clarity as { q?: unknown } | undefined)?.q),
  uet: [...((page.uetq as unknown[] | undefined) ?? [])],
  meta: calls((page.fbq as { queue?: unknown } | undefined)?.queue),
  tiktok: Array.isArray(page.ttq) ? [...(page.ttq as unknown[])] : [],
});

let inserted: { src: string; before: Record<string, unknown[]> }[] = [];
const controllers: ConsentController[] = [];
beforeEach(() => {
  inserted = [];
  const append = document.head.append.bind(document.head);
  vi.spyOn(document.head, "append").mockImplementation((...nodes) => {
    for (const node of nodes)
      if (node instanceof HTMLScriptElement)
        inserted.push({ src: node.src, before: structuredClone(queued()) });
    append(...nodes);
  });
});

describe("vendor policy changes", () => {
  it("discards advanced privileges on a switch to basic and on ID reuse", async () => {
    let data = config([clarity], { mode: "advanced" });
    data.allowed_services = [];
    const { controller } = start(data, {
      configURL: "/config",
      fetcher: () => Promise.resolve(Response.json(data)),
    });
    await controller.recheck();
    data = config([clarity], { mode: "basic" });
    data.policy.version = 2;
    await controller.recheck();
    await settle();
    expect(sources()).toEqual([]);
    data = config([{ ...meta, id: clarity.id }], { mode: "basic" });
    data.policy.version = 3;
    await controller.recheck();
    await controller.decide(all);
    await vi.waitFor(() =>
      expect(sources()).toEqual(["https://connect.facebook.net/en_US/fbevents.js"]),
    );
  });
  it("does not grant shared ad signals for a restricted destination", async () => {
    const limited = {
      sale: false,
      sharing: false,
      targeted_advertising: false,
      sensitive_data: true,
    };
    const { controller } = start(
      config([ga4, { ...ads, processing: limited }, clarity, { ...uet, processing: limited }]),
    );
    await controller.decide(all, "en", limited);
    await vi.waitFor(() => expect(sources()).toHaveLength(2));
    expect(googleSignals(controller.state).ad_storage).toBe("denied");
    expect(queued().clarity?.[0]).toEqual([
      "consentv2",
      { ad_Storage: "denied", analytics_Storage: "granted" },
    ]);
  });
});
afterEach(() => {
  controllers.splice(0).forEach((controller) => controller.destroy());
  vi.restoreAllMocks();
  for (const name of globals) delete page[name];
  localStorage.clear();
  document.head.replaceChildren();
  document.body.replaceChildren();
});

function start(initial: PublicConfig, extra: Partial<Parameters<typeof createConsent>[0]> = {}) {
  const reload = vi.fn();
  const controller = createConsent({
    config: initial,
    storage: localStorage,
    origin: location.origin,
    events: new EventTarget(),
    reload,
    ...extra,
  });
  controllers.push(controller);
  registerVendors(controller);
  return { controller, reload };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const sources = () => inserted.map((entry) => entry.src);

describe("Google Consent Mode", () => {
  it("loads nothing in basic mode before permission, then orders default and update first", async () => {
    const { controller, reload } = start(config([ga4, ads]));
    await settle();
    expect(sources()).toEqual([]);
    expect(page.rcoolerConsentLayer).toBeUndefined();
    await controller.decide(all);
    await vi.waitFor(() => expect(calls(page.rcoolerConsentLayer).length).toBeGreaterThan(5));
    expect(sources()).toEqual([
      "https://www.googletagmanager.com/gtag/js?id=G-A1&l=rcoolerConsentLayer",
    ]);
    const before = inserted[0]!.before.layer!;
    expect(before[0]).toEqual(["consent", "default", denied]);
    expect(before[1]).toEqual([
      "consent",
      "update",
      {
        ...adsGranted,
        analytics_storage: "granted",
        functionality_storage: "denied",
        personalization_storage: "denied",
        security_storage: "granted",
      },
    ]);
    const layer = calls(page.rcoolerConsentLayer) as unknown[][];
    expect(layer.filter((entry) => entry[0] === "js")).toHaveLength(1);
    expect(layer.filter((entry) => entry[0] === "config").map((entry) => entry[1])).toEqual([
      "G-A1",
      "AW-12345",
    ]);
    await controller.decide(analyticsOnly);
    expect(calls(page.rcoolerConsentLayer)).toContainEqual([
      "consent",
      "update",
      { ...denied, analytics_storage: "granted" },
    ]);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("sends a returning visitor's stored choice before the tag exists", async () => {
    await start(config([ga4])).controller.decide(all);
    await vi.waitFor(() => expect(inserted).toHaveLength(1));
    controllers.splice(0).forEach((controller) => controller.destroy());
    delete page.rcoolerConsentLayer;
    inserted = [];
    start(config([ga4]));
    await vi.waitFor(() => expect(inserted).toHaveLength(1));
    const before = inserted[0]!.before.layer!;
    expect(before.slice(0, 2)).toEqual([
      ["consent", "default", denied],
      [
        "consent",
        "update",
        // A GA4-only site never turns a marketing choice into advertising consent.
        {
          ...denied,
          analytics_storage: "granted",
          functionality_storage: "denied",
          personalization_storage: "denied",
        },
      ],
    ]);
  });

  it("loads the container in advanced mode behind every default, and GA4 only inside it", async () => {
    const { controller, reload } = start(
      config([gtm, ga4], {
        mode: "advanced",
        google: {
          ga4_delivery: "gtm",
          wait_for_update_ms: 500,
          ads_data_redaction: true,
          url_passthrough: true,
          region_defaults: [{ regions: ["US"], granted: ["analytics_storage"] }],
        },
      }),
    );
    await vi.waitFor(() => expect(inserted).toHaveLength(1));
    expect(sources()).toEqual(["https://www.googletagmanager.com/gtm.js?id=GTM-AB12CDE"]);
    const before = inserted[0]!.before.dataLayer!;
    expect(before).toEqual([
      ["consent", "default", { ...denied, wait_for_update: 500 }],
      ["set", "ads_data_redaction", true],
      ["set", "url_passthrough", true],
      {
        event: "rcooler_consent_update",
        rcooler_consent: { decided: false, ...none },
        rcooler_ga4_measurement_id: null,
        rcooler_page_location: null,
      },
      { "gtm.start": expect.any(Number) as number, event: "gtm.js" },
    ]);
    await controller.decide(analyticsOnly);
    await controller.decide(none);
    const after = calls(page.dataLayer).slice(before.length);
    expect(after).toContainEqual([
      "consent",
      "update",
      { ...denied, analytics_storage: "granted" },
    ]);
    expect(after.at(-1)).toEqual({
      event: "rcooler_consent_update",
      rcooler_consent: { decided: true, ...none },
      rcooler_ga4_measurement_id: null,
      rcooler_page_location: null,
    });
    expect(after.at(-2)).toEqual(["consent", "update", denied]);
    expect(inserted).toHaveLength(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it("denies advertising under Global Privacy Control before a regional default can apply", async () => {
    start(
      config([reviewed], {
        mode: "advanced",
        google: { region_defaults: [{ regions: ["US"], granted: ["ad_storage"] }] },
      }),
      { privacySignal: () => true },
    );
    await settle();
    const layer = calls(page.dataLayer) as unknown[][];
    const update = layer.find((entry) => entry[1] === "update");
    expect(update?.[2]).toMatchObject({
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
  });

  it("cleans Google cookies before choice despite legacy regional defaults", async () => {
    const measured: Service = { ...ga4, storage: [{ name: "_ga", type: "cookie", path: "/" }] };
    const expired: string[] = [];
    const cookies = {
      get cookie() {
        return "";
      },
      set cookie(value: string) {
        expired.push(value.slice(0, value.indexOf("=")));
      },
    };
    const { controller } = start(
      config([measured], {
        mode: "advanced",
        google: { region_defaults: [{ regions: ["US"], granted: ["analytics_storage"] }] },
      }),
      { cookies },
    );
    await settle();
    expect(expired).toContain("_ga");
    await controller.decide(none);
    expect(expired).toContain("_ga");
  });

  it("does not add a second copy of a container which the theme installed", async () => {
    const own = document.createElement("script");
    own.type = "text/plain";
    own.setAttribute("src", "https://www.googletagmanager.com/gtm.js?id=GTM-AB12CDE");
    document.head.appendChild(own);
    const { controller } = start(config([gtm]));
    await controller.decide(analyticsOnly);
    await vi.waitFor(() => expect(calls(page.dataLayer).length).toBeGreaterThan(1));
    expect(inserted).toEqual([]);
  });
});

describe("Microsoft tags", () => {
  it("gives Clarity its consent before the script and erases only on a refusal", async () => {
    const { controller, reload } = start(config([clarity]));
    await settle();
    expect(page.clarity).toBeUndefined();
    await controller.decide(all);
    await vi.waitFor(() => expect(inserted).toHaveLength(1));
    expect(inserted[0]!.src).toBe("https://www.clarity.ms/tag/abc123");
    // No Microsoft advertising tag is declared, so marketing grants no ad storage.
    expect(inserted[0]!.before.clarity).toEqual([
      ["consentv2", { ad_Storage: "denied", analytics_Storage: "granted" }],
    ]);
    await controller.decide(none);
    expect(queued().clarity!.slice(-2)).toEqual([
      ["consentv2", { ad_Storage: "denied", analytics_Storage: "denied" }],
      ["consent", false],
    ]);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("loads Clarity and UET denied in advanced mode and follows each choice", async () => {
    const { controller, reload } = start(config([clarity, uet], { mode: "advanced" }));
    await vi.waitFor(() => expect(inserted).toHaveLength(2));
    expect(inserted[0]!.before.clarity).toEqual([
      ["consentv2", { ad_Storage: "denied", analytics_Storage: "denied" }],
    ]);
    expect(inserted[1]!.src).toBe("https://bat.bing.com/bat.js");
    expect(inserted[1]!.before.uet).toEqual(["consent", "default", { ad_storage: "denied" }]);
    await controller.decide(all);
    expect(queued().uet!.slice(-3)).toEqual(["consent", "update", { ad_storage: "granted" }]);
    expect(queued().clarity!.at(-1)).toEqual([
      "consentv2",
      { ad_Storage: "granted", analytics_Storage: "granted" },
    ]);
    await controller.decide(none);
    expect(queued().uet!.slice(-3)).toEqual(["consent", "update", { ad_storage: "denied" }]);
    expect(reload).not.toHaveBeenCalled();
  });

  it("starts UET with its automatic consent sources off", async () => {
    const { controller } = start(config([uet]));
    await controller.decide(marketingOnly);
    await vi.waitFor(() => expect(inserted).toHaveLength(1));
    expect(inserted[0]!.before.uet).toEqual([
      "consent",
      "default",
      { ad_storage: "denied" },
      "consent",
      "update",
      { ad_storage: "granted" },
    ]);
    const push = vi.fn();
    const created: unknown[] = [];
    page.UET = function (options: unknown) {
      created.push(options);
      return { push };
    };
    document.head.querySelector("script")!.dispatchEvent(new Event("load"));
    expect(created[0]).toMatchObject({
      ti: "12345678",
      enableAutoConsent: false,
      enableAutoSpaTracking: false,
    });
    expect(push).toHaveBeenCalledWith("pageLoad");
    await controller.decide(none);
    expect(push).toHaveBeenCalledWith("consent", "update", { ad_storage: "denied" });
  });
});

describe("pixels", () => {
  it("loads none of them without marketing permission", async () => {
    const { controller } = start(config([meta, tiktok, linkedin], { mode: "advanced" }));
    await controller.decide(analyticsOnly);
    await settle();
    expect(inserted).toEqual([]);
    expect([page.fbq, page.ttq, page.lintrk]).toEqual([undefined, undefined, undefined]);
  });

  it("grants Meta before its first event and revokes on withdrawal", async () => {
    const { controller, reload } = start(config([meta]));
    await controller.decide(marketingOnly);
    await vi.waitFor(() => expect(inserted).toHaveLength(1));
    expect(inserted[0]!.src).toBe("https://connect.facebook.net/en_US/fbevents.js");
    expect(inserted[0]!.before.meta).toEqual([
      ["consent", "grant"],
      ["set", "autoConfig", false, "1234567"],
      ["init", "1234567"],
      ["track", "PageView"],
    ]);
    await controller.decide(none);
    expect(queued().meta!.at(-1)).toEqual(["consent", "revoke"]);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("grants TikTok before loading and revokes on a refusal", async () => {
    const { controller, reload } = start(config([tiktok]));
    await controller.decide(marketingOnly);
    await vi.waitFor(() => expect(inserted).toHaveLength(1));
    expect(inserted[0]!.src).toBe(
      "https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=C4ABCDEFGHIJ&lib=ttq",
    );
    expect(inserted[0]!.before.tiktok).toEqual([["grantConsent"]]);
    expect(queued().tiktok).toEqual([["grantConsent"], ["page"]]);
    await controller.decide(none);
    expect(queued().tiktok!.at(-1)).toEqual(["revokeConsent"]);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("only holds TikTok when the configuration, not the visitor, stops it", async () => {
    let available = true;
    const fetcher = vi.fn(() =>
      available
        ? Promise.resolve(
            new Response(JSON.stringify(config([tiktok])), {
              headers: { "Content-Type": "application/json" },
            }),
          )
        : Promise.reject(new Error("offline")),
    );
    const { controller } = start(config([tiktok]), { configURL: "/config", fetcher });
    await controller.recheck();
    await controller.decide(marketingOnly);
    await vi.waitFor(() => expect(inserted).toHaveLength(1));
    available = false;
    await controller.recheck();
    expect(queued().tiktok!.at(-1)).toEqual(["holdConsent"]);
  });

  it("loads the LinkedIn Insight Tag only after permission", async () => {
    const { controller, reload } = start(config([linkedin]));
    await controller.decide(marketingOnly);
    await vi.waitFor(() => expect(inserted).toHaveLength(1));
    expect(inserted[0]!.src).toBe("https://snap.licdn.com/li.lms-analytics/insight.min.js");
    expect(page._linkedin_data_partner_ids).toEqual(["123456"]);
    await controller.decide(none);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("keeps a running tag when another tab saves the same permission again", async () => {
    const events = new EventTarget();
    const { controller, reload } = start(config([tiktok]), { events });
    await controller.decide(marketingOnly);
    await vi.waitFor(() => expect(inserted).toHaveLength(1));
    const other = start(config([]), { events: new EventTarget() }).controller;
    await other.decide(marketingOnly);
    const event = new Event("storage");
    Object.defineProperty(event, "key", { value: "rcooler.consent.v1.vendors" });
    events.dispatchEvent(event);
    expect(queued().tiktok!.at(-1)).toEqual(["page"]);
    expect(reload).not.toHaveBeenCalled();
  });

  it("restarts a tag loaded without permission when the policy is replaced", async () => {
    let current = config([uet], { mode: "advanced" });
    const fetcher = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(current), { headers: { "Content-Type": "application/json" } }),
      ),
    );
    const { controller, reload } = start(current, { configURL: "/config", fetcher });
    await vi.waitFor(() => expect(inserted).toHaveLength(1));
    current = structuredClone(current);
    current.policy.version++;
    await controller.recheck();
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe("embeds and generic gating", () => {
  const ui: ConsentUI = { open: vi.fn(), destroy: vi.fn() };
  const video = service("video", { kind: "youtube", category: "preferences" });
  const frames = () => [...document.querySelectorAll("iframe")];
  const load = () =>
    [...document.querySelectorAll("button")].find((node) => node.textContent === "Load content")!;

  it("loads one player on a click, from the privacy-enhanced domain, and drops it on refusal", async () => {
    const { controller } = start(config([video]));
    const container = document.createElement("div");
    document.body.append(container);
    mountIframePlaceholder(controller, "video", container, {
      source: "https://www.youtube.com/embed/abc_123?start=5",
      title: "Talk",
      ui,
    });
    expect(frames()).toHaveLength(0);
    load().click();
    expect(frames().map((frame) => frame.src)).toEqual([
      "https://www.youtube-nocookie.com/embed/abc_123?start=5",
    ]);
    expect(frames()[0]!.referrerPolicy).toBe("strict-origin-when-cross-origin");
    expect(controller.state.choices.preferences).toBe(false);
    await controller.decide(none);
    expect(frames()).toHaveLength(0);
    // A click after a refusal is a new explicit request for this one frame.
    load().click();
    expect(frames()).toHaveLength(1);
    await controller.decide({ ...none, preferences: true });
    expect(frames()).toHaveLength(1);
    await controller.decide(none);
    expect(frames()).toHaveLength(0);
  });

  it("offers only the preferences while a privacy restriction blocks the embed", () => {
    const open = vi.fn();
    const { controller } = start(
      config([
        {
          ...video,
          processing: {
            sale: true,
            sharing: false,
            targeted_advertising: false,
            sensitive_data: false,
          },
        },
      ]),
      { privacySignal: () => true },
    );
    const container = document.createElement("div");
    document.body.append(container);
    mountIframePlaceholder(controller, "video", container, {
      source: "https://www.youtube.com/embed/abc",
      title: "Talk",
      ui: { open, destroy: vi.fn() },
    });
    load().click();
    expect(frames()).toHaveLength(0);
    expect(open).toHaveBeenCalledOnce();
  });

  it("keeps declared markup inert until its category is allowed and refuses other addresses", async () => {
    const map = service("map", { kind: "google_maps", category: "preferences" });
    const helper = service("helper", {
      kind: "script",
      destination: "https://helper.example/widget.js",
    });
    document.body.innerHTML = `
      <div data-consent-embed="map" data-consent-src="https://www.google.com/maps/embed?pb=1"></div>
      <div data-consent-embed="map" data-consent-src="https://evil.example/maps/embed"></div>
      <div data-consent-embed="unknown" data-consent-src="https://www.google.com/maps/embed?pb=2"></div>
      <script type="text/plain" data-consent-service="helper"
        data-consent-src="https://helper.example/widget.js"></script>`;
    const { controller, reload } = start(config([map, helper]));
    mountDeclaredResources(controller, ui);
    await settle();
    expect(frames()).toHaveLength(0);
    expect(inserted).toEqual([]);
    await controller.decide(all);
    expect(frames().map((frame) => frame.src)).toEqual(["https://www.google.com/maps/embed?pb=1"]);
    expect(sources()).toEqual(["https://helper.example/widget.js"]);
    await controller.decide(none);
    expect(frames()).toHaveLength(0);
    expect(document.head.querySelectorAll("script")).toHaveLength(0);
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe("extended advertising and analytics vendors", () => {
  it("loads extra marketing pixels only after marketing consent and removes them on revoke", async () => {
    const pinterest = service("pinterest", { kind: "pinterest_tag", tag_id: "2612345678901" });
    const x = service("x", { kind: "x_pixel", tag_id: "o1a2b" });
    const reddit = service("reddit", { kind: "reddit_pixel", tag_id: "a2_abc123def4" });
    const snap = service("snap", {
      kind: "snapchat_pixel",
      tag_id: "12345678-1234-4123-8123-1234567890ab",
    });
    const { controller, reload } = start(config([pinterest, x, reddit, snap]));
    await settle();
    expect(sources()).toEqual([]);
    await controller.decide(marketingOnly);
    await vi.waitFor(() => expect(sources()).toHaveLength(4));
    expect(sources()).toEqual([
      "https://s.pinimg.com/ct/core.js",
      "https://static.ads-twitter.com/uwt.js",
      "https://www.redditstatic.com/ads/pixel.js",
      "https://sc-static.net/scevent.min.js",
    ]);
    await controller.decide(none);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("loads extra analytics vendors only after analytics consent with optional destinations", async () => {
    const plausible = service("plausible", {
      kind: "plausible",
      category: "analytics",
      tag_id: "example.com",
    });
    const matomo = service("matomo", {
      kind: "matomo",
      category: "analytics",
      tag_id: "3",
      destination: "https://analytics.example.com",
    });
    const umami = service("umami", {
      kind: "umami",
      category: "analytics",
      tag_id: "12345678-1234-4123-8123-1234567890ab",
    });
    const posthog = service("posthog", {
      kind: "posthog",
      category: "analytics",
      tag_id: "phc_AbCdEfGhIj1234567890",
      destination: "https://eu.i.posthog.com",
    });
    const hotjar = service("hotjar", {
      kind: "hotjar",
      category: "analytics",
      tag_id: "1234567",
    });
    const cf = service("cf", {
      kind: "cloudflare_analytics",
      category: "analytics",
      tag_id: "0123456789abcdef0123456789abcdef",
    });
    const { controller, reload } = start(config([plausible, matomo, umami, posthog, hotjar, cf]));
    await settle();
    expect(sources()).toEqual([]);
    await controller.decide(analyticsOnly);
    await vi.waitFor(() => expect(sources()).toHaveLength(6));
    expect(sources()).toEqual([
      "https://plausible.io/js/script.js",
      "https://analytics.example.com/matomo.js",
      "https://cloud.umami.is/script.js",
      "https://eu-assets.i.posthog.com/static/array.js",
      "https://static.hotjar.com/c/hotjar-1234567.js?sv=6",
      "https://static.cloudflareinsights.com/beacon.min.js",
    ]);
    expect(page._hjSettings).toEqual({ hjid: 1234567, hjsv: 6 });
    expect(page._paq).toContainEqual(["setSiteId", "3"]);
    await controller.decide(none);
    expect(reload).toHaveBeenCalledOnce();
  });
});
