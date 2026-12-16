// Editable settings shared by administration hosts, independent of HTTP/auth.
import { validatePolicy } from "@rcooler/consent";
import type { Notice, Policy, RegionalPolicy, Service, VendorSettings } from "@rcooler/consent";

export interface ConsentSettingsValue {
  enabled: boolean;
  notices: Record<string, Notice>;
  choice_ttl_days: number;
  remember_until_change?: boolean;
  receipt_retention_days: number;
  services: Service[];
  regional?: RegionalPolicy;
  vendors?: VendorSettings;
}

/** Produces an isolated preview policy, with no service activation permissions. */
export function previewPolicy(
  value: ConsentSettingsValue,
  managedServices: readonly Service[] = [],
): Policy {
  return {
    schema_version: 1,
    site: "preview",
    epoch: "preview",
    version: 1,
    expires_after_days: value.choice_ttl_days,
    ...(value.remember_until_change ? { remember_until_change: true } : {}),
    retention_days: value.receipt_retention_days,
    notices: value.notices,
    services: [...value.services, ...managedServices],
    ...(value.regional ? { regional: value.regional } : {}),
    ...(value.vendors ? { vendors: value.vendors } : {}),
  };
}

export function validSettings(
  value: ConsentSettingsValue,
  managedServices: readonly Service[] = [],
): boolean {
  return (
    typeof value.enabled === "boolean" && validatePolicy(previewPolicy(value, managedServices))
  );
}
