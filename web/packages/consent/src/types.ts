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
  profile_rights?: Record<string, Record<string, RightsLinks>>;
  blocked_services?: Record<string, string[]>;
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
/** Vendor kinds load through a built-in adapter; the others are connected by the host. */
export type ServiceKind =
  | "ga4"
  | "gtm"
  | "google_ads"
  | "clarity"
  | "uet"
  | "meta_pixel"
  | "tiktok_pixel"
  | "linkedin_insight"
  | "pinterest_tag"
  | "x_pixel"
  | "reddit_pixel"
  | "snapchat_pixel"
  | "plausible"
  | "matomo"
  | "umami"
  | "posthog"
  | "hotjar"
  | "cloudflare_analytics"
  | "youtube"
  | "google_maps"
  | "iframe"
  | "script"
  | "custom";
export type GoogleConsentType =
  | "ad_storage"
  | "ad_user_data"
  | "ad_personalization"
  | "analytics_storage"
  | "functionality_storage"
  | "personalization_storage";
export interface GoogleRegionDefault {
  /** ISO 3166-2 codes of countries or subdivisions. */
  regions: string[];
  /** @deprecated Legacy storage only. The visitor runtime never sends pre-choice grants. */
  granted: GoogleConsentType[];
}
export interface GoogleSettings {
  /** Who loads GA4 when a Tag Manager container is declared beside it. */
  ga4_delivery?: "direct" | "gtm";
  wait_for_update_ms?: number;
  ads_data_redaction?: boolean;
  url_passthrough?: boolean;
  region_defaults?: GoogleRegionDefault[];
}
export interface VendorSettings {
  /**
   * basic loads vendor tags only after permission. advanced loads Google, Clarity and Microsoft
   * UET tags on eligible pages with denied signals.
   */
  mode: "basic" | "advanced";
  google?: GoogleSettings;
}
export interface Service {
  id: string;
  name: string;
  description: string;
  provider: string;
  category: Category;
  kind: ServiceKind;
  destination?: string;
  measurement_id?: string;
  /** The vendor's identifier: container, conversion, project, tag, pixel or partner ID. */
  tag_id?: string;
  policy_url: string;
  storage: StorageDeclaration[];
  processing?: PrivacyRestrictions;
  descriptions?: Record<string, string>;
  /** Requires separate authorization outside this category-based controller. */
  requires_authorization?: boolean;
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
  remember_until_change?: boolean;
  retention_days: number;
  notices: Record<string, Notice>;
  services: Service[];
  regional?: RegionalPolicy;
  vendors?: VendorSettings;
}
export interface PublicConfig {
  enabled: boolean;
  policy: Policy;
  allowed_services: string[];
  receipt_url?: string;
  /** The server accepts action and presentation evidence. */
  receipt_version?: 2;
  recheck_after_seconds: number;
  region?: RegionSelection;
  privacy_signals?: PrivacySignals;
}
export interface Evidence {
  action: "accept" | "reject" | "preferences" | "opt_out" | "privacy_signal" | "confirm" | "embed";
  notices: Record<string, string>;
  service_id?: string;
  controls?: string;
  controls_revision?: string;
  channel?: "signal" | "embed" | "browser";
  descriptions?: Record<string, string>;
}
export interface ReceiptRequest {
  evidence?: Evidence;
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
  /** Only locally created submissions can enter the retry path. */
  awaiting_receipt?: boolean;
  receipt_url?: string;
}
export interface ConsentState {
  config: PublicConfig;
  choices: Choices;
  decided: boolean;
  pending: boolean;
  delivery?: "pending" | "failed" | "received" | "local";
  /** The saved event is also the revision of an open preference form. */
  event_id?: string;
  error: string | null;
  restrictions: PrivacyRestrictions;
  privacy_signals: PrivacySignals;
  /** Identifies the current decision; it changes with every new choice and is 0 without one. */
  sequence: number;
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
  /** @deprecated Ignored on public adapters. Only built-in denied modes may load early. */
  loadWithoutConsent?: boolean;
}
export interface ConsentController {
  readonly state: ConsentState;
  subscribe(listener: (state: ConsentState) => void): () => void;
  decide(
    choices: Choices,
    locale?: string,
    restrictions?: PrivacyRestrictions,
    action?: Evidence["action"],
  ): Promise<boolean>;
  retry(): Promise<boolean>;
  authorizeFrame(serviceID: string, locale?: string): Promise<boolean>;
  restrict(restrictions: PrivacyRestrictions, locale?: string): Promise<boolean>;
  isAllowed(serviceID: string): boolean;
  /** Whether a validated configuration, this page and privacy restrictions permit the service, whatever its category choice. */
  isEligible(serviceID: string): boolean;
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
