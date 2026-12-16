import { createController } from "./headless.js";
import type { ConsentOptions } from "./headless.js";
import { mountDeclaredResources } from "./integrations.js";
import { fetchJSON, sameOriginURL } from "./network.js";
import type { ConsentController, PublicConfig } from "./types.js";
import { mountConsent } from "./ui.js";
import { registerVendors } from "./vendors.js";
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
    const controller = createController(
      {
        ...rest,
        ...(configURL ? { configURL } : {}),
        config,
        ...(options.translations
          ? {
              controlsLocale: options.locale ?? (document.documentElement.lang || "en"),
              controlsRevision: options.controlsRevision ?? "custom",
            }
          : {}),
      },
      Boolean(configURL),
    );
    const ui = mountConsent(controller, options);
    const cleanups = [registerVendors(controller), mountDeclaredResources(controller, ui)];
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
