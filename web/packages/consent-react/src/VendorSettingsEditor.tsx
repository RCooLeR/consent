// Loading mode and Google Consent Mode options for the built-in vendor adapters.
import { useState } from "react";
import { FormTable, FormTableRow, Notice } from "@rcooler/react-admin";
import type {
  GoogleConsentType,
  GoogleRegionDefault,
  GoogleSettings,
  VendorSettings,
} from "@rcooler/consent";
import type { ConsentSettingsValue } from "./settings.js";

interface Props {
  value: ConsentSettingsValue;
  onChange: (value: ConsentSettingsValue) => void;
  disabled: boolean;
  t: (text: string) => string;
}

const consentTypes: GoogleConsentType[] = [
  "ad_storage",
  "ad_user_data",
  "ad_personalization",
  "analytics_storage",
  "functionality_storage",
  "personalization_storage",
];

/** Drops unset options, so that an untouched policy keeps its shape. */
function compact(vendors: VendorSettings): VendorSettings {
  const google = Object.fromEntries(
    Object.entries(vendors.google ?? {}).filter(
      ([, option]) => option && (!Array.isArray(option) || option.length),
    ),
  ) as GoogleSettings;
  return { mode: vendors.mode, ...(Object.keys(google).length ? { google } : {}) };
}

function RegionDefaultFields({
  entry,
  onChange,
  onRemove,
  t,
}: {
  entry: GoogleRegionDefault;
  onChange: (entry: GoogleRegionDefault) => void;
  onRemove: () => void;
  t: (text: string) => string;
}) {
  // The typed text is kept so that separators survive while the visitor is still typing.
  const [codes, setCodes] = useState(entry.regions.join(", "));
  return (
    <fieldset>
      <legend>{t("Regional default")}</legend>
      <label>
        {t("Region codes")}{" "}
        <input
          className="form-control"
          value={codes}
          onChange={(event) => {
            setCodes(event.target.value);
            const regions = event.target.value.toUpperCase().split(/[\s,]+/);
            onChange({ ...entry, regions: regions.filter(Boolean) });
          }}
        />
      </label>
      {consentTypes.map((type) => (
        <label key={type}>
          <input
            type="checkbox"
            checked={entry.granted.includes(type)}
            onChange={(event) =>
              onChange({
                ...entry,
                granted: event.target.checked
                  ? [...entry.granted, type]
                  : entry.granted.filter((item) => item !== type),
              })
            }
          />{" "}
          {type}
        </label>
      ))}
      <button type="button" className="rc-button" onClick={onRemove}>
        {t("Remove regional default")}
      </button>
    </fieldset>
  );
}

export function VendorSettingsEditor({ value, onChange, disabled, t }: Props) {
  const vendors: VendorSettings = value.vendors ?? { mode: "basic" };
  const google = vendors.google ?? {};
  const defaults = google.region_defaults ?? [];
  const update = (next: VendorSettings) => onChange({ ...value, vendors: compact(next) });
  const setGoogle = (changes: Partial<GoogleSettings>) =>
    update({ ...vendors, google: { ...google, ...changes } });
  const setDefaults = (next: GoogleRegionDefault[]) => setGoogle({ region_defaults: next });
  return (
    <fieldset disabled={disabled}>
      <legend>{t("Vendor tags")}</legend>
      <FormTable>
        <FormTableRow label={t("Loading mode")}>
          {(control) => (
            <select
              {...control}
              className="form-select"
              value={vendors.mode}
              onChange={(event) => {
                const mode = event.target.value as VendorSettings["mode"];
                const { region_defaults: _defaults, ...rest } = google;
                update({ mode, google: mode === "basic" ? rest : google });
              }}
            >
              <option value="basic">{t("Load vendor tags only after permission")}</option>
              <option value="advanced">
                {t("Load Google and Microsoft tags with denied signals before a choice")}
              </option>
            </select>
          )}
        </FormTableRow>
        <FormTableRow label={t("GA4 delivery beside Tag Manager")}>
          {(control) => (
            <select
              {...control}
              className="form-select"
              value={google.ga4_delivery ?? ""}
              onChange={(event) => {
                const delivery = event.target.value;
                const { ga4_delivery: _delivery, ...rest } = google;
                update({
                  ...vendors,
                  google:
                    delivery === "direct" || delivery === "gtm"
                      ? { ...rest, ga4_delivery: delivery }
                      : rest,
                });
              }}
            >
              <option value="">{t("Not applicable")}</option>
              <option value="direct">{t("The site loads GA4 itself")}</option>
              <option value="gtm">{t("The Tag Manager container loads GA4")}</option>
            </select>
          )}
        </FormTableRow>
        <FormTableRow label={t("Wait for consent update (milliseconds)")}>
          {(control) => (
            <input
              {...control}
              className="form-control"
              type="number"
              min={0}
              max={10000}
              value={google.wait_for_update_ms ?? 0}
              onChange={(event) => setGoogle({ wait_for_update_ms: Number(event.target.value) })}
            />
          )}
        </FormTableRow>
        <FormTableRow label={t("Redact ad click data while advertising is denied")}>
          {(control) => (
            <input
              {...control}
              type="checkbox"
              checked={google.ads_data_redaction ?? false}
              onChange={(event) => setGoogle({ ads_data_redaction: event.target.checked })}
            />
          )}
        </FormTableRow>
        <FormTableRow label={t("Pass ad click information through links")}>
          {(control) => (
            <input
              {...control}
              type="checkbox"
              checked={google.url_passthrough ?? false}
              onChange={(event) => setGoogle({ url_passthrough: event.target.checked })}
            />
          )}
        </FormTableRow>
      </FormTable>
      {vendors.mode === "advanced" && (
        <>
          <Notice tone="warning">
            {t(
              "A regional default lets Google tags assume permission there before a choice. This is your legal decision.",
            )}
          </Notice>
          {defaults.map((entry, index) => (
            <RegionDefaultFields
              key={`${index}-${defaults.length}`}
              entry={entry}
              t={t}
              onChange={(next) =>
                setDefaults(defaults.map((item, position) => (position === index ? next : item)))
              }
              onRemove={() => setDefaults(defaults.filter((_, position) => position !== index))}
            />
          ))}
          <button
            type="button"
            className="rc-button"
            disabled={defaults.length >= 20}
            onClick={() => setDefaults([...defaults, { regions: [], granted: [] }])}
          >
            {t("Add regional default")}
          </button>
        </>
      )}
    </fieldset>
  );
}
