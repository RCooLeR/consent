import type { Category, Choices, Policy, PublicConfig, ServiceKind } from "./types.js";
import {
  legacyRulesVersion,
  localized,
  regionalProfiles,
  regionalRulesVersion,
  validRestrictions,
} from "./regional.js";

const slug = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const identifier = /^[A-Za-z0-9_-]{1,128}$/;
const locale = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const categories = ["necessary", "preferences", "analytics", "marketing"];
const optionalCategories: Category[] = ["preferences", "analytics", "marketing"];
export interface VendorRule {
  /** Shape of tag_id; absent for embeds, which take no identifier. */
  tag?: RegExp;
  categories: readonly Category[];
  /** Whether an HTTPS destination URL is required (e.g. self-hosted Matomo). */
  requiresDestination?: boolean;
}
/** The built-in vendor kinds. Keep in step with vendorRules in vendors.go. */
export const vendorRules: Partial<Record<ServiceKind, VendorRule>> = {
  gtm: { tag: /^GTM-[A-Z0-9]{4,16}$/, categories: optionalCategories },
  google_ads: { tag: /^AW-[0-9]{5,20}$/, categories: ["marketing"] },
  clarity: { tag: /^[a-z0-9]{4,32}$/, categories: ["analytics"] },
  uet: { tag: /^[0-9]{4,20}$/, categories: ["marketing"] },
  meta_pixel: { tag: /^[0-9]{5,20}$/, categories: ["marketing"] },
  tiktok_pixel: { tag: /^[A-Z0-9]{10,40}$/, categories: ["marketing"] },
  linkedin_insight: { tag: /^[0-9]{3,12}$/, categories: ["marketing"] },
  pinterest_tag: { tag: /^[0-9]{8,20}$/, categories: ["marketing"] },
  x_pixel: { tag: /^[a-z0-9]{4,16}$/, categories: ["marketing"] },
  reddit_pixel: { tag: /^[at]2_[a-z0-9]{4,24}$/, categories: ["marketing"] },
  snapchat_pixel: {
    tag: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    categories: ["marketing"],
  },
  plausible: {
    tag: /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/,
    categories: ["analytics"],
  },
  matomo: { tag: /^[0-9]{1,10}$/, categories: ["analytics"], requiresDestination: true },
  umami: {
    tag: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    categories: ["analytics"],
  },
  posthog: { tag: /^phc_[A-Za-z0-9_-]{10,80}$/, categories: ["analytics"] },
  hotjar: { tag: /^[0-9]{4,12}$/, categories: ["analytics"] },
  cloudflare_analytics: { tag: /^[0-9a-f]{32}$/, categories: ["analytics"] },
  youtube: { categories: optionalCategories },
  google_maps: { categories: optionalCategories },
};
const kinds = ["ga4", "iframe", "script", "custom", ...Object.keys(vendorRules)];
const googleConsentTypes = [
  "ad_storage",
  "ad_user_data",
  "ad_personalization",
  "analytics_storage",
  "functionality_storage",
  "personalization_storage",
];
const regionCode = /^[A-Z]{2}(?:-[A-Z0-9]{1,3})?$/;
const bytes = (value: string) => new TextEncoder().encode(value).length;
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));
const control = (value: string, allowWhitespace = false, rejectDEL = false) =>
  [...value].some((character) => {
    const code = character.charCodeAt(0);
    return (
      (code < 32 && !(allowWhitespace && (code === 9 || code === 10))) ||
      (rejectDEL && code === 127)
    );
  });
const text = (value: unknown, max: number): value is string =>
  typeof value === "string" &&
  // NEL is whitespace to Go but not to \s; both validators treat it as blank.
  /[^\s\u0085]/.test(value) &&
  [...value].length <= max &&
  !control(value, true);
const integer = (value: unknown, max: number) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= max;
// The same host grammar as ValidURL in policy.go, so that both sides accept the same addresses.
const authorityPattern = /^(\[[0-9A-Fa-f:.]+\]|[^[\]:]+)(?::([0-9]*))?$/;
const hostPattern = /^(?:[A-Za-z0-9._~!$&'()*+,;=-]|(?!\p{ASCII})[^\p{Z}\p{C}])+$/u;
const numericLabelPattern = /^(?:[0-9]+|0[xX][0-9A-Fa-f]*)$/;
const octet = "(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])";
const ipv4Pattern = new RegExp(`^(?:${octet}\\.){3}${octet}$`);
function validAuthority(authority: string): boolean {
  const match = authorityPattern.exec(authority);
  if (!match) return false;
  const [, host = "", port = ""] = match;
  if (Number(port) > 65535) return false;
  // The URL parser checks the address inside brackets.
  if (host.startsWith("[")) return true;
  if (!hostPattern.test(host)) return false;
  const last = host.replace(/\.$/, "").split(".").pop() ?? "";
  return !numericLabelPattern.test(last) || ipv4Pattern.test(host);
}
export function safeURL(value: unknown, allowPath = false): value is string {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    bytes(value) > 2048 ||
    /[\r\n\t\\]/.test(value) ||
    control(value, false, true) ||
    /%(?![0-9A-Fa-f]{2})/.test(value)
  )
    return false;
  if (allowPath && value.startsWith("/") && !value.startsWith("//") && !value.includes("#"))
    return true;
  try {
    if (!value.startsWith("https://") || !validAuthority(value.slice(8).split(/[/?#]/)[0] ?? ""))
      return false;
    const url = new URL(value);
    return (
      url.protocol === "https:" && !!url.hostname && !url.username && !url.password && !url.hash
    );
  } catch {
    return false;
  }
}
export function validChoices(value: unknown): value is Choices {
  return (
    object(value) &&
    Object.keys(value).length === 3 &&
    ["preferences", "analytics", "marketing"].every((key) => typeof value[key] === "boolean")
  );
}
export function resolveNoticeLocale(policy: Policy, requested: string): string {
  return localized(policy.notices, requested)?.locale ?? "en";
}
function validNotice(notice: unknown): boolean {
  return (
    object(notice) &&
    keys(notice, ["title", "description", "privacy_url"]) &&
    text(notice.title, 120) &&
    text(notice.description, 4000) &&
    safeURL(notice.privacy_url, true)
  );
}
function profileList(value: unknown, maximum: number): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= maximum &&
    new Set(value).size === value.length &&
    value.every((profile) => typeof profile === "string" && regionalProfiles.includes(profile))
  );
}
export function validRegionalPolicy(value: unknown): boolean {
  if (
    !object(value) ||
    !keys(value, [
      "rules_version",
      "applicable_profiles",
      "notices",
      "rights",
      "profile_rights",
      "blocked_services",
    ]) ||
    (value.rules_version !== regionalRulesVersion && value.rules_version !== legacyRulesVersion) ||
    !profileList(value.applicable_profiles, regionalProfiles.length)
  )
    return false;
  if (value.notices !== undefined) {
    if (!object(value.notices) || Object.keys(value.notices).length > regionalProfiles.length)
      return false;
    for (const [profile, notices] of Object.entries(value.notices)) {
      if (
        !regionalProfiles.includes(profile) ||
        !object(notices) ||
        Object.keys(notices).length < 1 ||
        Object.keys(notices).length > 256 ||
        !Object.entries(notices).every(([tag, notice]) => locale.test(tag) && validNotice(notice))
      )
        return false;
    }
  }
  if (value.rights !== undefined && !validRights(value.rights)) return false;
  if (value.profile_rights !== undefined && !validProfilesMap(value.profile_rights, validRights))
    return false;
  if (
    value.blocked_services !== undefined &&
    !validProfilesMap(value.blocked_services, (list) => distinct(list, 64, (id) => slug.test(id)))
  )
    return false;
  return true;
}
function validProfilesMap(value: unknown, valid: (v: unknown) => boolean) {
  return (
    object(value) &&
    Object.entries(value).every(([id, item]) => regionalProfiles.includes(id) && valid(item))
  );
}
function validRights(rights: unknown) {
  if (!object(rights) || Object.keys(rights).length > 256) return false;
  for (const [tag, links] of Object.entries(rights)) {
    if (
      !locale.test(tag) ||
      !object(links) ||
      !keys(links, ["request_url", "appeal_url"]) ||
      Object.keys(links).length < 1 ||
      !Object.values(links).some((url) => typeof url === "string" && url !== "") ||
      !Object.values(links).every((url) => url === "" || safeURL(url, true))
    )
      return false;
  }
  return true;
}
export function validRegionSelection(value: unknown): boolean {
  return (
    object(value) &&
    keys(value, [
      "country",
      "subdivision",
      "source",
      "profile_id",
      "applicable_profiles",
      "rules_version",
      "selection_id",
      "resolution_version",
    ]) &&
    ["unknown", "host", "trusted_proxy"].includes(String(value.source)) &&
    typeof value.profile_id === "string" &&
    regionalProfiles.includes(value.profile_id) &&
    profileList(value.applicable_profiles, regionalProfiles.length) &&
    (value.rules_version === regionalRulesVersion || value.rules_version === legacyRulesVersion) &&
    value.applicable_profiles.includes("global-strict") &&
    value.applicable_profiles.includes(value.profile_id) &&
    typeof value.selection_id === "string" &&
    /^[a-f0-9]{64}$/.test(value.selection_id) &&
    (value.country === undefined ||
      value.country === "" ||
      (typeof value.country === "string" && /^[A-Z]{2}$/.test(value.country))) &&
    (value.subdivision === undefined ||
      value.subdivision === "" ||
      (typeof value.country === "string" &&
        typeof value.subdivision === "string" &&
        new RegExp(`^${value.country}-[A-Z0-9]{1,3}$`).test(value.subdivision))) &&
    (value.source !== "unknown" ||
      ((value.country === undefined || value.country === "") &&
        (value.subdivision === undefined || value.subdivision === ""))) &&
    (value.source === "unknown" ||
      (typeof value.country === "string" && /^[A-Z]{2}$/.test(value.country))) &&
    (value.resolution_version === undefined ||
      value.resolution_version === "" ||
      (typeof value.resolution_version === "string" && identifier.test(value.resolution_version)))
  );
}
/** Returns a normalized policy. Omitted durations use the shared Go defaults. */
export function parsePolicy(value: unknown): Policy | null {
  if (!object(value)) return null;
  const candidate = { expires_after_days: 180, retention_days: 365, ...value };
  return validatePolicy(candidate) ? candidate : null;
}
const distinct = (value: unknown, maximum: number, accepts: (item: string) => boolean) =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= maximum &&
  new Set(value).size === value.length &&
  value.every((item) => typeof item === "string" && accepts(item));
function validRegionDefaults(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > 20) return false;
  const regions = new Set<unknown>();
  return value.every((entry) => {
    if (
      !object(entry) ||
      !keys(entry, ["regions", "granted"]) ||
      !distinct(entry.regions, 64, (code) => regionCode.test(code)) ||
      !distinct(entry.granted, googleConsentTypes.length, (type) =>
        googleConsentTypes.includes(type),
      )
    )
      return false;
    return (entry.regions as string[]).every((code) => !regions.has(code) && regions.add(code));
  });
}
function validVendorSettings(value: unknown): boolean {
  if (value === undefined) return true;
  if (!object(value) || !keys(value, ["mode", "google"])) return false;
  if (value.mode !== "basic" && value.mode !== "advanced") return false;
  const google = value.google;
  if (google === undefined) return true;
  if (
    !object(google) ||
    !keys(google, [
      "ga4_delivery",
      "wait_for_update_ms",
      "ads_data_redaction",
      "url_passthrough",
      "region_defaults",
    ]) ||
    ![undefined, "", "direct", "gtm"].includes(google.ga4_delivery as string | undefined) ||
    (google.wait_for_update_ms !== undefined &&
      google.wait_for_update_ms !== 0 &&
      !integer(google.wait_for_update_ms, 10000)) ||
    ![google.ads_data_redaction, google.url_passthrough].every(
      (flag) => flag === undefined || typeof flag === "boolean",
    ) ||
    (google.region_defaults !== undefined && !validRegionDefaults(google.region_defaults))
  )
    return false;
  // Only a tag which loads before the choice can act on a regional default.
  return value.mode === "advanced" || !(google.region_defaults as unknown[] | undefined)?.length;
}
/** A container beside a direct GA4 service must say which of them loads GA4. */
function consistentGA4Delivery(policy: Record<string, unknown>): boolean {
  const services = policy.services as { kind: string; category: string }[];
  const container = services.find((service) => service.kind === "gtm");
  const measurement = services.some((service) => service.kind === "ga4");
  const vendors = policy.vendors as { google?: { ga4_delivery?: string } } | undefined;
  const delivery = vendors?.google?.ga4_delivery ?? "";
  if (delivery === "gtm") return measurement && container?.category === "analytics";
  return !(measurement && container) || delivery === "direct";
}
export function validatePolicy(value: unknown): value is Policy {
  if (
    !object(value) ||
    !keys(value, [
      "schema_version",
      "site",
      "epoch",
      "version",
      "expires_after_days",
      "remember_until_change",
      "retention_days",
      "notices",
      "services",
      "regional",
      "vendors",
    ]) ||
    value.schema_version !== 1 ||
    typeof value.site !== "string" ||
    !slug.test(value.site) ||
    typeof value.epoch !== "string" ||
    !identifier.test(value.epoch) ||
    !integer(value.version, Number.MAX_SAFE_INTEGER) ||
    !integer(value.expires_after_days, 3650) ||
    !integer(value.retention_days, 3650) ||
    (value.remember_until_change !== undefined &&
      typeof value.remember_until_change !== "boolean") ||
    (!value.remember_until_change &&
      Number(value.retention_days) < Number(value.expires_after_days)) ||
    !object(value.notices) ||
    Object.keys(value.notices).length < 1 ||
    Object.keys(value.notices).length > 256 ||
    !Array.isArray(value.services) ||
    value.services.length > 64 ||
    (value.regional !== undefined && !validRegionalPolicy(value.regional)) ||
    !validVendorSettings(value.vendors)
  )
    return false;
  for (const [lang, notice] of Object.entries(value.notices)) {
    if (
      !locale.test(lang) ||
      !object(notice) ||
      !keys(notice, ["title", "description", "privacy_url"]) ||
      !text(notice.title, 120) ||
      !text(notice.description, 4000) ||
      !safeURL(notice.privacy_url, true)
    )
      return false;
  }
  const ids = new Set<string>();
  const tagged = new Set<string>();
  let ga4Count = 0;
  for (const service of value.services) {
    if (
      !object(service) ||
      !keys(service, [
        "id",
        "name",
        "description",
        "provider",
        "category",
        "kind",
        "destination",
        "measurement_id",
        "tag_id",
        "policy_url",
        "storage",
        "processing",
        "descriptions",
        "requires_authorization",
      ]) ||
      typeof service.id !== "string" ||
      !slug.test(service.id) ||
      ids.has(service.id) ||
      !text(service.name, 120) ||
      !text(service.description, 4000) ||
      !text(service.provider, 200) ||
      typeof service.category !== "string" ||
      !categories.includes(service.category) ||
      typeof service.kind !== "string" ||
      !kinds.includes(service.kind) ||
      !safeURL(service.policy_url, true) ||
      (service.destination !== undefined &&
        service.destination !== "" &&
        !safeURL(service.destination)) ||
      !Array.isArray(service.storage) ||
      service.storage.length > 32 ||
      (service.requires_authorization !== undefined &&
        typeof service.requires_authorization !== "boolean") ||
      (service.descriptions !== undefined &&
        (!object(service.descriptions) ||
          Object.keys(service.descriptions).length > 256 ||
          !Object.entries(service.descriptions).every(
            ([lang, copy]) => locale.test(lang) && text(copy, 4000),
          ))) ||
      (service.processing !== undefined &&
        (!validRestrictions(service.processing) ||
          (service.category === "necessary" && Object.values(service.processing).some(Boolean))))
    )
      return false;
    if (service.kind === "ga4" && ++ga4Count > 1) return false;
    if (
      service.kind === "ga4" &&
      (service.category !== "analytics" ||
        typeof service.measurement_id !== "string" ||
        !/^G-[A-Z0-9]{1,32}$/.test(service.measurement_id))
    )
      return false;
    if (
      service.kind !== "ga4" &&
      service.measurement_id !== undefined &&
      service.measurement_id !== ""
    )
      return false;
    const rule = vendorRules[service.kind as ServiceKind];
    if (rule && !rule.categories.includes(service.category as Category)) return false;
    if (rule?.requiresDestination && (!service.destination || service.destination === ""))
      return false;
    if (rule?.tag) {
      // One tag per vendor: each of them owns a single page global.
      if (typeof service.tag_id !== "string" || !rule.tag.test(service.tag_id)) return false;
      if (tagged.has(service.kind)) return false;
      tagged.add(service.kind);
    } else if (service.tag_id !== undefined && service.tag_id !== "") return false;
    const scopes = new Set<string>();
    for (const entry of service.storage) {
      if (
        !object(entry) ||
        !keys(entry, ["name", "type", "domain", "path"]) ||
        !text(entry.name, 128) ||
        typeof entry.type !== "string" ||
        !["cookie", "localStorage"].includes(entry.type) ||
        (entry.domain !== undefined &&
          (typeof entry.domain !== "string" ||
            bytes(entry.domain) > 253 ||
            /[ /\\:@?#\r\n\t]/.test(entry.domain))) ||
        (entry.path !== undefined &&
          (typeof entry.path !== "string" ||
            bytes(entry.path) > 512 ||
            (entry.path !== "" &&
              (!entry.path.startsWith("/") ||
                control(entry.path, false, true) ||
                entry.path.includes(";")))))
      )
        return false;
      if (entry.type === "localStorage" && (entry.domain || entry.path)) return false;
      if (
        entry.type === "cookie" &&
        (!/^[!#$%&'*+.^_`|~A-Za-z0-9-]+$/.test(entry.name) ||
          (typeof entry.domain === "string" &&
            entry.domain !== "" &&
            (!/^\.?[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(entry.domain) ||
              entry.domain.includes(".."))) ||
          (typeof entry.path === "string" &&
            (control(entry.path, false, true) || entry.path.includes(";"))))
      )
        return false;
      const scope = [entry.type, entry.name, entry.domain ?? "", entry.path ?? ""].join("\u0000");
      if (scopes.has(scope)) return false;
      scopes.add(scope);
    }
    ids.add(service.id);
  }
  return (
    Object.values((value as unknown as Policy).regional?.blocked_services ?? {}).every((list) =>
      list.every((id) => ids.has(id)),
    ) &&
    consistentGA4Delivery(value) &&
    bytes(
      JSON.stringify(value).replace(
        /[<>&\u2028\u2029]/g,
        (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
      ),
    ) <= 262144
  );
}
export function validateConfig(value: unknown): value is PublicConfig {
  return (
    object(value) &&
    keys(value, [
      "enabled",
      "policy",
      "allowed_services",
      "receipt_url",
      "receipt_version",
      "recheck_after_seconds",
      "region",
      "privacy_signals",
    ]) &&
    typeof value.enabled === "boolean" &&
    validatePolicy(value.policy) &&
    Array.isArray(value.allowed_services) &&
    value.allowed_services.length <= 64 &&
    new Set(value.allowed_services).size === value.allowed_services.length &&
    value.allowed_services.every(
      (id) =>
        typeof id === "string" &&
        (value.policy as Policy).services.some((service) => service.id === id),
    ) &&
    (value.receipt_version === undefined || value.receipt_version === 2) &&
    (value.receipt_url === undefined ||
      (typeof value.receipt_url === "string" &&
        value.receipt_url.startsWith("/") &&
        safeURL(value.receipt_url, true))) &&
    integer(value.recheck_after_seconds, 3600) &&
    (value.region === undefined || validRegionSelection(value.region)) &&
    (value.privacy_signals === undefined ||
      (object(value.privacy_signals) &&
        Object.keys(value.privacy_signals).length === 1 &&
        typeof value.privacy_signals.gpc === "boolean"))
  );
}
