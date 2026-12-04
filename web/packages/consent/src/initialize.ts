import { createConsent } from "./headless.js";
import type { ConsentOptions } from "./headless.js";
import { registerGA4 } from "./integrations.js";
import { fetchJSON, sameOriginURL } from "./network.js";
import type { ConsentController, PublicConfig } from "./types.js";
import { mountConsent } from "./ui.js";
import type { ConsentUI, UIOptions } from "./ui.js";
import { validateConfig } from "./validation.js";

export interface ConsentInstallation {
  controller: ConsentController;
  ui: ConsentUI;
  destroy(): void;
}
export interface InitializeOptions extends Omit<ConsentOptions, "config">, UIOptions {
  config?: PublicConfig;
}
let installation: Promise<ConsentInstallation> | undefined;
/** One installation per document, even when multiple host template slots include the script. */
export function initializeConsent(options: InitializeOptions): Promise<ConsentInstallation> {
  if (installation) return installation;
  installation = (async () => {
    const { config: inline, ...rest } = options;
    let config: unknown = inline;
    let configURL = options.configURL;
    if (configURL) {
      const url = sameOriginURL(configURL, options.origin ?? location.origin);
      url.searchParams.set("lang", options.locale ?? (document.documentElement.lang || "en"));
      url.searchParams.set("path", location.pathname);
      configURL = url.href;
      config = await fetchJSON(url, {}, options.fetcher);
    }
    if (!validateConfig(config)) throw new Error("Invalid consent configuration");
    const controller = createConsent({ ...rest, ...(configURL ? { configURL } : {}), config });
    const ui = mountConsent(controller, options);
    const cleanups = config.policy.services
      .filter((service) => service.kind === "ga4")
      .map((service) => registerGA4(controller, service.id));
    return {
      controller,
      ui,
      destroy() {
        cleanups.forEach((cleanup) => cleanup());
        ui.destroy();
        controller.destroy();
        installation = undefined;
      },
    };
  })().catch((error: unknown) => {
    installation = undefined;
    throw error;
  });
  return installation;
}
