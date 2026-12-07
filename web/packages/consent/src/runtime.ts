import { initializeConsent } from "./initialize.js";
import type { ConsentInstallation } from "./initialize.js";

declare global {
  interface Window {
    rcoolerConsent?: Promise<ConsentInstallation>;
  }
}
const script = document.currentScript as HTMLScriptElement | null;
const source = script?.dataset.consentConfig;
if (source && !window.rcoolerConsent) {
  const shortcuts = script?.dataset.consentShortcuts;
  const start = () =>
    initializeConsent({
      configURL: source,
      locale: script?.dataset.consentLocale ?? (document.documentElement.lang || "en"),
      ...(shortcuts === "always" || shortcuts === "never" ? { shortcuts } : {}),
    });
  window.rcoolerConsent =
    document.readyState === "loading"
      ? new Promise<ConsentInstallation>((resolve, reject) =>
          document.addEventListener(
            "DOMContentLoaded",
            () => {
              void start().then(resolve, reject);
            },
            { once: true },
          ),
        )
      : start();
  // A failed configuration leaves optional resources absent and public content usable.
  void window.rcoolerConsent.catch(() => {
    delete window.rcoolerConsent;
  });
}
