// Adapters for Microsoft Clarity, Microsoft Advertising UET and the Meta, TikTok and LinkedIn
// pixels, and the registration of every vendor service a policy declares.
import { advertisingRestricted, registerGA4, registerGoogleAds, registerGTM } from "./google.js";
import { appendScript, framed, requireService, watch } from "./tags.js";
import type { Category, ConsentController, ConsentState, ServiceKind } from "./types.js";

/** Loads a vendor tag and returns its withdrawal, or undefined when the page already has one. */
type Load = (tagID: string, signal: AbortSignal) => (() => void) | undefined;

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
  return controller.register(serviceID, {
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
      withdraw = load(context.service.tag_id ?? "", context.signal);
      return withdraw;
    },
  });
}

const grant = (granted: boolean) => (granted ? "granted" : "denied");
/** Whether the visitor refused, as opposed to a tag stopping because configuration did. */
const refused = (state: ConsentState, category: Category) =>
  category !== "necessary" &&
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
        const advertises = state.config.policy.services.some(
          (service) => service.kind === "uet" && state.config.allowed_services.includes(service.id),
        );
        return {
          ad_Storage: grant(advertises && state.choices.marketing && !advertisingRestricted(state)),
          analytics_Storage: grant(state.choices.analytics),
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
        return { ad_storage: grant(state.choices.marketing && !advertisingRestricted(state)) };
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
};

/** Connects every declared service which has a built-in tag adapter. */
export function registerVendors(controller: ConsentController): () => void {
  const disposers = controller.state.config.policy.services.flatMap((service) => {
    const adapter = adapters[service.kind];
    return adapter ? [adapter(controller, service.id)] : [];
  });
  return () => disposers.forEach((dispose) => dispose());
}
