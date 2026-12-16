// Controlled administration fields; the host owns saving, authentication and conflicts.
import { useState } from "react";
import { FormTable, FormTableRow, Notice } from "@rcooler/react-admin";
import type { Service } from "@rcooler/consent";
import { ServiceEditor } from "./ServiceEditor.js";
import { RegionalSettingsEditor } from "./RegionalSettingsEditor.js";
import { VendorSettingsEditor } from "./VendorSettingsEditor.js";
import { settingsTranslator } from "./messages.js";
import type { ConsentSettingsValue } from "./settings.js";
import { validSettings } from "./settings.js";

export interface ConsentSettingsEditorProps {
  value: ConsentSettingsValue;
  onChange: (value: ConsentSettingsValue) => void;
  disabled?: boolean;
  locale?: string;
  translate?: (text: string) => string;
  managedServices?: readonly Service[];
}

/** Edits declarations only; it never executes the configured services. */
export function ConsentSettingsEditor({
  value,
  onChange,
  disabled = false,
  locale = "en",
  translate,
  managedServices = [],
}: ConsentSettingsEditorProps) {
  const t = settingsTranslator(locale, translate);
  const [selected, setSelected] = useState(locale);
  const [newLocale, setNewLocale] = useState("");
  const languages = Object.keys(value.notices);
  const language = languages.includes(selected) ? selected : (languages[0] ?? "en");
  const notice = value.notices[language];
  const updateNotice = (key: "title" | "description" | "privacy_url", text: string) => {
    if (notice)
      onChange({ ...value, notices: { ...value.notices, [language]: { ...notice, [key]: text } } });
  };
  const addLanguage = () => {
    if (
      !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(newLocale) ||
      value.notices[newLocale] ||
      languages.length >= 256
    )
      return;
    onChange({
      ...value,
      notices: { ...value.notices, [newLocale]: { title: "", description: "", privacy_url: "/" } },
    });
    setSelected(newLocale);
    setNewLocale("");
  };
  return (
    <div lang={locale}>
      <p>{t("Changing purposes, services or notice text requires visitors to choose again.")}</p>
      <FormTable>
        <FormTableRow label={t("Enable consent controls")}>
          {(control) => (
            <input
              {...control}
              type="checkbox"
              checked={value.enabled}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, enabled: event.target.checked })}
            />
          )}
        </FormTableRow>
        <FormTableRow label={t("Remember choices until changed or the policy is replaced")}>
          {(control) => (
            <input
              {...control}
              type="checkbox"
              disabled={disabled}
              checked={value.remember_until_change ?? false}
              onChange={(event) =>
                onChange({ ...value, remember_until_change: event.target.checked })
              }
            />
          )}
        </FormTableRow>
        {value.remember_until_change && (
          <FormTableRow label={t("Retention")}>
            {() => (
              <span>
                {t(
                  "Keep evidence while this policy is active. Check local renewal requirements first.",
                )}
              </span>
            )}
          </FormTableRow>
        )}
        <FormTableRow label={t("Choice lifetime (days)")}>
          {(control) => (
            <input
              {...control}
              className="form-control"
              type="number"
              min={1}
              max={3650}
              required
              value={value.choice_ttl_days}
              disabled={disabled || value.remember_until_change === true}
              onChange={(event) =>
                onChange({ ...value, choice_ttl_days: Number(event.target.value) })
              }
            />
          )}
        </FormTableRow>
        <FormTableRow label={t("Receipt retention (days)")}>
          {(control) => (
            <input
              {...control}
              className="form-control"
              type="number"
              min={value.remember_until_change ? 1 : value.choice_ttl_days}
              max={3650}
              required
              value={value.receipt_retention_days}
              disabled={disabled}
              onChange={(event) =>
                onChange({ ...value, receipt_retention_days: Number(event.target.value) })
              }
            />
          )}
        </FormTableRow>
        <FormTableRow label={t("Notice language")}>
          {(control) => (
            <select
              {...control}
              className="form-select"
              value={language}
              disabled={disabled}
              onChange={(event) => setSelected(event.target.value)}
            >
              {languages.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
          )}
        </FormTableRow>
        {notice && (
          <>
            <FormTableRow label={t("Notice title")}>
              {(control) => (
                <input
                  {...control}
                  className="form-control"
                  lang={language}
                  maxLength={120}
                  required
                  value={notice.title}
                  disabled={disabled}
                  onChange={(event) => updateNotice("title", event.target.value)}
                />
              )}
            </FormTableRow>
            <FormTableRow label={t("Notice text")}>
              {(control) => (
                <textarea
                  {...control}
                  className="form-control"
                  lang={language}
                  maxLength={4000}
                  rows={4}
                  required
                  value={notice.description}
                  disabled={disabled}
                  onChange={(event) => updateNotice("description", event.target.value)}
                />
              )}
            </FormTableRow>
            <FormTableRow label={t("Privacy policy URL")}>
              {(control) => (
                <input
                  {...control}
                  className="form-control"
                  maxLength={2048}
                  required
                  value={notice.privacy_url}
                  disabled={disabled}
                  onChange={(event) => updateNotice("privacy_url", event.target.value)}
                />
              )}
            </FormTableRow>
          </>
        )}
        <FormTableRow label={t("Language tag")}>
          {(control) => (
            <span>
              <input
                {...control}
                className="form-control"
                value={newLocale}
                maxLength={64}
                disabled={disabled}
                onChange={(event) => setNewLocale(event.target.value)}
              />
              <button
                type="button"
                className="rc-button"
                disabled={
                  disabled ||
                  !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(newLocale) ||
                  Boolean(value.notices[newLocale]) ||
                  languages.length >= 256
                }
                onClick={addLanguage}
              >
                {t("Add language")}
              </button>
            </span>
          )}
        </FormTableRow>
      </FormTable>
      <button
        type="button"
        className="rc-button"
        disabled={disabled || languages.length < 2}
        onClick={() => {
          const notices = { ...value.notices };
          delete notices[language];
          onChange({ ...value, notices });
        }}
      >
        {t("Remove language")}
      </button>
      <RegionalSettingsEditor
        value={value}
        onChange={onChange}
        locale={locale}
        disabled={disabled}
        t={t}
      />
      <VendorSettingsEditor value={value} onChange={onChange} disabled={disabled} t={t} />
      <h2>{t("Services")}</h2>
      <p>
        {t(
          "Adding a declaration does not load a service. Connect it through the site's consent integration.",
        )}
      </p>
      <p>
        {t(
          "Deleting a declaration does not remove scripts already installed in your site. Remove or disable its integration too.",
        )}
      </p>
      {value.services.length === 0 && <p>{t("No optional services have been declared.")}</p>}
      {value.services.map((service, index) => (
        <ServiceEditor
          key={index}
          language={language}
          service={service}
          disabled={disabled}
          t={t}
          onChange={(next) =>
            onChange({
              ...value,
              services: value.services.map((entry, position) =>
                position === index ? next : entry,
              ),
            })
          }
          onRemove={() =>
            onChange({
              ...value,
              services: value.services.filter((_, position) => position !== index),
            })
          }
        />
      ))}
      <button
        type="button"
        className="rc-button"
        disabled={disabled || value.services.length + managedServices.length >= 64}
        onClick={() =>
          onChange({
            ...value,
            services: [
              ...value.services,
              {
                id: "",
                name: "",
                description: "",
                provider: "",
                category: "preferences",
                kind: "iframe",
                policy_url: "/",
                storage: [],
              },
            ],
          })
        }
      >
        {t("Add service")}
      </button>
      {managedServices.length > 0 && (
        <section>
          <h2>{t("Services managed by this application")}</h2>
          <ul>
            {managedServices.map((service) => (
              <li key={service.id}>
                {service.name} — {service.description}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!validSettings(value, managedServices) && (
        <Notice tone="warning">
          {t(
            "Complete every service and notice before saving. Use unique service IDs and valid HTTPS URLs or local policy paths.",
          )}
        </Notice>
      )}
    </div>
  );
}
