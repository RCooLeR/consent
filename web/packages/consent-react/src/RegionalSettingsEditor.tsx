import { useState } from "react";
import { FormTable, FormTableRow } from "@rcooler/react-admin";
import { regionalProfiles, regionalRulesVersion } from "@rcooler/consent";
import type { Notice, RegionalPolicy, RightsLinks } from "@rcooler/consent";
import type { ConsentSettingsValue } from "./settings.js";

interface Props {
  value: ConsentSettingsValue;
  onChange: (value: ConsentSettingsValue) => void;
  locale: string;
  disabled: boolean;
  t: (text: string) => string;
}

export function RegionalSettingsEditor({ value, onChange, locale, disabled, t }: Props) {
  const [profile, setProfile] = useState("global-strict");
  const [selected, setSelected] = useState(locale);
  const regional: RegionalPolicy = value.regional ?? {
    rules_version: regionalRulesVersion,
    applicable_profiles: [],
  };
  const languages = [
    ...new Set([
      ...Object.keys(value.notices),
      ...Object.keys(regional.notices?.[profile] ?? {}),
      ...Object.keys(regional.profile_rights?.[profile] ?? {}),
    ]),
  ];
  const language = languages.includes(selected) ? selected : (languages[0] ?? "en");
  const notice = regional.notices?.[profile]?.[language];
  const shared = profile === "global-strict";
  const destinations = shared ? regional.rights : regional.profile_rights?.[profile];
  const rights = destinations?.[language] ?? {};
  const update = (next: RegionalPolicy) => onChange({ ...value, regional: next });
  const setNotice = (next: Notice | undefined) => {
    const notices = { ...regional.notices };
    const localized = { ...notices[profile] };
    if (next) localized[language] = next;
    else delete localized[language];
    if (Object.keys(localized).length) notices[profile] = localized;
    else delete notices[profile];
    update({ ...regional, notices });
  };
  const setRight = (key: keyof RightsLinks, text: string) => {
    const all = { ...destinations };
    const links = { ...all[language] };
    if (text) links[key] = text;
    else delete links[key];
    if (Object.keys(links).length) all[language] = links;
    else delete all[language];
    if (shared) update({ ...regional, rights: all });
    else {
      const map = { ...regional.profile_rights };
      if (Object.keys(all).length) map[profile] = all;
      else delete map[profile];
      update({ ...regional, profile_rights: map });
    }
  };
  return (
    <fieldset disabled={disabled}>
      <legend>{t("Regional settings")}</legend>
      <p>{t("Location is a hint and does not determine which laws apply.")}</p>
      <p>
        {t("Your host provides the location. If unavailable, the strict global profile applies.")}
      </p>
      <FormTable>
        <FormTableRow label={t("Region profile")}>
          {(control) => (
            <select
              {...control}
              className="form-select"
              value={profile}
              onChange={(event) => setProfile(event.target.value)}
            >
              {regionalProfiles.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          )}
        </FormTableRow>
        <FormTableRow label={t("Additional applicable profile")}>
          {(control) => (
            <input
              {...control}
              type="checkbox"
              checked={regional.applicable_profiles.includes(profile)}
              disabled={
                !regional.applicable_profiles.includes(profile) &&
                regional.applicable_profiles.length >= regionalProfiles.length
              }
              onChange={(event) =>
                update({
                  ...regional,
                  applicable_profiles: event.target.checked
                    ? [...regional.applicable_profiles, profile]
                    : regional.applicable_profiles.filter((id) => id !== profile),
                })
              }
            />
          )}
        </FormTableRow>
        <FormTableRow label={t("Regional language")}>
          {(control) => (
            <select
              {...control}
              className="form-select"
              value={language}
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
      </FormTable>
      <fieldset>
        <legend>{t("Block services in this profile")}</legend>
        {value.services
          .filter((service) => service.id)
          .map((service) => (
            <label key={service.id}>
              <input
                type="checkbox"
                checked={regional.blocked_services?.[profile]?.includes(service.id) ?? false}
                onChange={(event) => {
                  const map = { ...regional.blocked_services };
                  const ids = map[profile] ?? [];
                  const next = event.target.checked
                    ? [...ids, service.id]
                    : ids.filter((id) => id !== service.id);
                  if (next.length) map[profile] = next;
                  else delete map[profile];
                  update({ ...regional, blocked_services: map });
                }}
              />{" "}
              {service.name}
            </label>
          ))}
      </fieldset>
      <p>{t("Regional notices supplement the main notice.")}</p>
      {!notice && (
        <button
          type="button"
          className="rc-button"
          disabled={!value.notices[language]}
          onClick={() => setNotice({ ...value.notices[language]! })}
        >
          {t("Add regional notice")}
        </button>
      )}
      {notice && (
        <>
          <FormTable>
            <FormTableRow label={t("Regional notice title")}>
              {(control) => (
                <input
                  {...control}
                  className="form-control"
                  required
                  maxLength={120}
                  value={notice.title}
                  onChange={(event) => setNotice({ ...notice, title: event.target.value })}
                />
              )}
            </FormTableRow>
            <FormTableRow label={t("Regional notice text")}>
              {(control) => (
                <textarea
                  {...control}
                  className="form-control"
                  required
                  maxLength={4000}
                  value={notice.description}
                  onChange={(event) => setNotice({ ...notice, description: event.target.value })}
                />
              )}
            </FormTableRow>
            <FormTableRow label={t("Regional privacy policy URL")}>
              {(control) => (
                <input
                  {...control}
                  className="form-control"
                  required
                  maxLength={2048}
                  value={notice.privacy_url}
                  onChange={(event) => setNotice({ ...notice, privacy_url: event.target.value })}
                />
              )}
            </FormTableRow>
          </FormTable>
          <button type="button" className="rc-button" onClick={() => setNotice(undefined)}>
            {t("Remove regional notice")}
          </button>
        </>
      )}
      <p>
        {t(
          "These rights links apply to the selected profile and language. Global links provide the fallback.",
        )}
      </p>
      <FormTable>
        <FormTableRow label={t("Privacy rights request URL")}>
          {(control) => (
            <input
              {...control}
              className="form-control"
              maxLength={2048}
              value={rights.request_url ?? ""}
              onChange={(event) => setRight("request_url", event.target.value)}
            />
          )}
        </FormTableRow>
        <FormTableRow label={t("Privacy rights appeal URL")}>
          {(control) => (
            <input
              {...control}
              className="form-control"
              maxLength={2048}
              value={rights.appeal_url ?? ""}
              onChange={(event) => setRight("appeal_url", event.target.value)}
            />
          )}
        </FormTableRow>
      </FormTable>
    </fieldset>
  );
}
