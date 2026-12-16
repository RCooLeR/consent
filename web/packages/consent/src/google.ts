// Google tags: Consent Mode v2 signals and the command layer which gtag.js (GA4 and Google Ads)
// and Google Tag Manager share.
import { blockedInRegion, serviceRestricted } from "./regional.js";
import type {
  ConsentController,
  ConsentState,
  GoogleConsentType,
  ServiceKind,
  Category,
} from "./types.js";
import { appendScript, framed, requireService, vendorAdapter, watch } from "./tags.js";

type Signal = "granted" | "denied";
export type GoogleSignals = Record<GoogleConsentType | "security_storage", Signal>;
const signal = (granted: boolean): Signal => (granted ? "granted" : "denied");

/** Sale, sharing or targeted-advertising restrictions, from the visitor or Global Privacy Control. */
export function advertisingRestricted(state: ConsentState): boolean {
  const { sale, sharing, targeted_advertising } = state.restrictions;
  return state.privacy_signals.gpc || sale || sharing || targeted_advertising;
}

function deniedSignals(): GoogleSignals {
  return {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    analytics_storage: "denied",
    functionality_storage: "denied",
    personalization_storage: "denied",
    security_storage: "granted",
  };
}

/** Shared signals must not grant a destination which is blocked at the service boundary. */
export function destinationAllowed(
  state: ConsentState,
  kind: ServiceKind,
  category?: Category,
): boolean {
  const service = state.config.policy.services.find((item) => item.kind === kind);
  return Boolean(
    service &&
    state.config.enabled &&
    service.category !== "necessary" &&
    (!category || category === service.category) &&
    state.choices[service.category] &&
    state.config.allowed_services.includes(service.id) &&
    !blockedInRegion(state.config, service.id) &&
    !serviceRestricted(service, state.restrictions, state.privacy_signals.gpc),
  );
}
export function googleSignals(state: ConsentState): GoogleSignals {
  const { services, vendors } = state.config.policy;
  const has = (kind: ServiceKind) => services.some((service) => service.kind === kind);
  const measurable =
    (has("ga4")
      ? destinationAllowed(state, "ga4")
      : destinationAllowed(state, "gtm", "analytics")) &&
    (vendors?.google?.ga4_delivery !== "gtm" || destinationAllowed(state, "gtm", "analytics"));
  const advertising = signal(
    !advertisingRestricted(state) &&
      (has("google_ads")
        ? destinationAllowed(state, "google_ads")
        : destinationAllowed(state, "gtm", "marketing")),
  );
  const preferences = signal(destinationAllowed(state, "gtm", "preferences"));
  return {
    ad_storage: advertising,
    ad_user_data: advertising,
    ad_personalization: advertising,
    analytics_storage: signal(state.choices.analytics && measurable),
    functionality_storage: preferences,
    personalization_storage: preferences,
    security_storage: "granted",
  };
}

interface GoogleTag {
  command(...args: unknown[]): void;
  push(message: Record<string, unknown>): void;
  /** Loads gtag.js once; later destinations only add their config command. */
  gtag(id: string, configure: () => void): HTMLScriptElement;
  deny(): void;
}
const tags = new WeakMap<ConsentController, GoogleTag>();

/**
 * Starts the controller's Google layer: all consent defaults and options, then the visitor's
 * stored choice, all before any Google script exists. Later changes follow as updates.
 */
function googleTag(controller: ConsentController): GoogleTag | undefined {
  const existing = tags.get(controller);
  if (existing) return existing;
  const { policy } = controller.state.config;
  const container = policy.services.some((service) => service.kind === "gtm");
  // Tag Manager and its templates expect dataLayer; direct tags keep a private layer.
  const name = container ? "dataLayer" : "rcoolerConsentLayer";
  const target = window as unknown as Record<string, unknown>;
  if (!container && Object.hasOwn(target, name)) return undefined;
  const layer = (target[name] ??= []) as unknown[];
  const command: (...args: unknown[]) => void = function () {
    // Google tags run commands pushed as Arguments objects only; they ignore plain arrays.
    // eslint-disable-next-line prefer-rest-params
    layer.push(arguments);
  };
  const settings = policy.vendors?.google;
  const wait = settings?.wait_for_update_ms ? { wait_for_update: settings.wait_for_update_ms } : {};
  command("consent", "default", { ...deniedSignals(), ...wait });
  // Legacy regional grants are read for compatibility but never sent to a vendor.
  if (settings?.ads_data_redaction) command("set", "ads_data_redaction", true);
  if (settings?.url_passthrough) command("set", "url_passthrough", true);
  let decided = false;
  watch(
    controller,
    (state) => {
      decided ||= state.decided;
      if (decided) return googleSignals(state);
      // A restriction can precede a category decision.
      if (!advertisingRestricted(state)) return undefined;
      return { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" };
    },
    (update) => command("consent", "update", update),
  );
  if (container)
    watch(
      controller,
      (state) => {
        const effective = googleSignals(state);
        const permitted = destinationAllowed(state, "gtm");
        const measurement = state.config.policy.services.find((service) => service.kind === "ga4");
        const provideID =
          permitted &&
          effective.analytics_storage === "granted" &&
          settings?.ga4_delivery === "gtm";
        return {
          ...(settings?.ga4_delivery === "gtm"
            ? {
                rcooler_ga4_measurement_id: provideID ? measurement?.measurement_id : null,
                rcooler_page_location: provideID ? location.origin + location.pathname : null,
              }
            : {}),
          event: "rcooler_consent_update",
          rcooler_consent: {
            decided: state.decided,
            preferences: permitted && effective.functionality_storage === "granted",
            analytics: permitted && effective.analytics_storage === "granted",
            marketing: permitted && effective.ad_storage === "granted",
          },
        };
      },
      (detail) => layer.push(detail),
    );
  let script: HTMLScriptElement | undefined;
  const tag: GoogleTag = {
    command,
    push: (message) => {
      layer.push(message);
    },
    gtag(id, configure) {
      if (!script) command("js", new Date());
      configure();
      const custom = container ? "" : `&l=${name}`;
      script ??= appendScript(
        `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}${custom}`,
        "no-referrer",
      );
      return script;
    },
    deny: () => command("consent", "update", deniedSignals()),
  };
  tags.set(controller, tag);
  return tag;
}

/** Registers a Google adapter which loads at most once and reloads the page to unload. */
function registerGoogle(
  controller: ConsentController,
  serviceID: string,
  load: (tag: GoogleTag, tagID: string) => HTMLScriptElement | undefined,
  ready: () => boolean = () => true,
): () => void {
  let tag: GoogleTag | undefined;
  return controller.register(
    serviceID,
    vendorAdapter({
      loadWithoutConsent: controller.state.config.policy.vendors?.mode === "advanced",
      get reloadOnRevoke() {
        return tag !== undefined;
      },
      async activate(context) {
        if (tag || !ready() || !context.isAllowed()) return;
        // Confirm the configuration again immediately before contacting Google.
        if (!(await controller.recheck()) || tag || !ready() || !context.isAllowed()) return;
        tag = googleTag(controller);
        if (!tag) return;
        const current = tag;
        const script = load(
          current,
          context.service.measurement_id ?? context.service.tag_id ?? "",
        );
        return () => {
          current.deny();
          script?.remove();
        };
      },
    }),
  );
}

/**
 * Direct GA4: one sanitized page view, only on addresses without query or fragment. With
 * vendors.google.ga4_delivery "gtm" the container owns GA4 and this adapter does nothing.
 */
export function registerGA4(controller: ConsentController, serviceID: string): () => void {
  requireService(controller, serviceID, "ga4");
  if (controller.state.config.policy.vendors?.google?.ga4_delivery === "gtm")
    return () => undefined;
  if (framed() || location.search || location.hash) return () => undefined;
  const page = location.origin + location.pathname;
  let invalidated = false;
  let active: GoogleTag | undefined;
  const eligible = () =>
    !invalidated &&
    location.origin + location.pathname === page &&
    !location.search &&
    !location.hash;
  const invalidate = () => {
    if (eligible()) return;
    // With nothing loaded and an address which cannot be measured, such as after an in-page
    // anchor, a reload would achieve nothing.
    if (!active && (location.search || location.hash)) return;
    invalidated = true;
    active?.deny();
    // Keep the original document URL contract even if a router changes location before opt-in.
    location.reload();
  };
  // Preserve the original methods for restoration; the wrappers below apply their History receiver.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const originalPush = history.pushState;
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const originalReplace = history.replaceState;
  const push: History["pushState"] = function (this: History, ...args) {
    originalPush.apply(this, args);
    invalidate();
  };
  const replace: History["replaceState"] = function (this: History, ...args) {
    originalReplace.apply(this, args);
    invalidate();
  };
  history.pushState = push;
  history.replaceState = replace;
  window.addEventListener("hashchange", invalidate);
  window.addEventListener("popstate", invalidate);
  const unregister = registerGoogle(
    controller,
    serviceID,
    (tag, id) => {
      active = tag;
      return tag.gtag(id, () => {
        tag.command("config", id, {
          send_page_view: false,
          allow_google_signals: false,
          allow_ad_personalization_signals: false,
          page_location: page,
          page_referrer: "",
        });
        tag.command("event", "page_view", { send_to: id, page_location: page, page_referrer: "" });
      });
    },
    eligible,
  );
  return () => {
    unregister();
    if (history.pushState === push) history.pushState = originalPush;
    if (history.replaceState === replace) history.replaceState = originalReplace;
    window.removeEventListener("hashchange", invalidate);
    window.removeEventListener("popstate", invalidate);
  };
}

/** Google Ads through gtag.js. Click identifiers stay in the address for Google to read. */
export function registerGoogleAds(controller: ConsentController, serviceID: string): () => void {
  requireService(controller, serviceID, "google_ads");
  if (framed()) return () => undefined;
  return registerGoogle(controller, serviceID, (tag, id) =>
    tag.gtag(id, () => tag.command("config", id)),
  );
}

/**
 * Google Tag Manager. Consent defaults and the stored choice are in dataLayer before the
 * container; every change adds a consent update and an rcooler_consent_update event.
 */
export function registerGTM(controller: ConsentController, serviceID: string): () => void {
  requireService(controller, serviceID, "gtm");
  if (framed()) return () => undefined;
  return registerGoogle(controller, serviceID, (tag, id) => {
    // A theme which installs the same container itself must not get a second copy.
    if (document.querySelector(`script[src*="/gtm.js?id=${id}"]`)) return undefined;
    tag.push({ "gtm.start": Date.now(), event: "gtm.js" });
    return appendScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(id)}`);
  });
}
