import { supportsDeniedMode } from "./tags.js";
import { fetchJSON, sameOriginURL } from "./network.js";
import { deniedChoices, noRestrictions } from "./types.js";
import {
  blockedInRegion,
  localized,
  regionalNotices,
  restrictionNames,
  serviceRestricted,
  validRestrictions,
} from "./regional.js";
import type {
  Choices,
  ConsentController,
  ConsentState,
  Decision,
  Evidence,
  PublicConfig,
  PrivacyRestrictions,
  ReceiptResponse,
  Service,
  ServiceAdapter,
  StorageDeclaration,
} from "./types.js";
import { validateConfig, validChoices } from "./validation.js";

export interface ConsentOptions {
  config: PublicConfig;
  configURL?: string;
  locale?: string;
  storage?: Storage;
  /** Cookie jar used to expire declared cookies of denied services; defaults to the document. */
  cookies?: Pick<Document, "cookie">;
  fetcher?: typeof fetch;
  now?: () => number;
  reload?: () => void;
  origin?: string;
  events?: Pick<Window, "addEventListener" | "removeEventListener">;
  /** Hosts/tests may supply a privacy signal; it can only add to the server signal. */
  privacySignal?: () => boolean;
  /** Revision of host-supplied translations or headless controls. */
  controlsRevision?: string;
  controlsLocale?: string;
}
interface Registration {
  adapter: ServiceAdapter;
  signature: string;
  abort?: AbortController;
  cleanup?: () => void;
  started: boolean;
}
const hasGrant = (choices: Choices) => Object.values(choices).some(Boolean);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

// JSON objects can arrive in a different key order after a restart or from a different
// server. Keep comparisons stable for the policy, open dialogs and service registrations.
function copyConfig(config: PublicConfig): PublicConfig {
  return JSON.parse(
    JSON.stringify(config, (_key, value: unknown) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return value;
      const fields = value as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(fields)
          .sort()
          .map((key) => [key, fields[key]]),
      );
    }),
  ) as PublicConfig;
}

/** No optional resource is created by this state machine without an explicit adapter. */
export function createConsent(options: ConsentOptions): ConsentController {
  return createController(options, false);
}

/** Only initializeConsent can supply a configuration it just fetched and validated. */
export function createController(
  options: ConsentOptions,
  freshFromServer: boolean,
): ConsentController {
  if (
    options.controlsRevision !== undefined &&
    !/^[A-Za-z0-9_-]{1,128}$/.test(options.controlsRevision)
  )
    throw new Error("Invalid controls revision");
  if (!validateConfig(options.config)) throw new Error("Invalid consent configuration");
  let config = copyConfig(options.config);
  const now = options.now ?? Date.now;
  const origin = options.origin ?? location.origin;
  const reload = options.reload ?? (() => location.reload());
  const events = options.events ?? window;
  const fetcher = options.fetcher ?? fetch;
  const locale =
    options.locale ??
    (typeof document !== "undefined" ? document.documentElement.lang || "en" : "en");
  const configURL = options.configURL ? sameOriginURL(options.configURL, origin) : undefined;
  if (config.receipt_url) sameOriginURL(config.receipt_url, origin);
  let storage: Storage | undefined;
  try {
    storage = options.storage ?? localStorage;
  } catch {
    /* Storage denial is handled by save/read. */
  }
  const cookies = options.cookies ?? (typeof document !== "undefined" ? document : undefined);
  const key = `rcooler.consent.v1.${config.policy.site}`;
  const privacyKey = `rcooler.consent.privacy.v1.${config.policy.site}`;
  const listeners = new Set<(state: ConsentState) => void>();
  const registrations = new Map<string, Registration>();

  let generation = 0;
  let destroyed = false;
  let healthy = config.enabled && (!configURL || freshFromServer);
  let checking: Promise<boolean> | undefined;
  let pending = false;
  let error: string | null = null;
  let decision: Decision | null = null;
  /** A refusal which storage would not accept; it still stands for this page. */
  let unsaved: Decision | null = null;
  let choices = deniedChoices();
  let lastCheck = now();
  let reloadRequested = false;
  let restrictions = readRestrictions();
  let lastSignal = gpc();
  let delivering: string | undefined;
  let failedDelivery = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  function gpc(): boolean {
    try {
      return (
        config.privacy_signals?.gpc === true ||
        (typeof navigator !== "undefined" &&
          (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl ===
            true) ||
        options.privacySignal?.() === true
      );
    } catch {
      // A failing injected signal provider cannot restore an optional permission.
      return true;
    }
  }
  function effectiveRestrictions(): PrivacyRestrictions {
    return gpc()
      ? { ...restrictions, sale: true, sharing: true, targeted_advertising: true }
      : { ...restrictions };
  }
  function readRestrictions(): PrivacyRestrictions {
    try {
      const raw = storage?.getItem(privacyKey);
      if (!raw) return noRestrictions();
      if (raw.length > 1024) throw new Error("Invalid privacy preferences");
      const value: unknown = JSON.parse(raw);
      if (!validRestrictions(value)) throw new Error("Invalid privacy preferences");
      return value;
    } catch {
      return { sale: true, sharing: true, targeted_advertising: true, sensitive_data: true };
    }
  }
  function saveRestrictions(value: PrivacyRestrictions): boolean {
    try {
      if (!storage) return false;
      const encoded = JSON.stringify(value);
      if (storage.getItem(privacyKey) !== encoded) storage.setItem(privacyKey, encoded);
      return storage.getItem(privacyKey) === encoded;
    } catch {
      return false;
    }
  }

  function choiceExpiry(decidedAt: number): number {
    return config.policy.remember_until_change
      ? Date.UTC(9999, 11, 31, 23, 59, 59)
      : decidedAt + config.policy.expires_after_days * 86400000;
  }
  function read(): Decision | null {
    try {
      const raw = storage?.getItem(key) ?? "null";
      if (raw.length > 32768) return null;
      const value = JSON.parse(raw) as Decision | null;
      if (
        !value ||
        value.site !== config.policy.site ||
        value.epoch !== config.policy.epoch ||
        value.policy_version !== config.policy.version ||
        (value.restrictions !== undefined && !validRestrictions(value.restrictions)) ||
        (config.region &&
          (!validRestrictions(value.restrictions) ||
            !value.privacy_signals ||
            typeof value.privacy_signals.gpc !== "boolean")) ||
        !validChoices(value.choices) ||
        typeof value.event_id !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(value.event_id) ||
        typeof value.locale !== "string" ||
        !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(value.locale) ||
        typeof value.decided_at !== "string" ||
        (value.receipt_id !== undefined &&
          (typeof value.receipt_id !== "string" ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(value.receipt_id))) ||
        !Number.isSafeInteger(value.sequence) ||
        value.sequence <= 0 ||
        !Number.isFinite(value.expires_at) ||
        value.expires_at <= now() ||
        value.expires_at > choiceExpiry(Date.parse(value.decided_at)) ||
        !Number.isFinite(Date.parse(value.decided_at)) ||
        Date.parse(value.decided_at) > now() + 60000 ||
        typeof value.acknowledged !== "boolean" ||
        (value.awaiting_receipt !== undefined &&
          (value.awaiting_receipt !== true ||
            value.acknowledged ||
            !config.receipt_url ||
            value.receipt_url !== config.receipt_url)) ||
        (hasGrant(value.choices) &&
          !value.awaiting_receipt &&
          (!value.acknowledged || (config.receipt_url && !value.receipt_id)))
      )
        return null;
      const selectionChanged =
        (value.region?.selection_id ?? "") !== (config.region?.selection_id ?? "");
      if (
        hasGrant(value.choices) &&
        (selectionChanged || (value.receipt_url && value.receipt_url !== config.receipt_url))
      )
        return null;
      // A withdrawal survives a location change. Never submit it under a different location.
      if (selectionChanged && value.awaiting_receipt) failedDelivery = true;
      // A positive signal suppresses marketing permanently for this choice, including older records.
      if (value.privacy_signals?.gpc && value.acknowledged) value.choices.marketing = false;
      // A persisted receipt can retain a denial even if the separate privacy write failed.
      if (value.restrictions)
        for (const name of restrictionNames) restrictions[name] ||= value.restrictions[name];
      return value;
    } catch {
      return null;
    }
  }
  function save(value: Decision): boolean {
    try {
      if (!storage) return false;
      storage.setItem(key, JSON.stringify(value));
      return storage.getItem(key) === JSON.stringify(value);
    } catch {
      return false;
    }
  }
  function clearStored(): void {
    try {
      storage?.removeItem(key);
    } catch {
      /* Denial remains in memory. */
    }
  }
  function standing(): Decision | null {
    return read() ?? (unsaved && unsaved.expires_at > now() ? unsaved : null);
  }
  function activeChoices(value: Decision | null): Choices {
    if (!value?.acknowledged || value.expires_at <= now()) return deniedChoices();
    return {
      ...value.choices,
      marketing: value.choices.marketing && !value.privacy_signals?.gpc && !gpc(),
    };
  }
  function state(): ConsentState {
    return {
      config: clone(config),
      choices: healthy ? { ...choices } : deniedChoices(),
      ...(decision
        ? {
            event_id: decision.event_id,
            delivery: decision.awaiting_receipt
              ? failedDelivery
                ? "failed"
                : "pending"
              : decision.receipt_id
                ? "received"
                : "local",
          }
        : {}),
      decided: decision !== null && decision.source !== "privacy_signal",
      pending,
      error,
      restrictions: effectiveRestrictions(),
      privacy_signals: { gpc: gpc() },
      sequence: decision?.sequence ?? 0,
    };
  }
  function emit(): void {
    for (const listener of listeners) listener(state());
  }
  /** Everything which permission depends on, except the visitor's category choice. */
  function eligible(serviceID: string): boolean {
    if (destroyed || !healthy || !config.enabled || (decision && decision.expires_at <= now()))
      return false;
    const service = config.policy.services.find((item) => item.id === serviceID);
    return Boolean(
      service &&
      (service.category === "necessary" || !(lastSignal && !gpc())) &&
      !blockedInRegion(config, serviceID) &&
      !serviceRestricted(service, effectiveRestrictions(), gpc()) &&
      config.allowed_services.includes(serviceID),
    );
  }
  function allowed(serviceID: string): boolean {
    if (!eligible(serviceID)) return false;
    const category = config.policy.services.find((item) => item.id === serviceID)?.category;
    return category === "necessary" || (category !== undefined && choices[category]);
  }
  function signature(service: Service): string {
    // A frame group verifies each mounted URL again on every activation.
    if (service.kind === "iframe") return service.kind;
    return JSON.stringify([service, config.policy.vendors]);
  }
  function permits(serviceID: string, registration: Registration): boolean {
    const service = config.policy.services.find((item) => item.id === serviceID);
    if (!service || signature(service) !== registration.signature) return false;
    return (
      allowed(serviceID) ||
      (config.policy.vendors?.mode === "advanced" &&
        supportsDeniedMode(registration.adapter, service.kind) &&
        eligible(serviceID))
    );
  }
  function cleanStorage(service: Service): void {
    for (const entry of service.storage) {
      try {
        if (entry.type === "localStorage") {
          if (entry.name !== key && entry.name !== privacyKey) storage?.removeItem(entry.name);
        } else if (cookies) {
          // Only exact, declared cookie names are removed. HttpOnly and third-party storage require host cleanup.
          if (!/^[!#$%&'*+.^_`|~A-Za-z0-9-]+$/.test(entry.name)) continue;
          // Browsers ignore any write to a prefixed cookie, expiry included, without Secure.
          const secure = /^__(?:Secure|Host)-/i.test(entry.name) ? "; Secure" : "";
          for (const domain of cookieDomains(entry))
            cookies.cookie = `${entry.name}=; Max-Age=0; Path=${entry.path || "/"}${domain}; SameSite=Lax${secure}`;
        }
      } catch {
        /* Cleanup must never prevent denial. */
      }
    }
  }
  /** Vendors set cookies on a parent domain, which a declaration without a domain cannot name. */
  function cookieDomains(entry: StorageDeclaration): string[] {
    if (entry.domain) return [`; Domain=${entry.domain}`];
    const result = [""];
    if (/^__Host-/i.test(entry.name)) return result;
    const labels = new URL(origin).hostname.split(".");
    if (/^[0-9]+$/.test(labels.at(-1) ?? "")) return result;
    // The browser itself rejects a write for a public suffix.
    for (let first = 0; first < labels.length - 1; first++)
      result.push(`; Domain=.${labels.slice(first).join(".")}`);
    return result;
  }
  function stop(id: string, registration: Registration): void {
    if (!registration.abort) return;
    registration.abort.abort();
    delete registration.abort;
    try {
      registration.cleanup?.();
    } catch {
      /* A host cleanup failure cannot restore consent. */
    }
    delete registration.cleanup;
    const service = config.policy.services.find((item) => item.id === id);
    if (service) cleanStorage(service);
    if (registration.started && registration.adapter.reloadOnRevoke && !reloadRequested) {
      reloadRequested = true;
      reload();
    }
    registration.started = false;
  }
  function cleanDenied(requested: Choices): void {
    for (const service of config.policy.services) {
      if (
        (service.category !== "necessary" && !requested[service.category]) ||
        blockedInRegion(config, service.id) ||
        serviceRestricted(service, effectiveRestrictions(), gpc())
      )
        cleanStorage(service);
    }
  }
  function reconcile(): void {
    for (const [id, registration] of registrations) {
      if (!permits(id, registration)) {
        stop(id, registration);
        continue;
      }
      if (registration.abort) continue;
      const service = config.policy.services.find((item) => item.id === id);
      if (!service) continue;
      const abort = new AbortController();
      registration.abort = abort;
      // Mark before invoking: a synchronous provider load also requires reload on withdrawal.
      registration.started = true;
      try {
        const result = registration.adapter.activate({
          service: clone(service),
          signal: abort.signal,
          isAllowed: () => !abort.signal.aborted && permits(id, registration),
        });
        void Promise.resolve(result)
          .then((cleanup) => {
            if (!cleanup) return;
            if (abort.signal.aborted || !permits(id, registration)) cleanup();
            else registration.cleanup = cleanup;
          })
          .catch(() => {
            if (registration.abort !== abort) return;
            if (!abort.signal.aborted) {
              error = "service_failed";
              emit();
            }
            stop(id, registration);
          });
      } catch {
        if (registration.abort !== abort) continue;
        stop(id, registration);
        error = "service_failed";
      }
    }
  }
  function deny(reason: string | null): void {
    cancelDelivery();
    choices = deniedChoices();
    pending = false;
    error = reason;
    decision = null;
    unsaved = null;
    clearStored();
    cleanDenied(choices);
    reconcile();
    emit();
  }
  // A background tab may still hold an expired snapshot of a newer decision.
  function expire() {
    if (currentEvent() !== decision?.event_id) {
      cancelDelivery();
      restore(standing());
    } else deny(null);
  }
  /** Applies a re-read choice without restarting services which it still permits. */
  function restore(value: Decision | null): void {
    decision = value;
    choices = activeChoices(value);
    cleanDenied(choices);
    reconcile();
    emit();
  }
  function validAck(value: unknown, eventID: string): value is ReceiptResponse {
    if (!value || typeof value !== "object") return false;
    const ack = value as ReceiptResponse;
    return (
      ack.event_id === eventID &&
      typeof ack.receipt_id === "string" &&
      /^[A-Za-z0-9_-]{1,128}$/.test(ack.receipt_id) &&
      typeof ack.received_at === "string" &&
      typeof ack.expires_at === "string" &&
      Number.isFinite(Date.parse(ack.received_at)) &&
      Number.isFinite(Date.parse(ack.expires_at)) &&
      Date.parse(ack.expires_at) > now()
    );
  }
  async function post(value: Decision): Promise<ReceiptResponse | undefined> {
    if (!config.receipt_url) return undefined;
    const submission = {
      event_id: value.event_id,
      ...(config.receipt_version === 2 && value.evidence ? { evidence: value.evidence } : {}),
      site: value.site,
      epoch: value.epoch,
      policy_version: value.policy_version,
      locale: value.locale,
      choices: value.choices,
      decided_at: value.decided_at,
      sequence: value.sequence,
      ...(value.previous_receipt_id ? { previous_receipt_id: value.previous_receipt_id } : {}),
      ...(value.region ? { region: value.region } : {}),
      privacy_signals: value.privacy_signals ?? { gpc: false },
      restrictions: value.restrictions ?? noRestrictions(),
    };
    const response = await fetchJSON(
      sameOriginURL(config.receipt_url, origin),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(submission),
      },
      fetcher,
    );
    if (!validAck(response, value.event_id)) throw new Error("Invalid consent receipt");
    return response;
  }
  function actionEvidence(action: Evidence["action"], language: string): Evidence {
    return {
      action,
      notices: Object.fromEntries(
        regionalNotices(config, language).map((notice) => [
          notice.profile ?? "base",
          notice.locale,
        ]),
      ),
      controls:
        options.controlsLocale && /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(options.controlsLocale)
          ? options.controlsLocale
          : language.toLowerCase().split("-")[0] === "uk"
            ? "uk"
            : "en",
      controls_revision: options.controlsRevision ?? "2026-12-16",
      channel: action === "privacy_signal" ? "signal" : action === "embed" ? "embed" : "browser",
      descriptions: Object.fromEntries(
        config.policy.services.flatMap((service) => {
          const copy = localized(service.descriptions ?? {}, language);
          return copy ? [[service.id, copy.locale]] : [];
        }),
      ),
    };
  }
  function buildDecision(
    requested: Choices,
    language: string,
    requestedRestrictions: PrivacyRestrictions,
    action: Evidence["action"],
  ): Decision {
    const decidedAt = now();
    const sequence = Math.max(decision?.sequence ?? 0, decidedAt) + 1;
    const expires = choiceExpiry(decidedAt);
    const signal = gpc();
    const evidence = actionEvidence(action, language);
    const matching = localized(
      Object.fromEntries(Object.values(evidence.notices).map((tag) => [tag, true])),
      language,
    );
    const value: Decision = {
      event_id: crypto.randomUUID(),
      site: config.policy.site,
      epoch: config.policy.epoch,
      policy_version: config.policy.version,
      locale: matching?.locale ?? evidence.notices.base!,
      evidence,
      choices: { ...requested, marketing: requested.marketing && !signal },
      decided_at: new Date(decidedAt).toISOString(),
      sequence,
      expires_at:
        (action === "opt_out" || action === "privacy_signal") && decision
          ? Math.min(decision.expires_at, expires)
          : expires,
      acknowledged: !config.receipt_url,
      ...(config.receipt_url ? { awaiting_receipt: true, receipt_url: config.receipt_url } : {}),
      ...(config.region ? { region: clone(config.region) } : {}),
      privacy_signals: { gpc: signal },
      restrictions: { ...requestedRestrictions },
      ...(action === "privacy_signal" && (!decision || decision.source === "privacy_signal")
        ? { source: "privacy_signal" }
        : {}),
    };
    if (decision?.receipt_id) value.previous_receipt_id = decision.receipt_id;
    return value;
  }
  function cancelDelivery(): void {
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    retryTimer = undefined;
    failedDelivery = false;
    delivering = undefined;
    pending = false;
    generation++;
  }
  function currentEvent(): string | undefined {
    try {
      const raw = storage?.getItem(key);
      if (!raw || raw.length > 32768) return undefined;
      return (JSON.parse(raw) as Decision | null)?.event_id;
    } catch {
      return undefined;
    }
  }
  /** Idempotent delivery. A pending record survives navigation, but can never authorize a new grant. */
  async function deliver(value: Decision, attempt = 0): Promise<boolean> {
    if (destroyed || !value.awaiting_receipt || delivering || decision?.event_id !== value.event_id)
      return false;
    if (
      (value.region?.selection_id ?? "") !== (config.region?.selection_id ?? "") ||
      value.receipt_url !== config.receipt_url
    ) {
      failedDelivery = true;
      emit();
      return false;
    }
    const token = generation;
    const isCurrent = () =>
      !destroyed && token === generation && decision?.event_id === value.event_id;
    const receivedElsewhere = () =>
      !destroyed &&
      decision?.event_id === value.event_id &&
      decision.acknowledged &&
      currentEvent() === value.event_id;
    delivering = value.event_id;
    pending = hasGrant(value.choices) || value.evidence?.action === "confirm";
    failedDelivery = false;
    error = null;
    emit();
    try {
      if (configURL && !healthy) await controller.recheck();
      if (!isCurrent()) return false;
      if (!healthy || !config.enabled) throw new Error("Configuration unavailable");
      const ack = await post(value);
      if (!isCurrent() || !ack) return receivedElsewhere();
      if (!unsaved && currentEvent() !== value.event_id) {
        cancelDelivery();
        restore(standing());
        return false;
      }
      if (gpc() && !value.privacy_signals?.gpc) {
        synchronizePrivacy();
        return false;
      }
      if (value.expires_at <= now()) {
        deny(null);
        return false;
      }
      const recorded = {
        ...value,
        acknowledged: true,
        receipt_id: ack.receipt_id,
        expires_at: Math.min(value.expires_at, Date.parse(ack.expires_at)),
      };
      delete recorded.awaiting_receipt;
      if (!save(recorded)) {
        if (hasGrant(recorded.choices) || recorded.evidence?.action === "confirm")
          throw new Error("Storage unavailable");
        unsaved = recorded;
        error = "storage_unavailable";
      } else unsaved = null;
      if (recorded.evidence?.action === "confirm" && recorded.restrictions) {
        if (!saveRestrictions(recorded.restrictions)) {
          error = "storage_unavailable";
          pending = false;
          delivering = undefined;
          emit();
          return false;
        }
        restrictions = { ...recorded.restrictions };
      }
      delivering = undefined;
      pending = false;
      restore(recorded);
      return true;
    } catch {
      if (!isCurrent()) return receivedElsewhere();
      delivering = undefined;
      pending = false;
      failedDelivery = true;
      error = healthy ? "save_failed" : "config_unavailable";
      emit();
      if (attempt < 2) {
        retryTimer = setTimeout(
          () => {
            retryTimer = undefined;
            if (isCurrent()) void deliver(value, attempt + 1);
          },
          1000 * (attempt + 1),
        );
      }
      return false;
    }
  }
  function resumeDelivery(): void {
    if (healthy && decision?.awaiting_receipt && !delivering && !retryTimer && !failedDelivery)
      void deliver(decision);
  }
  const controller: ConsentController = {
    get state() {
      return state();
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(state());
      return () => listeners.delete(listener);
    },
    isAllowed: allowed,
    isEligible: eligible,
    async retry() {
      if (destroyed || delivering) return false;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = undefined;
      if (decision?.awaiting_receipt) return deliver(decision);
      return controller.recheck();
    },
    async authorizeFrame(id, language = locale) {
      const service = config.policy.services.find((s) => s.id === id);
      if (
        !service ||
        !["youtube", "google_maps"].includes(service.kind) ||
        !eligible(id) ||
        pending
      )
        return false;
      if (!config.receipt_url) return true;
      // Older receipt endpoints have no way to distinguish one frame from a category grant.
      if (config.receipt_version !== 2) return false;
      const token = generation;
      const value = buildDecision(deniedChoices(), language, effectiveRestrictions(), "embed");
      value.evidence = { ...value.evidence!, service_id: id };
      try {
        const ack = await post(value);
        return Boolean(
          ack && token === generation && eligible(id) && currentEvent() === decision?.event_id,
        );
      } catch {
        if (token === generation && !destroyed) {
          error = "frame_failed";
          emit();
        }
        return false;
      }
    },
    async decide(requested, language = locale, requestedRestrictions, action = "preferences") {
      if (
        destroyed ||
        !validChoices(requested) ||
        (requestedRestrictions !== undefined && !validRestrictions(requestedRestrictions))
      )
        return false;
      // Storage events are queued. Check the current record even before another tab's event arrives.
      const prior = decision;
      const stored = currentEvent();
      if (stored !== prior?.event_id && (stored || (prior && !unsaved))) {
        const newer = read();
        if (newer || (!stored && prior)) {
          cancelDelivery();
          restore(newer);
          if (
            action !== "opt_out" &&
            action !== "privacy_signal" &&
            (hasGrant(requested) || requestedRestrictions)
          )
            return false;
        }
      }
      const remote = readRestrictions();
      for (const name of restrictionNames) restrictions[name] ||= remote[name];
      const limiting = action === "opt_out" || action === "privacy_signal";
      const target = requestedRestrictions ? { ...requestedRestrictions } : effectiveRestrictions();
      if (limiting) for (const name of restrictionNames) target[name] ||= restrictions[name];
      if (gpc()) Object.assign(target, { sale: true, sharing: true, targeted_advertising: true });
      const relaxing = restrictionNames.some((name) => restrictions[name] && !target[name]);
      if (relaxing && action !== "confirm") return false;
      cancelDelivery();
      // Keep every old restriction in force until the separate confirmation is durable.
      for (const name of restrictionNames) restrictions[name] ||= target[name];
      const value = buildDecision(
        limiting ? activeChoices(decision) : requested,
        language,
        target,
        action,
      );
      choices = {
        preferences: choices.preferences && value.choices.preferences,
        analytics: choices.analytics && value.choices.analytics,
        marketing: choices.marketing && value.choices.marketing,
      };
      error = null;
      const privacySaved = saveRestrictions(restrictions);
      const saved = save(value);
      if (!saved && (hasGrant(value.choices) || relaxing)) {
        deny("storage_unavailable");
        return false;
      }
      unsaved = saved ? null : value;
      if (unsaved) {
        clearStored();
        error = "storage_unavailable";
      }
      decision = value;
      if (!value.awaiting_receipt) {
        if (hasGrant(value.choices) && configURL && !healthy) {
          if (!(await controller.recheck()) || decision?.event_id !== value.event_id) return false;
        }
        if (relaxing) {
          if (!privacySaved || !saveRestrictions(target)) {
            deny("storage_unavailable");
            return false;
          }
          restrictions = { ...target };
        }
        restore(value);
        return true;
      }
      cleanDenied(choices);
      reconcile();
      const delivery = deliver(value);
      if (!hasGrant(value.choices) && !relaxing) return true;
      return delivery;
    },
    restrict(requested, language) {
      if (!validRestrictions(requested)) return Promise.resolve(false);
      const merged = effectiveRestrictions();
      for (const name of restrictionNames) merged[name] ||= requested[name];
      // Remove affected uses without extending the lifetime of any surviving category.
      return controller.decide({ ...choices }, language, merged, "opt_out");
    },
    register(serviceID, adapter) {
      if (
        destroyed ||
        registrations.has(serviceID) ||
        !config.policy.services.some((service) => service.id === serviceID)
      ) {
        throw new Error("Unknown or duplicate consent service");
      }
      const registration: Registration = {
        adapter,
        started: false,
        signature: signature(config.policy.services.find((s) => s.id === serviceID)!),
      };
      registrations.set(serviceID, registration);
      reconcile();
      return () => {
        // A repeated disposer must not detach a later registration from withdrawal.
        if (registrations.get(serviceID) !== registration) return;
        stop(serviceID, registration);
        registrations.delete(serviceID);
      };
    },
    async recheck() {
      if (destroyed) return false;
      if (checking) return checking;
      checking = (async () => {
        if (decision && decision.expires_at <= now()) expire();
        if (!configURL) {
          synchronizePrivacy();
          return healthy;
        }
        const token = generation;
        try {
          const response = await fetchJSON(configURL, {}, fetcher);
          if (destroyed) return false;
          if (!validateConfig(response)) throw new Error("Invalid consent configuration");
          const fresh = copyConfig(response);
          if (fresh.receipt_url) sameOriginURL(fresh.receipt_url, origin);
          if (fresh.policy.site !== config.policy.site) throw new Error("Consent site changed");
          const priorEvent = decision?.event_id;
          const replaced =
            JSON.stringify(fresh.policy) !== JSON.stringify(config.policy) ||
            fresh.receipt_url !== config.receipt_url;
          const changed = replaced || fresh.region?.selection_id !== config.region?.selection_id;
          if (changed || !fresh.enabled) {
            healthy = false;
            cancelDelivery();
            choices = deniedChoices();
            reconcile();
            cleanDenied(choices);
          }
          config = fresh;
          healthy = fresh.enabled;
          if (changed) {
            unsaved = null;
            decision = read();
            if (
              replaced &&
              decision &&
              priorEvent === decision.event_id &&
              hasGrant(decision.choices)
            ) {
              // Refuse a host reusing a version with different content, even on the next poll.
              if (currentEvent() === decision.event_id) clearStored();
              decision = null;
            }
          }
          if (error === "config_unavailable" || changed) error = null;
          if (!changed && token === generation && !delivering) {
            decision = standing();
          }
          if (!delivering) choices = healthy ? activeChoices(decision) : deniedChoices();
          synchronizePrivacy();
          lastCheck = now();
          reconcile();
          emit();
          // Ordinary polls must never race a POST originating in a different tab.
          if (changed) resumeDelivery();
          return healthy;
        } catch {
          if (destroyed) return false;
          healthy = false;
          // Suspend processing while offline. The acknowledged decision is still durable.
          lastCheck = now();
          error = "config_unavailable";
          choices = deniedChoices();
          reconcile();
          emit();
          return false;
        }
      })();
      try {
        return await checking;
      } finally {
        checking = undefined;
      }
    },
    destroy() {
      destroyed = true;
      clearInterval(interval);
      cancelDelivery();
      events.removeEventListener("online", onOnline);
      for (const [id, registration] of registrations) stop(id, registration);
      registrations.clear();
      listeners.clear();
      events.removeEventListener("storage", onStorage);
      events.removeEventListener("pageshow", onPageShow);
      events.removeEventListener("focus", onFocus);
    },
  };
  const onStorage = (event: Event) => {
    const storageEvent = event as StorageEvent;
    if (storageEvent.key === privacyKey || storageEvent.key === null) {
      // A remote preference update can restrict this tab, but cannot silently lift its opt-outs.
      const remote = readRestrictions();
      for (const name of restrictionNames) restrictions[name] ||= remote[name];
      restrictions = effectiveRestrictions();
      cleanDenied(choices);
      reconcile();
      emit();
      if (storageEvent.key === privacyKey) return;
    }
    if (storageEvent.key !== key && storageEvent.key !== null) return;
    // Storage events can arrive after a newer local decision. Their payload must still be current.
    if (storage && (typeof storageEvent.newValue === "string" || storageEvent.newValue === null)) {
      try {
        if (storage.getItem(key) !== storageEvent.newValue) return;
      } catch {
        /* Unavailable storage is handled below as a denial. */
      }
    }
    cancelDelivery();
    error = null;
    unsaved = null;
    decision = read();
    if (decision?.awaiting_receipt) {
      // The originating tab owns the request. Let it finish before taking over a lost save.
      const token = generation;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        if (!destroyed && token === generation && currentEvent() === decision?.event_id) {
          restore(standing());
          resumeDelivery();
        }
      }, 5000);
    }
    const remoteChoices = activeChoices(decision);
    cleanDenied(remoteChoices);
    // A new cross-tab grant requires fresh eligibility; only what both choices grant continues.
    choices = {
      preferences: choices.preferences && remoteChoices.preferences,
      analytics: choices.analytics && remoteChoices.analytics,
      marketing: choices.marketing && remoteChoices.marketing,
    };
    reconcile();
    emit();
    if (configURL) void controller.recheck();
    else {
      choices = activeChoices(decision);
      reconcile();
      emit();
    }
  };
  const onPageShow = (event: Event) => {
    synchronizePrivacy();
    if (!(event as PageTransitionEvent).persisted) return;
    if (configURL) {
      healthy = false;
      choices = deniedChoices();
      reconcile();
      emit();
      void controller.recheck().then(resumeDelivery);
      return;
    }
    // A static page has nothing to revalidate; only storage may have changed while it was cached.
    cancelDelivery();
    const remote = readRestrictions();
    for (const name of restrictionNames) restrictions[name] ||= remote[name];
    restore(standing());
    resumeDelivery();
  };
  function synchronizePrivacy(): void {
    const signal = gpc();
    if (signal === lastSignal) return;
    lastSignal = signal;
    if (signal) recordSignal();
    else {
      cancelDelivery();
      restore(standing());
      resumeDelivery();
    }
  }
  function recordSignal(): void {
    if (destroyed || !gpc()) return;
    // Carry unrelated grants forward without renewing them or converting an automatic signal to a human choice.
    void controller.decide(
      { ...choices, marketing: false },
      locale,
      effectiveRestrictions(),
      "privacy_signal",
    );
  }
  function recordInitialSignal(): void {
    if (gpc() && !decision?.privacy_signals?.gpc) recordSignal();
    else resumeDelivery();
  }
  const onOnline = () => {
    if (failedDelivery || !healthy) void controller.retry();
  };
  events.addEventListener("online", onOnline);
  const onFocus = () => synchronizePrivacy();
  events.addEventListener("storage", onStorage);
  events.addEventListener("pageshow", onPageShow);
  events.addEventListener("focus", onFocus);
  restrictions = effectiveRestrictions();
  if (gpc()) saveRestrictions(restrictions);
  decision = read();
  choices = activeChoices(decision);
  cleanDenied(choices);
  const interval = setInterval(() => {
    synchronizePrivacy();
    if (decision && decision.expires_at <= now()) expire();
    if (configURL && now() - lastCheck >= config.recheck_after_seconds * 1000)
      void controller.recheck();
  }, 1000);
  if (configURL && !freshFromServer)
    void Promise.resolve().then(async () => {
      if (await controller.recheck()) recordInitialSignal();
    });
  else void Promise.resolve().then(recordInitialSignal);
  // Import only a verifiable refusal from the former Kit GA4 runtime. Acceptance never migrates.
  if (!decision) {
    try {
      const raw =
        storage?.getItem(`rcooler.measurement-consent.v1.${config.policy.site}`) ?? "null";
      const legacy =
        raw.length <= 16384 ? (JSON.parse(raw) as Record<string, unknown> | null) : null;
      if (
        legacy?.allow === false &&
        legacy.epoch === config.policy.epoch &&
        Number.isSafeInteger(legacy.policy) &&
        Number(legacy.policy) > 0 &&
        config.policy.services.some(
          (service) => service.kind === "ga4" && service.measurement_id === legacy.id,
        )
      ) {
        void controller.decide(deniedChoices());
      }
    } catch {
      /* Invalid legacy storage grants nothing and does not suppress a fresh notice. */
    }
  }
  return controller;
}
