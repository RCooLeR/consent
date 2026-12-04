export type Category = "necessary" | "preferences" | "analytics" | "marketing";
export type Choices = Record<Exclude<Category, "necessary">, boolean>;
export interface PrivacyRestrictions {
  sale: boolean;
  sharing: boolean;
  targeted_advertising: boolean;
  sensitive_data: boolean;
}
export interface PrivacySignals {
  gpc: boolean;
}
export interface RightsLinks {
  request_url?: string;
  appeal_url?: string;
}
export interface RegionalPolicy {
  rules_version: string;
  applicable_profiles: string[];
  notices?: Record<string, Record<string, Notice>>;
  rights?: Record<string, RightsLinks>;
}
export interface RegionSelection {
  country?: string;
  subdivision?: string;
  source: "unknown" | "host" | "trusted_proxy";
  profile_id: string;
  applicable_profiles: string[];
  rules_version: string;
  selection_id: string;
  resolution_version?: string;
}
export interface StorageDeclaration {
  name: string;
  type: "cookie" | "localStorage";
  domain?: string;
  path?: string;
}
export interface Service {
  id: string;
  name: string;
  description: string;
  provider: string;
  category: Category;
  kind: "ga4" | "iframe" | "script" | "custom";
  destination?: string;
  measurement_id?: string;
  policy_url: string;
  storage: StorageDeclaration[];
  processing?: PrivacyRestrictions;
}
export interface Notice {
  title: string;
  description: string;
  privacy_url: string;
}
export interface Policy {
  schema_version: 1;
  site: string;
  epoch: string;
  version: number;
  expires_after_days: number;
  retention_days: number;
  notices: Record<string, Notice>;
  services: Service[];
  regional?: RegionalPolicy;
}
export interface PublicConfig {
  enabled: boolean;
  policy: Policy;
  allowed_services: string[];
  receipt_url?: string;
  recheck_after_seconds: number;
  region?: RegionSelection;
  privacy_signals?: PrivacySignals;
}
export interface ReceiptRequest {
  event_id: string;
  previous_receipt_id?: string;
  site: string;
  epoch: string;
  policy_version: number;
  locale: string;
  choices: Choices;
  decided_at: string;
  sequence: number;
  region?: RegionSelection;
  privacy_signals?: PrivacySignals;
  restrictions?: PrivacyRestrictions;
}
export interface ReceiptResponse {
  receipt_id: string;
  event_id: string;
  received_at: string;
  expires_at: string;
}
export interface Decision extends ReceiptRequest {
  source?: "privacy_signal";
  expires_at: number;
  receipt_id?: string;
  acknowledged: boolean;
}
export interface ConsentState {
  config: PublicConfig;
  choices: Choices;
  decided: boolean;
  pending: boolean;
  error: string | null;
  restrictions: PrivacyRestrictions;
  privacy_signals: PrivacySignals;
}
export interface ServiceContext {
  service: Service;
  signal: AbortSignal;
  isAllowed(): boolean;
}
export interface ServiceAdapter {
  activate(context: ServiceContext): void | (() => void) | Promise<void | (() => void)>;
  /** Loaded SDKs which cannot be reliably stopped must reload on withdrawal. */
  reloadOnRevoke?: boolean;
}
export interface ConsentController {
  readonly state: ConsentState;
  subscribe(listener: (state: ConsentState) => void): () => void;
  decide(choices: Choices, locale?: string, restrictions?: PrivacyRestrictions): Promise<boolean>;
  restrict(restrictions: PrivacyRestrictions, locale?: string): Promise<boolean>;
  isAllowed(serviceID: string): boolean;
  register(serviceID: string, adapter: ServiceAdapter): () => void;
  recheck(): Promise<boolean>;
  destroy(): void;
}
export const deniedChoices = (): Choices => ({
  preferences: false,
  analytics: false,
  marketing: false,
});
export const noRestrictions = (): PrivacyRestrictions => ({
  sale: false,
  sharing: false,
  targeted_advertising: false,
  sensitive_data: false,
});
