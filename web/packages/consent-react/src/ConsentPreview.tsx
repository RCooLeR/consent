// The real visitor UI with isolated, temporary storage and no activation adapters.
import { useEffect, useId, useRef, useState } from "react";
import {
  createConsent,
  mountConsent,
  regionalProfiles,
  regionalRulesVersion,
} from "@rcooler/consent";
import type { Service } from "@rcooler/consent";
import { previewPolicy, validSettings } from "./settings.js";
import type { ConsentSettingsValue } from "./settings.js";
import { settingsTranslator } from "./messages.js";

function temporaryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

// A default array literal would rebuild the preview, and lose its choices, on every render.
const noServices: readonly Service[] = [];

export function ConsentPreview({
  value,
  locale = "en",
  managedServices = noServices,
}: {
  value: ConsentSettingsValue;
  locale?: string;
  managedServices?: readonly Service[];
}) {
  const container = useRef<HTMLDivElement>(null);
  const profileId = useId();
  const countryId = useId();
  const [profile, setProfile] = useState("global-strict");
  const [country, setCountry] = useState("");
  const [gpc, setGpc] = useState(false);
  const t = settingsTranslator(locale);
  const valid = validSettings(value, managedServices);
  useEffect(() => {
    if (!container.current || !valid) return;
    const hasCountry = /^[A-Z]{2}$/.test(country);
    const selectedProfile = hasCountry ? profile : "global-strict";
    const controller = createConsent({
      config: {
        enabled: true,
        policy: previewPolicy(value, managedServices),
        allowed_services: [],
        recheck_after_seconds: 3600,
        region: {
          ...(hasCountry ? { country } : {}),
          source: hasCountry ? "host" : "unknown",
          profile_id: selectedProfile,
          applicable_profiles: [
            ...new Set([
              "global-strict",
              selectedProfile,
              ...(value.regional?.applicable_profiles ?? []),
            ]),
          ],
          rules_version: regionalRulesVersion,
          selection_id: "0".repeat(64),
        },
        privacy_signals: { gpc },
      },
      storage: temporaryStorage(),
      // Cleanup of denied services must not expire the administrator's own cookies.
      cookies: { cookie: "" },
      privacySignal: () => gpc,
      locale,
    });
    const ui = mountConsent(controller, { container: container.current, locale });
    return () => {
      ui.destroy();
      controller.destroy();
    };
  }, [value, managedServices, locale, valid, profile, country, gpc]);
  return (
    <section aria-label={t("Preview")}>
      <h2>{t("Preview")}</h2>
      <p>{t("Preview uses temporary choices and never activates services.")}</p>
      <label htmlFor={profileId}>{t("Preview profile")}</label>
      <select id={profileId} value={profile} onChange={(event) => setProfile(event.target.value)}>
        {regionalProfiles.map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
      </select>
      <label htmlFor={countryId}>{t("Preview country code")}</label>
      <input
        id={countryId}
        value={country}
        maxLength={2}
        onChange={(event) => setCountry(event.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
      />
      <label>
        <input type="checkbox" checked={gpc} onChange={(event) => setGpc(event.target.checked)} />{" "}
        {t("Preview Global Privacy Control")}
      </label>
      {!valid && <p>{t("Preview unavailable until the settings are valid.")}</p>}
      <div ref={container} />
    </section>
  );
}
