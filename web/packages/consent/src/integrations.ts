// Generic gating for vendors without a consent API: deferred scripts, frame placeholders,
// click-to-load embeds and their declarative form in host markup.
import type {
  ConsentController,
  Service,
  ServiceAdapter,
  ServiceContext,
  ServiceKind,
} from "./types.js";
import type { ConsentUI } from "./ui.js";
import { localized } from "./regional.js";
import { safeURL } from "./validation.js";

const sameAddress = (first: string, second: string) => new URL(first).href === new URL(second).href;
function matchesDestination(service: Service, source: string): boolean {
  return Boolean(service.destination && sameAddress(service.destination, source));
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
      if (!context.isAllowed() || !matchesDestination(context.service, source)) return;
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

interface EmbedRule {
  /** The address to load for a requested one, or undefined when the vendor kind refuses it. */
  address(url: URL): string | undefined;
  sandbox: string;
  allow: string;
}
const playerSandbox =
  "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation";
const embedRules: Partial<Record<ServiceKind, EmbedRule>> = {
  youtube: {
    // Always the privacy-enhanced domain, whichever player address the content carries.
    address: (url) =>
      /^(?:www\.)?youtube(?:-nocookie)?\.com$/.test(url.hostname) &&
      /^\/embed\/[A-Za-z0-9_-]{1,64}$/.test(url.pathname)
        ? `https://www.youtube-nocookie.com${url.pathname}${url.search}`
        : undefined,
    sandbox: playerSandbox,
    allow: "encrypted-media; fullscreen; picture-in-picture",
  },
  google_maps: {
    address: (url) =>
      url.hostname === "www.google.com" &&
      /^\/maps\/embed(?:\/v1\/(?:place|view|directions|streetview|search))?$/.test(url.pathname)
        ? url.href
        : undefined,
    sandbox: playerSandbox,
    allow: "fullscreen",
  },
};

/** The frame address a service permits for a requested one. */
function frameAddress(service: Service | undefined, source: string): string | undefined {
  if (!service) return undefined;
  if (service.kind === "iframe") return matchesDestination(service, source) ? source : undefined;
  const url = new URL(source);
  return url.port ? undefined : embedRules[service.kind]?.address(url);
}

export interface IframeOptions {
  source: string;
  title: string;
  message?: string;
  /** Label of the button which opens the preferences. */
  buttonLabel?: string;
  /**
   * Offer to load only this frame, for this page view, without granting its category. On by
   * default for youtube and google_maps services.
   */
  clickToLoad?: boolean;
  loadLabel?: string;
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
/**
 * A placeholder is inert until host page eligibility and either the category permission or, with
 * click-to-load, an explicit click on this one frame permit its service.
 */
export function mountIframePlaceholder(
  controller: ConsentController,
  serviceID: string,
  container: HTMLElement,
  options: IframeOptions,
): () => void {
  if (!safeURL(options.source)) throw new Error("Frames require an HTTPS URL");
  const service = () =>
    controller.state.config.policy.services.find((item) => item.id === serviceID);
  const declared = service();
  const rule = declared && embedRules[declared.kind];
  const clickToLoad =
    (options.clickToLoad ?? rule !== undefined) &&
    Boolean(rule) &&
    (!controller.state.config.receipt_url || controller.state.config.receipt_version === 2);
  const labels = options.ui.labels;
  const provider = declared?.provider ?? "";
  const placeholder = document.createElement("div");
  placeholder.className = "consent-placeholder";
  const message = document.createElement("p");
  message.textContent =
    options.message ??
    (clickToLoad
      ? (labels?.embedMessage ?? "Loading this content contacts {provider}.").replace(
          "{provider}",
          provider,
        )
      : (labels?.embedBlocked ?? "This content requires your permission."));
  const button = (text: string, action: (source: HTMLButtonElement) => void) => {
    const node = document.createElement("button");
    node.type = "button";
    node.textContent = text;
    node.addEventListener("click", () => action(node));
    return node;
  };
  placeholder.append(message);
  if (declared && clickToLoad) {
    const purpose = document.createElement("p");
    purpose.textContent =
      localized(declared.descriptions ?? {}, document.documentElement.lang)?.value ??
      declared.description;
    const storage = document.createElement("p");
    storage.textContent = declared.storage
      .map((item) => item.name + " (" + item.type + ")")
      .join(", ");
    const policy = document.createElement("a");
    policy.textContent = labels?.privacy ?? "Privacy policy";
    policy.href = declared.policy_url;
    policy.rel = "noopener noreferrer";
    placeholder.append(purpose, storage, policy);
  }
  let mounted = true;
  const sameService = () => JSON.stringify(declared) === JSON.stringify(service());
  let permitted: string | undefined;
  /** The decision which was current when the visitor asked for this one frame. */
  let clicked: number | undefined;
  let frame: HTMLIFrameElement | undefined;
  function refresh(): void {
    const current = service();
    const address =
      permitted ?? (clicked === undefined ? undefined : frameAddress(current, options.source));
    if (frame && frame.src === (address && new URL(address).href)) return;
    frame?.remove();
    frame = undefined;
    placeholder.hidden = false;
    if (!address) return;
    frame = document.createElement("iframe");
    frame.title = options.title;
    const vendor = current && embedRules[current.kind];
    // Vendor players identify the embedding site by its origin; other frames learn nothing.
    frame.referrerPolicy = vendor ? "strict-origin-when-cross-origin" : "no-referrer";
    if (vendor) frame.allow = vendor.allow;
    // A host can explicitly add capabilities, but the generic default grants none.
    frame.setAttribute("sandbox", options.sandbox ?? vendor?.sandbox ?? "");
    frame.src = address;
    placeholder.hidden = true;
    container.append(frame);
  }
  if (clickToLoad)
    placeholder.append(
      button(options.loadLabel ?? labels?.loadContent ?? "Load content", (node) => {
        // An unavailable configuration, page or restriction leaves only the preferences.
        if (
          !controller.isEligible(serviceID) ||
          !sameService() ||
          !frameAddress(service(), options.source)
        ) {
          options.ui.open(node);
          return;
        }
        const start = controller.state.sequence;
        if (!controller.state.config.receipt_url) {
          clicked = start;
          refresh();
          return;
        }
        node.disabled = true;
        void controller.authorizeFrame(serviceID).then((approved) => {
          node.disabled = false;
          if (
            !mounted ||
            !approved ||
            controller.state.sequence !== start ||
            !sameService() ||
            !controller.isEligible(serviceID)
          )
            return;
          clicked = start;
          refresh();
        });
      }),
    );
  placeholder.append(
    button(options.buttonLabel ?? labels?.settings ?? "Privacy preferences", (node) =>
      options.ui.open(node),
    ),
  );
  container.append(placeholder);
  const mount: FrameMount = {
    activate(context) {
      permitted = context.isAllowed() ? frameAddress(context.service, options.source) : undefined;
      refresh();
    },
    cleanup() {
      permitted = undefined;
      refresh();
    },
  };
  const unsubscribe = controller.subscribe((state) => {
    if (clicked === undefined) return;
    const category = service()?.category;
    // A later refusal of the category, a restriction or a configuration failure ends the click.
    const refusedSince =
      state.sequence !== clicked &&
      !state.pending &&
      category !== "necessary" &&
      !(category && state.choices[category]);
    if (!refusedSince && sameService() && controller.isEligible(serviceID)) return;
    clicked = undefined;
    refresh();
  });
  const groups = frameGroups.get(controller) ?? new Map<string, FrameGroup>();
  frameGroups.set(controller, groups);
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
      unsubscribe();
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
    mounted = false;
    unsubscribe();
    clicked = undefined;
    mount.cleanup();
    current.mounts.delete(mount);
    if (current.mounts.size === 0) {
      current.unregister();
      groups.delete(serviceID);
    }
    placeholder.remove();
  };
}

/**
 * Connects the inert forms a host may render without writing script:
 * `<div data-consent-embed="id" data-consent-src="https://…" data-consent-title="…"></div>` and
 * `<script type="text/plain" data-consent-service="id" data-consent-src="https://…"></script>`.
 * An element which names an unknown service or an unacceptable address stays inert.
 */
export function mountDeclaredResources(
  controller: ConsentController,
  ui: ConsentUI,
  root: ParentNode = document,
): () => void {
  const { services } = controller.state.config.policy;
  const declared = (id: string | undefined) => services.find((service) => service.id === id);
  const disposers: (() => void)[] = [];
  const attempt = (connect: () => () => void) => {
    try {
      disposers.push(connect());
    } catch {
      /* The element stays inert. */
    }
  };
  for (const element of root.querySelectorAll<HTMLElement>("[data-consent-embed]")) {
    const { consentEmbed: id, consentSrc: source, consentTitle: title } = element.dataset;
    const service = declared(id);
    if (!service || !source || (service.kind !== "iframe" && !embedRules[service.kind])) continue;
    attempt(() =>
      mountIframePlaceholder(controller, service.id, element, {
        source,
        title: title || service.name,
        ui,
      }),
    );
  }
  const scripts = new Map<string, { source: string; nonce: string }[]>();
  for (const element of root.querySelectorAll<HTMLScriptElement>(
    'script[type="text/plain"][data-consent-service]',
  )) {
    const { consentService: id, consentSrc: source } = element.dataset;
    if (!id || !source || declared(id)?.kind !== "script") continue;
    scripts.set(id, [...(scripts.get(id) ?? []), { source, nonce: element.nonce ?? "" }]);
  }
  for (const [id, entries] of scripts) {
    attempt(() => {
      const adapters = entries.map(({ source, nonce }) =>
        deferredScript(source, nonce ? { nonce } : {}),
      );
      return controller.register(id, {
        reloadOnRevoke: true,
        activate(context) {
          const cleanups = adapters.map((adapter) => adapter.activate(context));
          return () => {
            for (const cleanup of cleanups) if (typeof cleanup === "function") cleanup();
          };
        },
      });
    });
  }
  return () => disposers.forEach((dispose) => dispose());
}
