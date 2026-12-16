import type { Labels } from "./ui.js";
import { initializeConsent } from "./initialize.js";
import type { ConsentInstallation } from "./initialize.js";

declare global {
  interface Window {
    rcoolerConsentTranslations?: Partial<Labels>;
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
      ...(script?.dataset.consentRevision
        ? { controlsRevision: script.dataset.consentRevision }
        : {}),
      ...(window.rcoolerConsentTranslations
        ? { translations: window.rcoolerConsentTranslations }
        : {}),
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
    for (const link of document.querySelectorAll<HTMLAnchorElement>(
      "a[href][data-consent-opt-out],a[href][data-consent-open]",
    ))
      link.hidden = false;
  });
}
