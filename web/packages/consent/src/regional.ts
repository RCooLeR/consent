import type { Notice, PrivacyRestrictions, PublicConfig, RightsLinks, Service } from "./types.js";

export const regionalRulesVersion = "2026-12-03";
const states =
  "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(
    " ",
  );
/** Location identifiers, not a claim that every jurisdiction has the same law. */
export const regionalProfiles = [
  "global-strict",
  "eea",
  "uk",
  "ch",
  "br",
  "ca",
  "ca-qc",
  "us",
  ...states.map((state) => `us-${state.toLowerCase()}`),
  "au",
  "nz",
  "jp",
  "kr",
  "za",
  "in",
] as const;
export const restrictionNames = [
  "sale",
  "sharing",
  "targeted_advertising",
  "sensitive_data",
] as const;

export function validRestrictions(value: unknown): value is PrivacyRestrictions {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 4 &&
    restrictionNames.every((name) => typeof (value as Record<string, unknown>)[name] === "boolean")
  );
}

export function serviceRestricted(
  service: Service,
  restrictions: PrivacyRestrictions,
  gpc = false,
): boolean {
  if (service.category === "necessary") return false;
  if (gpc && service.category === "marketing") return true;
  return restrictionNames.some(
    (name) =>
      (restrictions[name] || (gpc && name !== "sensitive_data")) &&
      (!service.processing || service.processing[name]),
  );
}

function localized<T>(
  values: Record<string, T>,
  requested: string,
): { locale: string; value: T } | undefined {
  const key = [requested, requested.split("-")[0] ?? "en", "en", ...Object.keys(values)].find(
    (candidate) => Object.hasOwn(values, candidate),
  );
  return key ? { locale: key, value: values[key]! } : undefined;
}

/** Regional text supplements the immutable base notice; extra applicable profiles remain visible. */
export function regionalNotices(
  config: PublicConfig,
  requested: string,
): { locale: string; notice: Notice; profile?: string }[] {
  const result: { locale: string; notice: Notice; profile?: string }[] = [];
  const overrides = config.policy.regional?.notices;
  const selected = config.region?.profile_id ?? "global-strict";
  const parent = selected.startsWith("us-") ? "us" : selected === "ca-qc" ? "ca" : undefined;
  const profiles = [
    ...new Set([
      selected,
      ...(parent ? [parent] : []),
      ...(config.region?.applicable_profiles ?? config.policy.regional?.applicable_profiles ?? []),
      "global-strict",
    ]),
  ].filter((profile) => profile !== "global-strict");
  profiles.push("global-strict");
  for (const profile of profiles) {
    const selected = localized(overrides?.[profile] ?? {}, requested);
    if (selected) result.push({ locale: selected.locale, notice: selected.value, profile });
  }
  const base = localized(config.policy.notices, requested);
  if (base) result.push({ locale: base.locale, notice: base.value });
  return result;
}

/**
 * Whether to offer the one-step "do not sell or share" control. Only the US
 * profiles, detected or declared by the operator, call for it. Everywhere else
 * optional processing is opt-in. This does not change which restrictions apply.
 */
export function saleOptOutApplies(config: PublicConfig): boolean {
  return [
    config.region?.profile_id,
    ...(config.region?.applicable_profiles ?? config.policy.regional?.applicable_profiles ?? []),
  ].some((profile) => profile === "us" || profile?.startsWith("us-"));
}

export function regionalRights(config: PublicConfig, requested: string): RightsLinks | undefined {
  return localized(config.policy.regional?.rights ?? {}, requested)?.value;
}
