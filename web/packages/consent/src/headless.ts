import { fetchJSON, sameOriginURL } from "./network.js";
import { deniedChoices, noRestrictions } from "./types.js";
import {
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
  PublicConfig,
  PrivacyRestrictions,
  ReceiptResponse,
  Service,
  ServiceAdapter,
  StorageDeclaration,
} from "./types.js";
import { resolveNoticeLocale, validateConfig, validChoices } from "./validation.js";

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
}
interface Registration {
  adapter: ServiceAdapter;
  abort?: AbortController;
  cleanup?: () => void;
  started: boolean;
}
const hasGrant = (choices: Choices) => Object.values(choices).some(Boolean);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** No optional resource is created by this state machine without an explicit adapter. */
export function createConsent(options: ConsentOptions): ConsentController {
  if (!validateConfig(options.config)) throw new Error("Invalid consent configuration");
  let config = clone(options.config);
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
  const retries = new Set<ReturnType<typeof setTimeout>>();
  let generation = 0;
  let destroyed = false;
  let healthy = config.enabled && !configURL;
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

  function gpc(): boolean {
    try {
      return (
        config.privacy_signals?.gpc === true ||
        (options.privacySignal
          ? options.privacySignal()
          : typeof navigator !== "undefined" &&
            (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl ===
              true)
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

  function read(): Decision | null {
    try {
      const raw = storage?.getItem(key) ?? "null";
      if (raw.length > 16384) return null;
      const value = JSON.parse(raw) as Decision | null;
      if (
        !value ||
        value.site !== config.policy.site ||
        value.epoch !== config.policy.epoch ||
        value.policy_version !== config.policy.version ||
        (value.region?.selection_id ?? "") !== (config.region?.selection_id ?? "") ||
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
        value.expires_at >
          Date.parse(value.decided_at) + config.policy.expires_after_days * 86400000 ||
        !Number.isFinite(Date.parse(value.decided_at)) ||
        Date.parse(value.decided_at) > now() + 60000 ||
        typeof value.acknowledged !== "boolean" ||
        (hasGrant(value.choices) &&
          (!value.acknowledged || (config.receipt_url && !value.receipt_id)))
      )
        return null;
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
  function state(): ConsentState {
    return {
      config: clone(config),
      choices: { ...choices },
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
      !serviceRestricted(service, effectiveRestrictions(), gpc()) &&
      config.allowed_services.includes(serviceID),
    );
  }
  function allowed(serviceID: string): boolean {
    if (!eligible(serviceID)) return false;
    const category = config.policy.services.find((item) => item.id === serviceID)?.category;
    return category === "necessary" || (category !== undefined && choices[category]);
  }
  function permits(serviceID: string, adapter: ServiceAdapter): boolean {
    return adapter.loadWithoutConsent ? eligible(serviceID) : allowed(serviceID);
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
  /** Where an operator's regional default may let a Google tag keep storage before any choice. */
  function regionallyDefaulted(service: Service): boolean {
    return (
      ["ga4", "google_ads", "gtm"].includes(service.kind) &&
      Boolean(config.policy.vendors?.google?.region_defaults?.length)
    );
  }
  function cleanDenied(requested: Choices, chosen: boolean): void {
    for (const service of config.policy.services) {
      if (
        (service.category !== "necessary" &&
          !requested[service.category] &&
          (chosen || !regionallyDefaulted(service))) ||
        serviceRestricted(service, effectiveRestrictions(), gpc())
      )
        cleanStorage(service);
    }
  }
  function reconcile(): void {
    for (const [id, registration] of registrations) {
      if (!permits(id, registration.adapter)) {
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
          isAllowed: () => !abort.signal.aborted && permits(id, registration.adapter),
        });
        void Promise.resolve(result)
          .then((cleanup) => {
            if (!cleanup) return;
            if (abort.signal.aborted || !permits(id, registration.adapter)) cleanup();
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
  function deny(reason: string | null, clear = true): void {
    generation++;
    choices = deniedChoices();
    pending = false;
    error = reason;
    decision = null;
    if (clear) {
      unsaved = null;
      clearStored();
    }
    cleanDenied(choices, true);
    reconcile();
    emit();
  }
  /** Applies a re-read choice without restarting services which it still permits. */
  function restore(value: Decision | null): void {
    decision = value;
    choices = value ? { ...value.choices } : deniedChoices();
    cleanDenied(choices, value !== null);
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
  function recordDenial(value: Decision, attempt = 0): void {
    void post(value)
      .then((ack) => {
        if (
          destroyed ||
          decision?.event_id !== value.event_id ||
          read()?.event_id !== value.event_id
        )
          return;
        if (ack) {
          value.receipt_id = ack.receipt_id;
          value.acknowledged = true;
          save(value);
          decision = value;
        }
      })
      .catch(() => {
        if (destroyed || decision?.event_id !== value.event_id || attempt >= 2) return;
        const timer = setTimeout(
          () => {
            retries.delete(timer);
            recordDenial(value, attempt + 1);
          },
          1000 * (attempt + 1),
        );
        retries.add(timer);
      });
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
    async decide(requested, requestedLocale, requestedRestrictions) {
      if (
        destroyed ||
        !validChoices(requested) ||
        (requestedRestrictions !== undefined && !validRestrictions(requestedRestrictions))
      )
        return false;
      const priorRestrictions = restrictions;
      // Accept-all only affects service categories. It never cancels a privacy opt-out.
      restrictions = requestedRestrictions ? { ...requestedRestrictions } : effectiveRestrictions();
      restrictions = effectiveRestrictions();
      const relaxing = restrictionNames.some(
        (name) => priorRestrictions[name] && !restrictions[name],
      );
      // Lifting an opt-out cannot activate an earlier category grant before a new receipt.
      if (relaxing) {
        choices = deniedChoices();
        clearStored();
        reconcile();
      }
      const privacySaved = saveRestrictions(restrictions);
      if (!privacySaved && relaxing) {
        restrictions = priorRestrictions;
        deny("storage_unavailable");
        return false;
      }
      const previous = decision;
      const token = ++generation;
      // One instant: a later expiry base would exceed the lifetime which restoring a choice checks.
      const decidedAt = now();
      const sequence = Math.max(previous?.sequence ?? 0, decidedAt) + 1;
      const value: Decision = {
        event_id: crypto.randomUUID(),
        site: config.policy.site,
        epoch: config.policy.epoch,
        policy_version: config.policy.version,
        locale:
          regionalNotices(config, requestedLocale ?? locale)[0]?.locale ??
          resolveNoticeLocale(config.policy, requestedLocale ?? locale),
        choices: { ...requested },
        decided_at: new Date(decidedAt).toISOString(),
        sequence,
        expires_at: decidedAt + config.policy.expires_after_days * 86400000,
        acknowledged: !config.receipt_url,
        ...(config.region ? { region: clone(config.region) } : {}),
        privacy_signals: { gpc: gpc() },
        restrictions: { ...restrictions },
      };
      if (previous?.receipt_id) value.previous_receipt_id = previous.receipt_id;
      // Apply every withdrawal before any storage or network operation.
      choices = {
        preferences: choices.preferences && requested.preferences,
        analytics: choices.analytics && requested.analytics,
        marketing: choices.marketing && requested.marketing,
      };
      pending = hasGrant(requested);
      error = null;
      cleanDenied(requested, true);
      reconcile();
      const saved = save(value);
      unsaved = !saved && !hasGrant(requested) ? value : null;
      // A refusal which cannot be written must not leave an earlier grant to be restored.
      if (unsaved) clearStored();
      decision = value;
      emit();
      if (!hasGrant(requested)) {
        pending = false;
        emit();
        if (config.receipt_url) recordDenial(value);
        return true;
      }
      if (!saved) {
        deny("storage_unavailable");
        return false;
      }
      try {
        if (configURL && !healthy) await controller.recheck();
        if (token !== generation || destroyed) return false;
        if (!healthy || !config.enabled) throw new Error("Configuration unavailable");
        const ack = await post(value);
        // Storage must still contain this exact pending choice; another tab may already have denied it.
        const stored = JSON.parse(storage?.getItem(key) ?? "null") as Decision | null;
        if (destroyed || token !== generation) return false;
        if (stored?.event_id !== value.event_id) {
          deny("save_failed", false);
          return false;
        }
        if (gpc() && !value.privacy_signals?.gpc) {
          synchronizePrivacy();
          return false;
        }
        value.acknowledged = true;
        if (ack) {
          value.receipt_id = ack.receipt_id;
          value.expires_at = Math.min(value.expires_at, Date.parse(ack.expires_at));
        }
        if (!save(value)) throw new Error("Storage unavailable");
        decision = value;
        choices = { ...value.choices };
        pending = false;
        reconcile();
        emit();
        return true;
      } catch {
        if (token === generation && !destroyed) deny("save_failed");
        return false;
      }
    },
    restrict(requested, requestedLocale) {
      if (!validRestrictions(requested)) return Promise.resolve(false);
      const merged = effectiveRestrictions();
      for (const name of restrictionNames) merged[name] ||= requested[name];
      // An opt-out action never renews or reauthorizes an earlier category grant.
      return controller.decide(deniedChoices(), requestedLocale, merged);
    },
    register(serviceID, adapter) {
      if (
        destroyed ||
        registrations.has(serviceID) ||
        !config.policy.services.some((service) => service.id === serviceID)
      ) {
        throw new Error("Unknown or duplicate consent service");
      }
      const registration: Registration = { adapter, started: false };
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
        if (decision && decision.expires_at <= now()) deny(null);
        if (!configURL) return healthy;
        const token = generation;
        try {
          const fresh = await fetchJSON(configURL, {}, fetcher);
          if (destroyed) return false;
          if (!validateConfig(fresh)) throw new Error("Invalid consent configuration");
          if (fresh.receipt_url) sameOriginURL(fresh.receipt_url, origin);
          if (fresh.policy.site !== config.policy.site) throw new Error("Consent site changed");
          const changed =
            JSON.stringify(fresh.policy) !== JSON.stringify(config.policy) ||
            fresh.receipt_url !== config.receipt_url ||
            fresh.region?.selection_id !== config.region?.selection_id;
          if (changed || !fresh.enabled) {
            deny(null);
            // A tag loaded without a grant still runs with the replaced policy's settings.
            for (const [id, registration] of registrations)
              if (registration.adapter.loadWithoutConsent) stop(id, registration);
          }
          config = clone(fresh);
          synchronizePrivacy();
          healthy = fresh.enabled;
          if (error === "config_unavailable") error = null;
          // Rechecks never replace an in-flight local decision with a stale storage snapshot.
          if (!changed && token === generation && !pending) {
            decision = standing();
            choices = decision ? { ...decision.choices } : deniedChoices();
          }
          lastCheck = now();
          reconcile();
          emit();
          return healthy;
        } catch {
          if (destroyed) return false;
          healthy = false;
          // An outage must not forget a refusal and ask again; a grant needs a fresh choice.
          const current = standing();
          deny("config_unavailable", !current || hasGrant(current.choices));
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
      generation++;
      clearInterval(interval);
      for (const timer of retries) clearTimeout(timer);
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
      cleanDenied(choices, decision !== null);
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
    generation++;
    pending = false;
    unsaved = null;
    decision = read();
    const remoteChoices = decision?.choices ?? deniedChoices();
    cleanDenied(remoteChoices, decision !== null);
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
      choices = decision ? { ...decision.choices } : deniedChoices();
      reconcile();
      emit();
    }
  };
  const onPageShow = (event: Event) => {
    synchronizePrivacy();
    if (!(event as PageTransitionEvent).persisted) return;
    if (configURL) {
      deny(null, false);
      void controller.recheck();
      return;
    }
    // A static page has nothing to revalidate; only storage may have changed while it was cached.
    generation++;
    pending = false;
    const remote = readRestrictions();
    for (const name of restrictionNames) restrictions[name] ||= remote[name];
    restore(standing());
  };
  function synchronizePrivacy(): void {
    const signal = gpc();
    if (signal === lastSignal) return;
    lastSignal = signal;
    if (signal) {
      restrictions = effectiveRestrictions();
      saveRestrictions(restrictions);
      generation++;
      pending = false;
      decision = null;
      choices = deniedChoices();
      clearStored();
      cleanDenied(choices, true);
      reconcile();
      recordSignal();
    } else deny(null);
    emit();
  }
  function recordSignal(): void {
    if (destroyed || !gpc()) return;
    // Record the signal as a denial, never as a refreshed affirmative decision.
    void controller.decide(deniedChoices(), locale, effectiveRestrictions());
    if (decision) {
      decision.source = "privacy_signal";
      save(decision);
      emit();
    }
  }
  function recordInitialSignal(): void {
    if (gpc() && !decision?.privacy_signals?.gpc) recordSignal();
  }
  const onFocus = () => synchronizePrivacy();
  events.addEventListener("storage", onStorage);
  events.addEventListener("pageshow", onPageShow);
  events.addEventListener("focus", onFocus);
  restrictions = effectiveRestrictions();
  if (gpc()) saveRestrictions(restrictions);
  decision = read();
  choices = decision ? { ...decision.choices } : deniedChoices();
  cleanDenied(choices, decision !== null);
  const interval = setInterval(() => {
    synchronizePrivacy();
    if (decision && decision.expires_at <= now()) deny(null);
    if (configURL && now() - lastCheck >= config.recheck_after_seconds * 1000)
      void controller.recheck();
  }, 1000);
  if (configURL)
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
