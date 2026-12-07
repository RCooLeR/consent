import type { Category, ConsentController, ConsentState } from "./types.js";
import { resolveNoticeLocale } from "./validation.js";
import {
  regionalNotices,
  regionalRights,
  restrictionNames,
  saleOptOutApplies,
} from "./regional.js";
import { mountTriggers } from "./triggers.js";

export interface Labels {
  accept: string;
  reject: string;
  customize: string;
  settings: string;
  save: string;
  close: string;
  necessary: string;
  preferences: string;
  analytics: string;
  marketing: string;
  always: string;
  privacy: string;
  provider: string;
  destination: string;
  storage: string;
  pending: string;
  failed: string;
  inventory: string;
  sale: string;
  sharing: string;
  targeted_advertising: string;
  sensitive_data: string;
  optOut: string;
  gpc: string;
  privacyRights: string;
  requestRights: string;
  appeal: string;
  processingUnknown: string;
  embedBlocked: string;
  embedMessage: string;
  loadContent: string;
  region: string;
  globalStrict: string;
  rightsScope: string;
  saleProcessing: string;
  sharingProcessing: string;
  advertisingProcessing: string;
  sensitiveProcessing: string;
}
export const english: Labels = {
  accept: "Accept all",
  reject: "Reject optional",
  customize: "Customize",
  settings: "Privacy preferences",
  save: "Save preferences",
  close: "Close",
  necessary: "Necessary",
  preferences: "Preferences",
  analytics: "Analytics",
  marketing: "Marketing",
  always: "Always active",
  privacy: "Privacy policy",
  provider: "Provider",
  destination: "Destination",
  storage: "Storage",
  pending: "Saving your choice…",
  failed: "Your choice could not be saved. Optional services remain off. Please try again.",
  inventory: "Services and storage",
  sale: "Do not sell my personal information",
  sharing: "Do not share my personal information for cross-context advertising",
  targeted_advertising: "Opt out of targeted advertising",
  sensitive_data: "Limit use of sensitive personal information",
  optOut: "Do not sell or share my personal information",
  gpc: "Global Privacy Control is active. Sale, sharing and targeted advertising are blocked.",
  privacyRights: "Your privacy choices",
  requestRights: "Request access, correction or deletion",
  appeal: "Appeal a privacy decision",
  processingUnknown:
    "Data uses have not been classified. Privacy opt-outs block this optional service.",
  embedBlocked: "This content requires your permission.",
  embedMessage: "Loading this content contacts {provider}.",
  loadContent: "Load content",
  region: "Privacy region",
  globalStrict: "Unknown or unreviewed location — optional services require consent",
  rightsScope:
    "These controls apply to this site's registered services. Use the privacy policy or request link for account data and other processing.",
  saleProcessing: "Sale of personal information",
  sharingProcessing: "Sharing for cross-context advertising",
  advertisingProcessing: "Targeted advertising",
  sensitiveProcessing: "Use of sensitive personal information",
};
export const ukrainian: Labels = {
  accept: "Прийняти все",
  reject: "Відхилити необов’язкові",
  customize: "Налаштувати",
  settings: "Налаштування приватності",
  save: "Зберегти налаштування",
  close: "Закрити",
  necessary: "Необхідні",
  preferences: "Налаштування",
  analytics: "Аналітика",
  marketing: "Маркетинг",
  always: "Завжди активні",
  privacy: "Політика приватності",
  provider: "Постачальник",
  destination: "Призначення",
  storage: "Сховище",
  pending: "Зберігаємо ваш вибір…",
  failed: "Не вдалося зберегти вибір. Необов’язкові сервіси вимкнені. Спробуйте ще раз.",
  inventory: "Сервіси та сховища",
  sale: "Не продавати мої персональні дані",
  sharing: "Не передавати мої персональні дані для міжконтекстної реклами",
  targeted_advertising: "Відмовитися від цільової реклами",
  sensitive_data: "Обмежити використання чутливих персональних даних",
  optOut: "Не продавати й не передавати мої персональні дані",
  gpc: "Global Privacy Control активний. Продаж, передавання даних і цільову рекламу заблоковано.",
  privacyRights: "Ваш вибір щодо приватності",
  requestRights: "Запит на доступ, виправлення або видалення",
  appeal: "Оскаржити рішення щодо приватності",
  processingUnknown:
    "Використання даних не класифіковано. Відмова блокує цей необов’язковий сервіс.",
  embedBlocked: "Для цього вмісту потрібен ваш дозвіл.",
  embedMessage: "Завантаження цього вмісту звертається до {provider}.",
  loadContent: "Завантажити вміст",
  region: "Регіон приватності",
  globalStrict: "Невідоме або не перевірене місце — необов’язкові сервіси потребують згоди",
  rightsScope:
    "Ці налаштування діють для зареєстрованих сервісів сайту. Для даних облікового запису й іншої обробки скористайтеся політикою приватності або посиланням запиту.",
  saleProcessing: "Продаж персональних даних",
  sharingProcessing: "Передавання даних для міжконтекстної реклами",
  advertisingProcessing: "Цільова реклама",
  sensitiveProcessing: "Використання чутливих персональних даних",
};
export interface UIOptions {
  locale?: string;
  direction?: "ltr" | "rtl";
  translations?: Partial<Labels>;
  container?: HTMLElement;
  /**
   * Floating shortcuts. "auto" (default) shows them only while the page has no
   * `data-consent-open` element of its own.
   */
  shortcuts?: "auto" | "always" | "never";
}
export interface ConsentUI {
  open(opener?: HTMLElement): void;
  destroy(): void;
  /** Texts in the interface language, for host placeholders. */
  readonly labels?: Labels;
}
function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(text: string, action: () => void): HTMLButtonElement {
  const node = element("button", text);
  node.type = "button";
  node.className = "consent-action";
  node.addEventListener("click", action);
  return node;
}
export function mountConsent(controller: ConsentController, options: UIOptions = {}): ConsentUI {
  const requestedLocale = options.locale ?? (document.documentElement.lang || "en");
  const locale =
    regionalNotices(controller.state.config, requestedLocale)[0]?.locale ??
    resolveNoticeLocale(controller.state.config.policy, requestedLocale);
  const labels = {
    ...(locale.toLowerCase().startsWith("uk") ? ukrainian : english),
    ...options.translations,
  };
  const host = element("div");
  host.className = options.container ? "consent-root consent-preview" : "consent-root";
  host.lang = locale;
  host.dir = options.direction ?? (document.documentElement.dir === "rtl" ? "rtl" : "ltr");
  const banner = element("section");
  banner.className = "consent-banner";
  banner.setAttribute("role", "region");
  const title = element("h2");
  const description = element("p");
  const privacy = element("a", labels.privacy);
  privacy.rel = "noopener noreferrer";
  const status = element("p");
  status.className = "consent-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const actions = element("div");
  actions.className = "consent-actions";
  const accept = button(labels.accept, () => {
    void controller.decide({ preferences: true, analytics: true, marketing: true }, locale);
  });
  const reject = button(labels.reject, () => {
    void controller.decide({ preferences: false, analytics: false, marketing: false }, locale);
    closeDialog();
  });
  const customize = button(labels.customize, () => openDialog(customize));
  actions.append(accept, reject, customize);
  banner.append(title, description, privacy, actions);
  const settings = button(labels.settings, () => openDialog(settings));
  settings.className = "consent-action consent-preferences";
  const restrictSale = () => {
    void controller.restrict(
      { sale: true, sharing: true, targeted_advertising: true, sensitive_data: false },
      locale,
    );
  };
  const optOut = button(labels.optOut, restrictSale);
  optOut.className = "consent-action consent-optout";
  const shortcuts = element("div");
  shortcuts.className = "consent-shortcuts";
  shortcuts.append(settings, optOut);
  const dialog = element("dialog");
  dialog.className = "consent-dialog";
  const dialogTitle = element("h2", labels.settings);
  dialogTitle.id = `consent-title-${crypto.randomUUID()}`;
  dialog.setAttribute("aria-labelledby", dialogTitle.id);
  const dialogDescription = element("p");
  const close = button(labels.close, () => closeDialog());
  const fields = element("div");
  fields.className = "consent-categories";
  const inputs = new Map<Category, HTMLInputElement>();
  for (const category of ["necessary", "preferences", "analytics", "marketing"] as const) {
    const label = element("label");
    const input = element("input");
    input.type = "checkbox";
    input.name = category;
    input.checked = category === "necessary";
    input.disabled = category === "necessary";
    label.append(
      input,
      document.createTextNode(
        labels[category] + (category === "necessary" ? ` — ${labels.always}` : ""),
      ),
    );
    fields.append(label);
    inputs.set(category, input);
  }
  const inventory = element("div");
  inventory.className = "consent-inventory";
  const regional = element("div");
  regional.className = "consent-regional";
  const privacyFields = element("fieldset");
  privacyFields.className = "consent-categories";
  privacyFields.append(element("legend", labels.privacyRights));
  const restrictionInputs = new Map<(typeof restrictionNames)[number], HTMLInputElement>();
  for (const name of restrictionNames) {
    const label = element("label");
    const input = element("input");
    input.type = "checkbox";
    input.name = `restrict_${name}`;
    restrictionInputs.set(name, input);
    label.append(input, document.createTextNode(labels[name]));
    privacyFields.append(label);
  }
  const signal = element("p");
  signal.setAttribute("role", "status");
  signal.className = "consent-signal";
  const bannerSignal = element("p");
  bannerSignal.className = "consent-signal";
  banner.insertBefore(bannerSignal, actions);
  const rights = element("div");
  rights.className = "consent-rights";
  const save = button(labels.save, () => {
    void controller
      .decide(
        {
          preferences: inputs.get("preferences")?.checked === true,
          analytics: inputs.get("analytics")?.checked === true,
          marketing: inputs.get("marketing")?.checked === true,
        },
        locale,
        {
          sale: restrictionInputs.get("sale")?.checked === true,
          sharing: restrictionInputs.get("sharing")?.checked === true,
          targeted_advertising: restrictionInputs.get("targeted_advertising")?.checked === true,
          sensitive_data: restrictionInputs.get("sensitive_data")?.checked === true,
        },
      )
      .then((saved) => {
        if (saved) closeDialog();
      });
  });
  const dialogReject = button(labels.reject, () => {
    void controller.decide({ preferences: false, analytics: false, marketing: false }, locale);
    closeDialog();
  });
  const dialogActions = element("div");
  dialogActions.className = "consent-actions";
  dialogActions.append(save, dialogReject, close);
  // The page status sits behind a modal dialog and is inert there.
  const failure = element("p");
  failure.className = "consent-signal consent-failure";
  failure.setAttribute("role", "alert");
  dialog.append(
    dialogTitle,
    dialogDescription,
    regional,
    signal,
    privacyFields,
    element("p", labels.rightsScope),
    rights,
    fields,
    element("h3", labels.inventory),
    inventory,
    failure,
    dialogActions,
  );
  host.append(banner, shortcuts, status, dialog);
  (options.container ?? document.body).append(host);
  let opener: HTMLElement | null = null;
  let lastPolicy = "";
  function closeDialog(): void {
    if (dialog.open) dialog.close();
  }
  function openDialog(source?: HTMLElement): void {
    // A modal inside the hidden root would leave the whole page inert and invisible.
    if (dialog.open || host.hidden) return;
    opener =
      source ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const state = controller.state;
    for (const category of ["preferences", "analytics", "marketing"] as const) {
      const input = inputs.get(category);
      if (input) input.checked = state.choices[category];
    }
    for (const name of restrictionNames) {
      const input = restrictionInputs.get(name)!;
      input.checked = state.restrictions[name];
      input.disabled = state.privacy_signals.gpc && name !== "sensitive_data";
    }
    dialog.showModal();
    inputs.get("preferences")?.focus();
  }
  dialog.addEventListener("close", () => {
    if (!opener?.isConnected) return;
    // The choice may just have hidden the banner or placeholder which holds the opener.
    (opener.closest("[hidden]") ? settings : opener).focus();
  });
  let offerOptOut = false;
  // A preview in a container must not take over the surrounding page's own triggers.
  const page = mountTriggers(options.container ?? document, {
    state: () => ({ active: !host.hidden, optOut: offerOptOut }),
    open: openDialog,
    optOut: restrictSale,
    placed(hasOpener, hasOptOut) {
      const mode = options.shortcuts ?? "auto";
      shortcuts.hidden = mode === "never" || (mode === "auto" && hasOpener);
      optOut.hidden = !offerOptOut || (mode === "auto" && hasOptOut);
      host.classList.toggle("consent-no-shortcuts", shortcuts.hidden);
    },
  });
  function render(state: ConsentState): void {
    const policy = state.config.policy;
    host.hidden = !state.config.enabled || (policy.services.length === 0 && !policy.regional);
    if (host.hidden) closeDialog();
    offerOptOut = saleOptOutApplies(state.config);
    page.refresh();
    const notices = regionalNotices(state.config, requestedLocale);
    const notice = notices[0]?.notice;
    if (notice) {
      title.textContent = notice.title;
      description.textContent = notice.description;
      banner.setAttribute("aria-label", notice.title);
      privacy.href = notice.privacy_url;
      dialogDescription.textContent = notice.description;
      host.lang = notices[0]?.locale ?? locale;
    }
    const bannerFocused = banner.contains(document.activeElement);
    banner.hidden = state.decided && !state.error;
    // Hiding the focused control would drop keyboard users back to the start of the page.
    if (bannerFocused && banner.hidden) settings.focus();
    accept.disabled = state.pending;
    save.disabled = state.pending;
    status.textContent = state.pending ? labels.pending : state.error ? labels.failed : "";
    failure.textContent = state.error ? labels.failed : "";
    signal.textContent = bannerSignal.textContent = state.privacy_signals.gpc ? labels.gpc : "";
    signal.hidden = bannerSignal.hidden = !state.privacy_signals.gpc;
    for (const name of restrictionNames) {
      const input = restrictionInputs.get(name)!;
      input.disabled = state.privacy_signals.gpc && name !== "sensitive_data";
      if (input.disabled || !dialog.open) input.checked = state.restrictions[name];
    }
    const fingerprint = JSON.stringify([policy, state.config.region]);
    if (lastPolicy === fingerprint) return;
    lastPolicy = fingerprint;
    regional.replaceChildren();
    const location = state.config.region?.subdivision ?? state.config.region?.country;
    regional.append(element("p", location ? `${labels.region}: ${location}` : labels.globalStrict));
    for (const extra of notices.slice(1)) {
      const section = element("section");
      section.lang = extra.locale;
      const link = element("a", labels.privacy);
      link.href = extra.notice.privacy_url;
      link.rel = "noopener noreferrer";
      section.append(
        element("h3", extra.notice.title),
        element("p", extra.notice.description),
        link,
      );
      regional.append(section);
    }
    rights.replaceChildren();
    const links = regionalRights(state.config, requestedLocale);
    for (const [url, label] of [
      [links?.request_url, labels.requestRights],
      [links?.appeal_url, labels.appeal],
    ]) {
      if (!url) continue;
      const link = element("a", label);
      link.href = url;
      link.rel = "noopener noreferrer";
      rights.append(link);
    }
    inventory.replaceChildren();
    for (const service of policy.services) {
      const section = element("section");
      const heading = element("h4", service.name);
      const body = element("p", service.description);
      const provider = element(
        "p",
        `${labels.provider}: ${service.provider} · ${labels[service.category]}`,
      );
      const link = element("a", labels.privacy);
      link.href = service.policy_url;
      link.rel = "noopener noreferrer";
      section.append(heading, body, provider, link);
      if (service.processing) {
        const declared = restrictionNames
          .filter((name) => service.processing?.[name])
          .map(
            (name) =>
              ({
                sale: labels.saleProcessing,
                sharing: labels.sharingProcessing,
                targeted_advertising: labels.advertisingProcessing,
                sensitive_data: labels.sensitiveProcessing,
              })[name],
          );
        if (declared.length) section.append(element("p", declared.join(" · ")));
      } else if (service.category !== "necessary")
        section.append(element("p", labels.processingUnknown));
      if (service.destination)
        section.append(element("p", `${labels.destination}: ${service.destination}`));
      if (service.storage.length) {
        const list = element("ul");
        for (const item of service.storage)
          list.append(
            element(
              "li",
              `${item.name} (${item.type}${item.domain ? `, ${item.domain}` : ""}${item.path ? `, ${item.path}` : ""})`,
            ),
          );
        section.append(element("p", labels.storage), list);
      }
      inventory.append(section);
    }
  }
  const unsubscribe = controller.subscribe(render);
  return {
    labels,
    open: openDialog,
    destroy() {
      closeDialog();
      unsubscribe();
      page.destroy();
      host.remove();
    },
  };
}
