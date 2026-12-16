import type { Notice, PrivacyRestrictions, PublicConfig, RightsLinks, Service } from "./types.js";

export const regionalRulesVersion = "2026-12-16";
export const legacyRulesVersion = "2026-12-03";
export const countries =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(
    " ",
  );
const eea =
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IS IE IT LI LV LT LU MT NL NO PL PT RO SK SI ES SE".split(
    " ",
  );
const subdivisions: Record<string, string[]> = {
  US: "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR UM VI".split(
    " ",
  ),
  CA: "AB BC MB NB NL NS NT NU ON PE QC SK YT".split(" "),
  AU: "ACT NSW NT QLD SA TAS VIC WA".split(" "),
};
export function countryProfile(country: string): string {
  return country === "GB" ? "uk" : country.toLowerCase();
}
export const regionalProfiles = [
  "global-strict",
  "eea",
  ...countries.map(countryProfile),
  ...Object.entries(subdivisions).flatMap(([country, codes]) =>
    codes.map((code) => `${country}-${code}`.toLowerCase()),
  ),
];
export function parentProfile(profile: string): string | undefined {
  if (profile.includes("-") && profile !== "global-strict") return profile.split("-")[0];
  if (eea.includes(profile.toUpperCase())) return "eea";
  return undefined;
}
/** Coarse location for an isolated admin preview. The server computes the binding for real selections. */
export function previewRegion(profile: string, declared: string[], rules = regionalRulesVersion) {
  const selected = regionalProfiles.includes(profile) ? profile : "global-strict";
  const country =
    selected === "global-strict"
      ? ""
      : selected === "uk"
        ? "GB"
        : selected === "eea"
          ? "FR"
          : selected.split("-")[0]!.toUpperCase();
  let primary = selected === "eea" && rules === regionalRulesVersion ? "fr" : selected;
  if (rules === legacyRulesVersion) {
    if (eea.includes(country)) primary = "eea";
    else if (
      !["uk", "ch", "br", "ca", "us", "au", "nz", "jp", "kr", "za", "in"].includes(
        countryProfile(country),
      )
    )
      primary = "global-strict";
    else if (selected.startsWith("au-") || (selected.startsWith("ca-") && selected !== "ca-qc"))
      primary = countryProfile(country);
  }
  return {
    ...(country ? { country } : {}),
    ...(country && selected.includes("-") ? { subdivision: selected.toUpperCase() } : {}),
    source: country ? ("host" as const) : ("unknown" as const),
    profile_id: primary,
    applicable_profiles: [
      ...new Set([
        "global-strict",
        ...[primary, ...declared].flatMap((id) => {
          const parent = parentProfile(id);
          return parent ? [id, parent] : [id];
        }),
      ]),
    ].sort(),
    rules_version: rules,
    selection_id: "0".repeat(64),
  };
}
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
  if (!service.processing || service.requires_authorization || service.processing.sensitive_data)
    return true;
  if (service.category === "necessary") return Object.values(service.processing).some(Boolean);
  if (gpc && service.category === "marketing") return true;
  return restrictionNames.some(
    (name) =>
      (restrictions[name] || (gpc && name !== "sensitive_data")) &&
      (!service.processing || service.processing[name]),
  );
}

export function localized<T>(
  values: Record<string, T>,
  requested: string,
): { locale: string; value: T } | undefined {
  const available = Object.keys(values).sort();
  const normalized = requested.toLowerCase();
  const primary = normalized.split("-")[0] ?? "en";
  const key =
    available.find((k) => k.toLowerCase() === normalized) ??
    available.find((k) => k === primary) ??
    available.find((k) => k.startsWith(primary + "-")) ??
    (Object.hasOwn(values, "en") ? "en" : available[0]);
  return key ? { locale: key, value: values[key]! } : undefined;
}

/** Regional text supplements the immutable base notice; extra applicable profiles remain visible. */
export function regionalNotices(
  config: PublicConfig,
  requested: string,
): { locale: string; notice: Notice; profile?: string }[] {
  const result: { locale: string; notice: Notice; profile?: string }[] = [];
  const overrides = config.policy.regional?.notices;
  for (const profile of applicableProfiles(config)) {
    const selected = localized(overrides?.[profile] ?? {}, requested);
    if (selected) result.push({ locale: selected.locale, notice: selected.value, profile });
  }
  const base = localized(config.policy.notices, requested);
  if (base) result.push({ locale: base.locale, notice: base.value });
  return result;
}

export function applicableProfiles(config: PublicConfig): string[] {
  const profiles = new Set<string>();
  for (const id of [
    config.region?.profile_id,
    ...(config.region?.applicable_profiles ?? []),
    ...(config.policy.regional?.applicable_profiles ?? []),
  ]) {
    if (!id || id === "global-strict") continue;
    profiles.add(id);
    const parent = parentProfile(id);
    if (parent) profiles.add(parent);
  }
  return [...profiles, "global-strict"];
}

export function blockedInRegion(config: PublicConfig, id: string): boolean {
  return applicableProfiles(config).some((profile) =>
    config.policy.regional?.blocked_services?.[profile]?.includes(id),
  );
}

/** Geography is a hint. A selling or unclassified service needs a reachable opt-out everywhere. */
export function saleOptOutApplies(config: PublicConfig): boolean {
  return (
    applicableProfiles(config).includes("us") ||
    config.policy.services.some(
      (service) =>
        service.category !== "necessary" &&
        (!service.processing ||
          service.processing.sale ||
          service.processing.sharing ||
          service.processing.targeted_advertising),
    )
  );
}
export function regionalRights(config: PublicConfig, requested: string): RightsLinks | undefined {
  const regional = config.policy.regional;
  let links = localized(regional?.rights ?? {}, requested)?.value;
  for (const profile of applicableProfiles(config).reverse()) {
    const overrides = localized(regional?.profile_rights?.[profile] ?? {}, requested);
    if (overrides) links = { ...links, ...overrides.value };
  }
  return links;
}
