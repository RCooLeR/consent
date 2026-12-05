import type { ConsentController, ServiceAdapter, ServiceContext } from "./types.js";
import type { ConsentUI } from "./ui.js";
import { safeURL } from "./validation.js";
function matchesDestination(context: ServiceContext, source: string): boolean {
  return Boolean(
    context.service.destination &&
    new URL(context.service.destination).href === new URL(source).href,
  );
}

/** Explicit deferred scripts must never also appear as active script tags in the host HTML. */
export function deferredScript(
  source: string,
  options: { nonce?: string; reloadOnRevoke?: boolean } = {},
): ServiceAdapter {
  if (!safeURL(source)) throw new Error("Deferred scripts require an HTTPS URL");
  return {
    reloadOnRevoke: options.reloadOnRevoke ?? true,
    activate(context) {
      if (!context.isAllowed() || !matchesDestination(context, source)) return;
      const script = document.createElement("script");
      script.async = true;
      script.src = source;
      script.referrerPolicy = "no-referrer";
      if (options.nonce) script.nonce = options.nonce;
      context.signal.addEventListener("abort", () => script.remove(), { once: true });
      if (!context.isAllowed()) return;
      document.head.append(script);
      return () => script.remove();
    },
  };
}
export interface IframeOptions {
  source: string;
  title: string;
  message?: string;
  buttonLabel?: string;
  sandbox?: string;
  ui: ConsentUI;
}
interface FrameMount {
  activate(context: ServiceContext): void;
  cleanup(): void;
}
interface FrameGroup {
  mounts: Set<FrameMount>;
  context?: ServiceContext;
  unregister(): void;
}
const frameGroups = new WeakMap<ConsentController, Map<string, FrameGroup>>();
/** A placeholder is inert until both category permission and host page eligibility permit its service. */
export function mountIframePlaceholder(
  controller: ConsentController,
  serviceID: string,
  container: HTMLElement,
  options: IframeOptions,
): () => void {
  if (!safeURL(options.source)) throw new Error("Frames require an HTTPS URL");
  const placeholder = document.createElement("div");
  placeholder.className = "consent-placeholder";
  const message = document.createElement("p");
  message.textContent = options.message ?? "This content requires your permission.";
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = options.buttonLabel ?? "Privacy preferences";
  button.addEventListener("click", () => options.ui.open(button));
  placeholder.append(message, button);
  container.append(placeholder);
  const groups = frameGroups.get(controller) ?? new Map<string, FrameGroup>();
  frameGroups.set(controller, groups);
  let frame: HTMLIFrameElement | undefined;
  const mount: FrameMount = {
    cleanup() {
      frame?.remove();
      frame = undefined;
      placeholder.hidden = false;
    },
    activate(context) {
      mount.cleanup();
      if (
        context.service.kind !== "iframe" ||
        !context.isAllowed() ||
        !matchesDestination(context, options.source)
      )
        return;
      frame = document.createElement("iframe");
      frame.title = options.title;
      frame.referrerPolicy = "no-referrer";
      // A host can explicitly add capabilities, but the safe default grants none.
      frame.setAttribute("sandbox", options.sandbox ?? "");
      frame.src = options.source;
      if (!context.isAllowed()) return;
      placeholder.hidden = true;
      container.append(frame);
      context.signal.addEventListener("abort", () => mount.cleanup(), { once: true });
    },
  };
  let group = groups.get(serviceID);
  if (!group) {
    group = {
      mounts: new Set([mount]),
      unregister() {
        /* Replaced by the registration below. */
      },
    };
    groups.set(serviceID, group);
    const current = group;
    try {
      group.unregister = controller.register(serviceID, {
        activate(context) {
          current.context = context;
          for (const item of current.mounts) item.activate(context);
          return () => {
            if (current.context !== context) return;
            delete current.context;
            for (const item of current.mounts) item.cleanup();
          };
        },
      });
    } catch (error) {
      groups.delete(serviceID);
      placeholder.remove();
      throw error;
    }
  } else {
    group.mounts.add(mount);
    if (group.context && !group.context.signal.aborted) mount.activate(group.context);
  }
  const current = group;
  let disposed = false;
  return () => {
    // A repeated disposer must not forget a group which a later mount has created.
    if (disposed) return;
    disposed = true;
    mount.cleanup();
    current.mounts.delete(mount);
    if (current.mounts.size === 0) {
      current.unregister();
      groups.delete(serviceID);
    }
    placeholder.remove();
  };
}

type AnalyticsWindow = Window & { rcoolerConsentLayer?: unknown[] };
const denied = {
  analytics_storage: "denied",
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
};

/** Strict basic consent mode: no Google load, preconnect, queued event or page URL before permission. */
export function registerGA4(controller: ConsentController, serviceID: string): () => void {
  const service = controller.state.config.policy.services.find((item) => item.id === serviceID);
  if (!service || service.kind !== "ga4")
    throw new Error("GA4 adapter requires a declared GA4 service");
  if (window.top !== window.self || location.search || location.hash) return () => undefined;
  const page = location.origin + location.pathname;
  let invalidated = false;
  let loaded = false;
  let queue: ((...args: unknown[]) => void) | undefined;
  const eligible = () =>
    !invalidated &&
    location.origin + location.pathname === page &&
    !location.search &&
    !location.hash;
  const invalidate = () => {
    if (eligible()) return;
    // With nothing loaded and an address which cannot be measured, such as after an in-page
    // anchor, a reload would achieve nothing.
    if (!loaded && (location.search || location.hash)) return;
    invalidated = true;
    queue?.("consent", "update", denied);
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
  const unregister = controller.register(serviceID, {
    reloadOnRevoke: true,
    async activate(context) {
      if (loaded || !eligible() || !context.isAllowed()) return;
      if (!(await controller.recheck()) || !eligible() || !context.isAllowed()) return;
      const target = window as AnalyticsWindow;
      if (Object.prototype.hasOwnProperty.call(target, "rcoolerConsentLayer")) return;
      target.rcoolerConsentLayer = [];
      queue = function () {
        // gtag.js runs commands pushed as Arguments objects only; it ignores plain arrays.
        // eslint-disable-next-line prefer-rest-params
        target.rcoolerConsentLayer?.push(arguments);
      };
      loaded = true;
      queue("consent", "default", denied);
      queue("consent", "update", { ...denied, analytics_storage: "granted" });
      queue("js", new Date());
      queue("config", context.service.measurement_id, {
        send_page_view: false,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        page_location: page,
        page_referrer: "",
      });
      queue("event", "page_view", {
        send_to: context.service.measurement_id,
        page_location: page,
        page_referrer: "",
      });
      const script = document.createElement("script");
      script.async = true;
      script.referrerPolicy = "no-referrer";
      script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(context.service.measurement_id ?? "")}&l=rcoolerConsentLayer`;
      const cleanup = () => {
        queue?.("consent", "update", denied);
        script.remove();
      };
      context.signal.addEventListener("abort", cleanup, { once: true });
      if (!context.isAllowed() || !eligible()) {
        cleanup();
        return;
      }
      document.head.append(script);
      return cleanup;
    },
  });
  return () => {
    unregister();
    if (history.pushState === push) history.pushState = originalPush;
    if (history.replaceState === replace) history.replaceState = originalReplace;
    window.removeEventListener("hashchange", invalidate);
    window.removeEventListener("popstate", invalidate);
  };
}
