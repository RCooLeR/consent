// Adapters for Microsoft Clarity, Microsoft Advertising UET and the Meta, TikTok and LinkedIn
// pixels, and the registration of every vendor service a policy declares.
import {
  advertisingRestricted,
  destinationAllowed,
  registerGA4,
  registerGoogleAds,
  registerGTM,
} from "./google.js";
import { appendScript, framed, requireService, vendorAdapter, watch } from "./tags.js";
import type { Category, ConsentController, ConsentState, Service, ServiceKind } from "./types.js";

/** Loads a vendor tag and returns its withdrawal, or undefined when the page already has one. */
type Load = (tagID: string, signal: AbortSignal, service: Service) => (() => void) | undefined;

function registerTag(
  controller: ConsentController,
  serviceID: string,
  kind: ServiceKind,
  hasDeniedMode: boolean,
  load: Load,
): () => void {
  requireService(controller, serviceID, kind);
  if (framed()) return () => undefined;
  let withdraw: (() => void) | undefined;
  return controller.register(
    serviceID,
    vendorAdapter({
      loadWithoutConsent:
        hasDeniedMode && controller.state.config.policy.vendors?.mode === "advanced",
      // A loaded vendor script cannot be stopped in place.
      get reloadOnRevoke() {
        return withdraw !== undefined;
      },
      async activate(context) {
        if (withdraw || !context.isAllowed()) return;
        // Confirm the configuration again immediately before contacting the vendor.
        if (!(await controller.recheck()) || withdraw || !context.isAllowed()) return;
        withdraw = load(context.service.tag_id ?? "", context.signal, context.service);
        return withdraw;
      },
    }),
  );
}

const grant = (granted: boolean) => (granted ? "granted" : "denied");
/** Whether the visitor refused, as opposed to a tag stopping because configuration did. */
const refused = (state: ConsentState, category: Category) =>
  category !== "necessary" &&
  state.error !== "config_unavailable" &&
  (advertisingRestricted(state) || (state.decided && !state.choices[category]));

type Queue = ((...args: unknown[]) => void) & { q?: unknown[] };

/** Clarity Consent API v2. Its ad signal needs a Microsoft advertising tag on the same page. */
export function registerClarity(controller: ConsentController, serviceID: string): () => void {
  return registerTag(controller, serviceID, "clarity", true, (id) => {
    const target = window as unknown as { clarity?: Queue };
    if (target.clarity) return undefined;
    const clarity: Queue = function () {
      // eslint-disable-next-line prefer-rest-params
      (clarity.q ??= []).push(arguments);
    };
    target.clarity = clarity;
    const stop = watch(
      controller,
      (state) => {
        const advertises = destinationAllowed(state, "uet");
        return {
          ad_Storage: grant(advertises && state.choices.marketing && !advertisingRestricted(state)),
          analytics_Storage: grant(destinationAllowed(state, "clarity")),
        };
      },
      (value) => target.clarity?.("consentv2", value),
    );
    const script = appendScript(`https://www.clarity.ms/tag/${encodeURIComponent(id)}`);
    return () => {
      stop();
      target.clarity?.("consentv2", { ad_Storage: "denied", analytics_Storage: "denied" });
      // The erase call also stops tracking until new consent, so only a refusal sends it.
      if (refused(controller.state, "analytics")) target.clarity?.("consent", false);
      script.remove();
    };
  });
}

interface UETQueue {
  push(...items: unknown[]): void;
}
type UETConstructor = new (options: Record<string, unknown>) => UETQueue;

/** Microsoft Advertising UET consent mode, which knows only ad_storage. */
export function registerUET(controller: ConsentController, serviceID: string): () => void {
  return registerTag(controller, serviceID, "uet", true, (id, signal) => {
    const target = window as unknown as { uetq?: UETQueue; UET?: UETConstructor };
    if (target.UET || (target.uetq && !Array.isArray(target.uetq))) return undefined;
    target.uetq ??= [] as unknown[];
    // Without a default UET assumes consent in most countries.
    target.uetq.push("consent", "default", { ad_storage: "denied" });
    let decided = false;
    const stop = watch(
      controller,
      (state) => {
        decided ||= state.decided;
        if (!decided && !advertisingRestricted(state)) return undefined;
        return {
          ad_storage: grant(destinationAllowed(state, "uet") && !advertisingRestricted(state)),
        };
      },
      (value) => target.uetq?.push("consent", "update", value),
    );
    const script = appendScript("https://bat.bing.com/bat.js");
    script.addEventListener("load", () => {
      if (signal.aborted || !target.UET) return;
      const tag = new target.UET({
        ti: id,
        q: target.uetq,
        enableAutoSpaTracking: false,
        // Consent comes from this adapter alone, not from whatever else UET could read.
        enableAutoConsent: false,
      });
      target.uetq = tag;
      tag.push("pageLoad");
    });
    return () => {
      stop();
      target.uetq?.push("consent", "update", { ad_storage: "denied" });
      script.remove();
    };
  });
}

type Pixel = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push?: Pixel;
  loaded?: boolean;
  version?: string;
};

/** Meta Pixel, only after marketing permission; withdrawal revokes and reloads. */
export function registerMetaPixel(controller: ConsentController, serviceID: string): () => void {
  return registerTag(controller, serviceID, "meta_pixel", false, (id) => {
    const target = window as unknown as { fbq?: Pixel; _fbq?: Pixel };
    if (target.fbq) return undefined;
    const fbq = function () {
      // eslint-disable-next-line prefer-rest-params
      const args = arguments as unknown as unknown[];
      if (fbq.callMethod) fbq.callMethod(...Array.from(args));
      else fbq.queue.push(args);
    } as Pixel;
    fbq.queue = [];
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = "2.0";
    target.fbq = fbq;
    target._fbq ??= fbq;
    fbq("consent", "grant");
    // No automatic collection of button texts and page metadata.
    fbq("set", "autoConfig", false, id);
    fbq("init", id);
    fbq("track", "PageView");
    const script = appendScript("https://connect.facebook.net/en_US/fbevents.js");
    return () => {
      fbq("consent", "revoke");
      script.remove();
    };
  });
}

type TikTokQueue = unknown[] & {
  methods: string[];
  setAndDefer(target: unknown, method: string): void;
  instance(id: string): unknown;
  load(id: string, options?: Record<string, unknown>): void;
  _i?: Record<string, unknown[] & { _u?: string }>;
  _t?: Record<string, number>;
  _o?: Record<string, unknown>;
} & Record<string, (...args: unknown[]) => void>;

const tiktokMethods = (
  "page track identify instances debug on off once ready alias group enableCookie " +
  "disableCookie holdConsent revokeConsent grantConsent"
).split(" ");
const tiktokEvents = "https://analytics.tiktok.com/i18n/pixel/events.js";

/** The queue of TikTok's published base code, which its events.js expects to find. */
function tiktokQueue(): { queue: TikTokQueue; script: () => HTMLScriptElement | undefined } {
  const queue = [] as unknown as TikTokQueue;
  let script: HTMLScriptElement | undefined;
  queue.methods = tiktokMethods;
  queue.setAndDefer = (target, method) => {
    const deferred = target as unknown[] & Record<string, unknown>;
    deferred[method] = (...args: unknown[]) => {
      deferred.push([method, ...args]);
    };
  };
  for (const method of tiktokMethods) queue.setAndDefer(queue, method);
  queue.instance = (id) => {
    const instance = queue._i?.[id] ?? [];
    for (const method of tiktokMethods) queue.setAndDefer(instance, method);
    return instance;
  };
  queue.load = (id, options = {}) => {
    queue._i = { ...queue._i, [id]: Object.assign([], { _u: tiktokEvents }) };
    queue._t = { ...queue._t, [id]: Date.now() };
    queue._o = { ...queue._o, [id]: options };
    script = appendScript(`${tiktokEvents}?sdkid=${encodeURIComponent(id)}&lib=ttq`);
  };
  return { queue, script: () => script };
}

/**
 * TikTok Pixel consent mode, only after marketing permission. A refusal revokes, which TikTok
 * documents as also deleting collected history; a mere configuration stop only holds.
 */
export function registerTikTokPixel(controller: ConsentController, serviceID: string): () => void {
  return registerTag(controller, serviceID, "tiktok_pixel", false, (id) => {
    const target = window as unknown as { ttq?: TikTokQueue; TiktokAnalyticsObject?: string };
    if (target.ttq) return undefined;
    const { queue, script } = tiktokQueue();
    target.TiktokAnalyticsObject = "ttq";
    target.ttq = queue;
    queue.grantConsent!();
    queue.load(id);
    queue.page!();
    return () => {
      if (refused(controller.state, "marketing")) target.ttq?.revokeConsent!();
      else target.ttq?.holdConsent!();
      script()?.remove();
    };
  });
}

type LinkedInQueue = ((a: unknown, b?: unknown) => void) & { q: unknown[] };

/** LinkedIn Insight Tag has no consent API: load after permission, reload on withdrawal. */
export function registerLinkedInInsight(
  controller: ConsentController,
  serviceID: string,
): () => void {
  return registerTag(controller, serviceID, "linkedin_insight", false, (id) => {
    const target = window as unknown as {
      lintrk?: LinkedInQueue;
      _linkedin_partner_id?: string;
      _linkedin_data_partner_ids?: string[];
    };
    if (target.lintrk) return undefined;
    target._linkedin_partner_id = id;
    (target._linkedin_data_partner_ids ??= []).push(id);
    const lintrk = ((a: unknown, b?: unknown) => {
      lintrk.q.push([a, b]);
    }) as LinkedInQueue;
    lintrk.q = [];
    target.lintrk = lintrk;
    const script = appendScript("https://snap.licdn.com/li.lms-analytics/insight.min.js");
    return () => script.remove();
  });
}

type PintrkQueue = ((...args: unknown[]) => void) & { queue: unknown[]; version: string };

/** Pinterest Tag, loaded after marketing consent; reload on withdrawal. */
export function registerPinterestTag(controller: ConsentController, serviceID: string): () => void {
  return registerTag(controller, serviceID, "pinterest_tag", false, (id) => {
    const target = window as unknown as { pintrk?: PintrkQueue };
    if (target.pintrk) return undefined;
    const pintrk = ((...args: unknown[]) => {
      pintrk.queue.push(args);
    }) as PintrkQueue;
    pintrk.queue = [];
    pintrk.version = "3.0";
    target.pintrk = pintrk;
    pintrk("load", id);
    pintrk("page");
    const script = appendScript("https://s.pinimg.com/ct/core.js");
    return () => script.remove();
  });
}

type XQueue = ((...args: unknown[]) => void) & {
  exe?: (...args: unknown[]) => void;
  queue: unknown[];
  version: string;
};

/** X (Twitter) Pixel, loaded after marketing consent; reload on withdrawal. */
export function registerXPixel(controller: ConsentController, serviceID: string): () => void {
  return registerTag(controller, serviceID, "x_pixel", false, (id) => {
    const target = window as unknown as { twq?: XQueue };
    if (target.twq) return undefined;
    const twq = ((...args: unknown[]) => {
      if (twq.exe) twq.exe(...args);
      else twq.queue.push(args);
    }) as XQueue;
    twq.version = "1.1";
    twq.queue = [];
    target.twq = twq;
    twq("config", id);
    const script = appendScript("https://static.ads-twitter.com/uwt.js");
    return () => script.remove();
  });
}

type RedditQueue = ((...args: unknown[]) => void) & {
  sendEvent?: (...args: unknown[]) => void;
  callQueue: unknown[];
};

/** Reddit Pixel, loaded after marketing consent; reload on withdrawal. */
export function registerRedditPixel(controller: ConsentController, serviceID: string): () => void {
  return registerTag(controller, serviceID, "reddit_pixel", false, (id) => {
    const target = window as unknown as { rdt?: RedditQueue };
    if (target.rdt) return undefined;
    const rdt = ((...args: unknown[]) => {
      if (rdt.sendEvent) rdt.sendEvent(...args);
      else rdt.callQueue.push(args);
    }) as RedditQueue;
    rdt.callQueue = [];
    target.rdt = rdt;
    rdt("init", id);
    rdt("track", "PageVisit");
    const script = appendScript("https://www.redditstatic.com/ads/pixel.js");
    return () => script.remove();
  });
}

type SnapQueue = ((...args: unknown[]) => void) & {
  handleRequest?: (...args: unknown[]) => void;
  queue: unknown[];
};

/** Snapchat Pixel, loaded after marketing consent; reload on withdrawal. */
export function registerSnapchatPixel(
  controller: ConsentController,
  serviceID: string,
): () => void {
  return registerTag(controller, serviceID, "snapchat_pixel", false, (id) => {
    const target = window as unknown as { snaptr?: SnapQueue };
    if (target.snaptr) return undefined;
    const snaptr = ((...args: unknown[]) => {
      if (snaptr.handleRequest) snaptr.handleRequest(...args);
      else snaptr.queue.push(args);
    }) as SnapQueue;
    snaptr.queue = [];
    target.snaptr = snaptr;
    snaptr("init", id);
    snaptr("track", "PAGE_VIEW");
    const script = appendScript("https://sc-static.net/scevent.min.js");
    return () => script.remove();
  });
}

/** Plausible Analytics, loaded after analytics consent (supports self-hosted script URL). */
export function registerPlausible(controller: ConsentController, serviceID: string): () => void {
  return registerTag(controller, serviceID, "plausible", false, (id, _signal, service) => {
    const src = service.destination || "https://plausible.io/js/script.js";
    if (
      [...document.querySelectorAll("script[data-domain]")].some(
        (el) => el.getAttribute("data-domain") === id,
      )
    )
      return undefined;
    const script = document.createElement("script");
    script.defer = true;
    script.setAttribute("data-domain", id);
    script.src = src;
    document.head.append(script);
    return () => script.remove();
  });
}

/** Matomo Analytics, loaded after analytics consent against the configured Matomo base URL. */
export function registerMatomo(controller: ConsentController, serviceID: string): () => void {
  return registerTag(controller, serviceID, "matomo", false, (id, _signal, service) => {
    const base = service.destination?.replace(/\/?$/, "/");
    if (!base) return undefined;
    const target = window as unknown as { _paq?: unknown[][] };
    if (target._paq) return undefined;
    target._paq = [
      ["trackPageView"],
      ["enableLinkTracking"],
      ["setTrackerUrl", `${base}matomo.php`],
      ["setSiteId", id],
    ];
    const script = appendScript(`${base}matomo.js`);
    return () => script.remove();
  });
}

/** Umami Analytics, loaded after analytics consent (supports self-hosted script URL). */
export function registerUmami(controller: ConsentController, serviceID: string): () => void {
  return registerTag(controller, serviceID, "umami", false, (id, _signal, service) => {
    const src = service.destination || "https://cloud.umami.is/script.js";
    if (
      [...document.querySelectorAll("script[data-website-id]")].some(
        (el) => el.getAttribute("data-website-id") === id,
      )
    )
      return undefined;
    const script = document.createElement("script");
    script.defer = true;
    script.setAttribute("data-website-id", id);
    script.src = src;
    document.head.append(script);
    return () => script.remove();
  });
}

type PostHogStub = unknown[] & {
  __SV?: number;
  _i?: unknown[];
  init: (key: string, config: Record<string, unknown>, name?: string) => void;
  opt_out_capturing?: () => void;
};

/** PostHog Analytics, loaded after analytics consent (US/EU cloud or self-hosted destination). */
export function registerPostHog(controller: ConsentController, serviceID: string): () => void {
  return registerTag(controller, serviceID, "posthog", false, (id, _signal, service) => {
    const target = window as unknown as { posthog?: PostHogStub };
    if (target.posthog) return undefined;
    const apiHost = (service.destination || "https://us.i.posthog.com").replace(/\/+$/, "");
    const assetsHost = apiHost.includes("eu.i.posthog.com")
      ? "https://eu-assets.i.posthog.com"
      : apiHost.includes("us.i.posthog.com")
        ? "https://us-assets.i.posthog.com"
        : apiHost;
    const stub = [] as unknown as PostHogStub;
    stub.__SV = 1;
    stub._i = [];
    stub.init = (key, cfg, name) => {
      stub._i!.push([key, cfg, name ?? "posthog"]);
    };
    target.posthog = stub;
    stub.init(id, { api_host: apiHost, person_profiles: "identified_only" });
    const script = appendScript(`${assetsHost}/static/array.js`);
    return () => {
      target.posthog?.opt_out_capturing?.();
      script.remove();
    };
  });
}

/** Hotjar UX & heatmaps, loaded after analytics consent; reload on withdrawal. */
export function registerHotjar(controller: ConsentController, serviceID: string): () => void {
  return registerTag(controller, serviceID, "hotjar", false, (id) => {
    const target = window as unknown as {
      hj?: Queue;
      _hjSettings?: { hjid: number; hjsv: number };
    };
    if (target.hj) return undefined;
    const hj: Queue = function () {
      // eslint-disable-next-line prefer-rest-params
      (hj.q ??= []).push(arguments);
    };
    target.hj = hj;
    target._hjSettings = { hjid: Number(id), hjsv: 6 };
    const script = appendScript(
      `https://static.hotjar.com/c/hotjar-${encodeURIComponent(id)}.js?sv=6`,
    );
    return () => script.remove();
  });
}

/** Cloudflare Web Analytics beacon, loaded after analytics consent. */
export function registerCloudflareAnalytics(
  controller: ConsentController,
  serviceID: string,
): () => void {
  return registerTag(controller, serviceID, "cloudflare_analytics", false, (id) => {
    if (document.querySelector("script[data-cf-beacon]")) return undefined;
    const script = document.createElement("script");
    script.defer = true;
    script.src = "https://static.cloudflareinsights.com/beacon.min.js";
    script.setAttribute("data-cf-beacon", JSON.stringify({ token: id }));
    document.head.append(script);
    return () => script.remove();
  });
}

const adapters: Partial<
  Record<ServiceKind, (controller: ConsentController, serviceID: string) => () => void>
> = {
  ga4: registerGA4,
  gtm: registerGTM,
  google_ads: registerGoogleAds,
  clarity: registerClarity,
  uet: registerUET,
  meta_pixel: registerMetaPixel,
  tiktok_pixel: registerTikTokPixel,
  linkedin_insight: registerLinkedInInsight,
  pinterest_tag: registerPinterestTag,
  x_pixel: registerXPixel,
  reddit_pixel: registerRedditPixel,
  snapchat_pixel: registerSnapchatPixel,
  plausible: registerPlausible,
  matomo: registerMatomo,
  umami: registerUmami,
  posthog: registerPostHog,
  hotjar: registerHotjar,
  cloudflare_analytics: registerCloudflareAnalytics,
};

/** Connects every declared service which has a built-in tag adapter. */
export function registerVendors(controller: ConsentController): () => void {
  let signature = "";
  let disposers: (() => void)[] = [];
  const unsubscribe = controller.subscribe(({ config }) => {
    const next = JSON.stringify([config.policy.services, config.policy.vendors]);
    if (signature === next) return;
    signature = next;
    disposers.forEach((dispose) => dispose());
    disposers = config.policy.services.flatMap((service) => {
      const adapter = adapters[service.kind];
      return adapter ? [adapter(controller, service.id)] : [];
    });
  });
  return () => {
    unsubscribe();
    disposers.forEach((dispose) => dispose());
  };
}
