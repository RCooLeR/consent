// Declarative service editing; this component never loads a provider resource.
import { FormTable, FormTableRow } from "@rcooler/react-admin";
import type { Category, Service, ServiceKind, StorageDeclaration } from "@rcooler/consent";
import { vendorRules } from "@rcooler/consent";

interface Props {
  service: Service;
  language: string;
  onChange: (service: Service) => void;
  onRemove: () => void;
  disabled: boolean;
  t: (text: string) => string;
}

const categoryNames: Record<Category, string> = {
  necessary: "Necessary",
  preferences: "Preferences",
  analytics: "Analytics",
  marketing: "Marketing",
};
const kindNames: Record<ServiceKind, string> = {
  iframe: "Embedded content",
  script: "Script",
  custom: "Application integration",
  ga4: "Google Analytics 4",
  gtm: "Google Tag Manager",
  google_ads: "Google Ads",
  clarity: "Microsoft Clarity",
  uet: "Microsoft Advertising UET",
  meta_pixel: "Meta Pixel",
  tiktok_pixel: "TikTok Pixel",
  linkedin_insight: "LinkedIn Insight Tag",
  pinterest_tag: "Pinterest Tag",
  x_pixel: "X Pixel",
  reddit_pixel: "Reddit Pixel",
  snapchat_pixel: "Snapchat Pixel",
  plausible: "Plausible Analytics",
  matomo: "Matomo Analytics",
  umami: "Umami Analytics",
  posthog: "PostHog",
  hotjar: "Hotjar",
  cloudflare_analytics: "Cloudflare Web Analytics",
  youtube: "YouTube video",
  google_maps: "Google Maps",
};
const categoriesFor = (kind: ServiceKind): readonly Category[] =>
  kind === "ga4"
    ? ["analytics"]
    : (vendorRules[kind]?.categories ?? (Object.keys(categoryNames) as Category[]));

/** Identifiers belong to one kind, and some kinds permit only some categories. */
function withKind(service: Service, kind: ServiceKind): Service {
  const { measurement_id: _measurement, tag_id: _tag, ...rest } = service;
  const categories = categoriesFor(kind);
  return {
    ...rest,
    kind,
    category: categories.includes(rest.category) ? rest.category : categories[0]!,
  };
}

export function ServiceEditor({ service, language, onChange, onRemove, disabled, t }: Props) {
  const field = (
    key:
      | "id"
      | "name"
      | "description"
      | "provider"
      | "policy_url"
      | "destination"
      | "measurement_id"
      | "tag_id",
    label: string,
    maxLength: number,
  ) => (
    <FormTableRow label={t(label)}>
      {(control) => (
        <input
          {...control}
          className="form-control"
          value={service[key] ?? ""}
          maxLength={maxLength}
          onChange={(event) => onChange({ ...service, [key]: event.target.value })}
          disabled={disabled}
          required={
            key !== "destination" || Boolean(vendorRules[service.kind]?.requiresDestination)
          }
        />
      )}
    </FormTableRow>
  );
  const updateStorage = (index: number, value: StorageDeclaration) =>
    onChange({
      ...service,
      storage: service.storage.map((entry, position) => (position === index ? value : entry)),
    });
  return (
    <fieldset disabled={disabled} className="rc-card">
      <legend>{service.name || t("Service name")}</legend>
      <FormTable>
        {field("id", "Service ID", 63)}
        {field("name", "Service name", 120)}
        {field("description", "Purpose", 4000)}
        {field("provider", "Provider", 200)}
        <FormTableRow label={t("Category")}>
          {(control) => (
            <select
              {...control}
              className="form-select"
              value={service.category}
              onChange={(event) =>
                onChange({ ...service, category: event.target.value as Service["category"] })
              }
            >
              {categoriesFor(service.kind).map((category) => (
                <option key={category} value={category}>
                  {t(categoryNames[category])}
                </option>
              ))}
            </select>
          )}
        </FormTableRow>
        <FormTableRow label={t("Integration")}>
          {(control) => (
            <select
              {...control}
              className="form-select"
              value={service.kind}
              onChange={(event) => onChange(withKind(service, event.target.value as ServiceKind))}
            >
              {(Object.keys(kindNames) as ServiceKind[]).map((kind) => (
                <option key={kind} value={kind}>
                  {t(kindNames[kind])}
                </option>
              ))}
            </select>
          )}
        </FormTableRow>
        {service.kind === "ga4" && field("measurement_id", "Measurement ID", 34)}
        {vendorRules[service.kind]?.tag && field("tag_id", "Tag ID", 64)}
        {field("destination", "Destination URL", 2048)}
        <FormTableRow label={t("Localized service description") + " (" + language + ")"}>
          {(control) => (
            <textarea
              {...control}
              lang={language}
              className="form-control"
              maxLength={4000}
              value={service.descriptions?.[language] ?? ""}
              onChange={(event) => {
                const descriptions = { ...service.descriptions };
                if (event.target.value) descriptions[language] = event.target.value;
                else delete descriptions[language];
                onChange({ ...service, descriptions });
              }}
            />
          )}
        </FormTableRow>
        {field("policy_url", "Provider policy URL", 2048)}
      </FormTable>
      <fieldset>
        <legend>{t("Data uses")}</legend>
        <p>
          {t(
            "Services stay off until reviewed. Sensitive uses and uses requiring separate authorization stay off after category consent.",
          )}
        </p>
        <label>
          <input
            type="checkbox"
            checked={service.processing !== undefined}
            onChange={(event) => {
              if (event.target.checked)
                onChange({
                  ...service,
                  processing: {
                    sale: true,
                    sharing: true,
                    targeted_advertising: true,
                    sensitive_data: true,
                  },
                });
              else {
                const { processing: _processing, ...rest } = service;
                onChange(rest);
              }
            }}
          />{" "}
          {t("Data uses reviewed")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={service.requires_authorization ?? false}
            onChange={(event) =>
              onChange({ ...service, requires_authorization: event.target.checked })
            }
          />{" "}
          {t("Requires separate authorization")}
        </label>
        {service.processing &&
          (
            [
              ["sale", "Sale of personal information"],
              ["sharing", "Sharing"],
              ["targeted_advertising", "Targeted advertising"],
              ["sensitive_data", "Sensitive data"],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={service.processing?.[key] ?? false}
                onChange={(event) => {
                  if (service.processing)
                    onChange({
                      ...service,
                      processing: { ...service.processing, [key]: event.target.checked },
                    });
                }}
              />{" "}
              {t(label)}
            </label>
          ))}
      </fieldset>
      <fieldset>
        <legend>{t("Browser storage")}</legend>
        {service.storage.map((entry, index) => (
          <div key={index}>
            <FormTable>
              <FormTableRow label={t("Storage name")}>
                {(control) => (
                  <input
                    {...control}
                    className="form-control"
                    value={entry.name}
                    maxLength={128}
                    required
                    onChange={(event) =>
                      updateStorage(index, { ...entry, name: event.target.value })
                    }
                  />
                )}
              </FormTableRow>
              <FormTableRow label={t("Storage type")}>
                {(control) => (
                  <select
                    {...control}
                    className="form-select"
                    value={entry.type}
                    onChange={(event) =>
                      updateStorage(
                        index,
                        event.target.value === "localStorage"
                          ? { name: entry.name, type: "localStorage" }
                          : { name: entry.name, type: "cookie", path: "/" },
                      )
                    }
                  >
                    <option value="cookie">Cookie</option>
                    <option value="localStorage">localStorage</option>
                  </select>
                )}
              </FormTableRow>
              {entry.type === "cookie" && (
                <>
                  <FormTableRow label={t("Cookie domain")}>
                    {(control) => (
                      <input
                        {...control}
                        className="form-control"
                        value={entry.domain ?? ""}
                        maxLength={253}
                        onChange={(event) =>
                          updateStorage(index, { ...entry, domain: event.target.value })
                        }
                      />
                    )}
                  </FormTableRow>
                  <FormTableRow label={t("Cookie path")}>
                    {(control) => (
                      <input
                        {...control}
                        className="form-control"
                        value={entry.path ?? "/"}
                        maxLength={512}
                        onChange={(event) =>
                          updateStorage(index, { ...entry, path: event.target.value })
                        }
                      />
                    )}
                  </FormTableRow>
                </>
              )}
            </FormTable>
            <button
              type="button"
              className="rc-button"
              onClick={() =>
                onChange({
                  ...service,
                  storage: service.storage.filter((_, position) => position !== index),
                })
              }
            >
              {t("Remove storage item")}
            </button>
          </div>
        ))}
        <button
          type="button"
          className="rc-button"
          disabled={service.storage.length >= 32}
          onClick={() =>
            onChange({
              ...service,
              storage: [...service.storage, { name: "", type: "cookie", path: "/" }],
            })
          }
        >
          {t("Add storage item")}
        </button>
      </fieldset>
      <button type="button" className="rc-button" onClick={onRemove}>
        {t("Remove service")}
      </button>
    </fieldset>
  );
}
