// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createConsent } from "./headless.js";
import { regionalProfiles, regionalRulesVersion, saleOptOutApplies } from "./regional.js";
import type { ConsentController, PublicConfig } from "./types.js";
import { mountConsent } from "./ui.js";
import type { ConsentUI, UIOptions } from "./ui.js";

function config(profile = "global-strict", applicable: string[] = []): PublicConfig {
  return {
    enabled: true,
    policy: {
      schema_version: 1,
      site: "triggers",
      epoch: "install-1",
      version: 1,
      expires_after_days: 180,
      retention_days: 365,
      notices: {
        en: { title: "Privacy", description: "Choose services.", privacy_url: "/privacy" },
      },
      regional: { rules_version: regionalRulesVersion, applicable_profiles: applicable },
      services: [],
    },
    allowed_services: [],
    recheck_after_seconds: 10,
    region: {
      source: "unknown",
      profile_id: profile,
      applicable_profiles: [...new Set(["global-strict", profile, ...applicable])],
      rules_version: regionalRulesVersion,
      selection_id: "a".repeat(64),
    },
  };
}
const mounted: { controller: ConsentController; ui: ConsentUI }[] = [];
function mount(initial = config(), options: UIOptions = {}) {
  const controller = createConsent({ config: initial, storage: localStorage, reload: vi.fn() });
  const ui = mountConsent(controller, options);
  mounted.push({ controller, ui });
  return { controller, ui };
}
function footer(markup: string): HTMLElement {
  const node = document.createElement("footer");
  node.innerHTML = markup;
  document.body.append(node);
  return node;
}
const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const dialog = () => find("dialog") as HTMLDialogElement;
const shortcuts = () => find(".consent-shortcuts");
const floatingOptOut = () => find(".consent-optout");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const links =
  '<a id="open" href="#privacy" data-consent-open>Privacy preferences</a>' +
  '<a id="out" href="#privacy" data-consent-opt-out hidden>Do not sell or share</a>';
function click(node: HTMLElement, init: MouseEventInit = {}): boolean {
  return node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
}
function press(node: HTMLElement, key: string): void {
  for (const type of ["keydown", "keyup"])
    node.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
}

beforeAll(() => {
  // jsdom has no modal dialog support.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  for (const { controller, ui } of mounted.splice(0)) {
    ui.destroy();
    controller.destroy();
  }
  localStorage.clear();
  document.body.replaceChildren();
});

describe("where the sale and sharing opt-out applies", () => {
  it.each(regionalProfiles)("%s", (profile) => {
    expect(saleOptOutApplies(config(profile))).toBe(profile === "us" || profile.startsWith("us-"));
  });
  it("follows operator applicability, with or without a server selection", () => {
    expect(saleOptOutApplies(config("eea", ["us-ca"]))).toBe(true);
    const inline = config("global-strict", ["us-co"]);
    delete inline.region;
    expect(saleOptOutApplies(inline)).toBe(true);
    delete inline.policy.regional;
    expect(saleOptOutApplies(inline)).toBe(false);
  });
});

it("records the matching base locale when a supplement falls back to English", async () => {
  const initial = config("us-ca");
  initial.policy.notices.fr = {
    title: "Confidentialité",
    description: "Choisir",
    privacy_url: "/fr",
  };
  initial.policy.regional!.notices = { "us-ca": { en: initial.policy.notices.en! } };
  mount(initial, { locale: "fr-CA" });
  find(".consent-banner button").click();
  await settle();
  const saved = JSON.parse(localStorage.getItem("rcooler.consent.v1.triggers")!) as {
    locale: string;
  };
  expect(saved).toMatchObject({
    locale: "fr",
    evidence: { channel: "browser", notices: { base: "fr", "us-ca": "en" } },
  });
});

describe("updating the visitor interface", () => {
  it("keeps the opt-out available with a host preferences link, and requires separate confirmation", async () => {
    footer('<a data-consent-open href="/privacy">Manage</a>');
    const { controller, ui } = mount(config("us-ca"));
    expect(shortcuts().hidden).toBe(false);
    expect(floatingOptOut().hidden).toBe(false);
    floatingOptOut().click();
    await settle();
    ui.open();
    find('[name="restrict_sale"]').click();
    const save = find(".consent-dialog .consent-actions button");
    save.click();
    expect(controller.state.restrictions.sale).toBe(true);
    expect(save.textContent).toContain("Confirm");
    save.click();
    await settle();
    expect(controller.state.restrictions.sale).toBe(false);
  });
  it("keeps the primary policy visible with supplements and records the refreshed locale", async () => {
    const initial = config("us-ca");
    const regional = initial.policy.regional!;
    regional.notices = {
      "us-ca": { en: { title: "California", description: "Rights", privacy_url: "/ca" } },
    };
    regional.profile_rights = { "us-ca": { fr: { request_url: "/ca/request" } } };
    const fresh = structuredClone(initial);
    fresh.policy.version++;
    fresh.policy.notices.fr = {
      title: "Confidentialité",
      description: "Finalités",
      privacy_url: "/fr",
    };
    fresh.policy.regional!.notices!["us-ca"]!.fr = {
      title: "Californie",
      description: "Droits",
      privacy_url: "/ca/fr",
    };
    const controller = createConsent({
      config: initial,
      configURL: "/config",
      storage: localStorage,
      fetcher: () => Promise.resolve(Response.json(fresh)),
    });
    const ui = mountConsent(controller, { locale: "fr-CA" });
    mounted.push({ controller, ui });
    await controller.recheck();
    expect(find(".consent-banner").textContent).toContain("Finalités");
    expect(find(".consent-banner").textContent).toContain("Droits");
    expect(find('.consent-dialog a[href="/ca/fr"]')).toBeTruthy();
    expect(find('.consent-dialog a[href="/fr"]')).toBeTruthy();
    expect(find('.consent-dialog a[href="/ca/request"]')).toBeTruthy();
    find(".consent-banner button").click();
    await settle();
    expect(
      JSON.parse(localStorage.getItem("rcooler.consent.v1.triggers")!) as { locale: string },
    ).toMatchObject({ locale: "fr", evidence: { notices: { base: "fr", "us-ca": "fr" } } });
  });
  it("does not reopen a saved banner when a service fails", async () => {
    const initial = config();
    initial.policy.services = [
      {
        id: "broken",
        kind: "custom",
        provider: "Example",
        name: "Metrics",
        description: "Count",
        category: "analytics",
        storage: [],
        processing: {
          sale: false,
          sharing: false,
          targeted_advertising: false,
          sensitive_data: false,
        },
        policy_url: "/privacy",
      },
    ];
    initial.allowed_services = ["broken"];
    const { controller } = mount(initial);
    controller.register("broken", {
      activate: () => {
        throw new Error("provider failure");
      },
    });
    find(".consent-banner button").click();
    await settle();
    expect(controller.state.error).toBe("service_failed");
    expect(find(".consent-banner").hidden).toBe(true);
    expect(find(".consent-status").textContent).toContain("could not start");
  });
});

describe("floating shortcuts", () => {
  it("are the fallback for a page without triggers", () => {
    mount();
    expect(shortcuts().hidden).toBe(false);
    expect(floatingOptOut().hidden).toBe(true);
    expect(find(".consent-root").classList.contains("consent-no-shortcuts")).toBe(false);
  });
  it("include the opt-out where it applies", () => {
    mount(config("us-ca"));
    expect(floatingOptOut().hidden).toBe(false);
  });
  it("give way to the page's own triggers", () => {
    footer(links);
    mount(config("us-ca"));
    expect(shortcuts().hidden).toBe(true);
    expect(find(".consent-root").classList.contains("consent-no-shortcuts")).toBe(true);
  });
  it("do not repeat an opt-out the page already offers", () => {
    footer("<button type='button' data-consent-opt-out>Opt out</button>");
    mount(config("us-ca"));
    expect(shortcuts().hidden).toBe(false);
    expect(floatingOptOut().hidden).toBe(true);
  });
  it("follow triggers which appear and disappear later", async () => {
    mount();
    const added = footer(links);
    await settle();
    expect(shortcuts().hidden).toBe(true);
    expect(find("#open").getAttribute("role")).toBe("button");
    added.remove();
    await settle();
    expect(shortcuts().hidden).toBe(false);
  });
  it("can be forced either way", () => {
    footer(links);
    mount(config("us-ca"), { shortcuts: "always" });
    expect(shortcuts().hidden).toBe(false);
    expect(floatingOptOut().hidden).toBe(false);
    const first = mounted.pop()!;
    first.ui.destroy();
    first.controller.destroy();
    document.body.replaceChildren();
    mount(config(), { shortcuts: "never" });
    expect(shortcuts().hidden).toBe(true);
  });
  it("leaves a preview container independent of the surrounding page", () => {
    footer(links);
    const container = document.createElement("div");
    document.body.append(container);
    mount(config("us-ca"), { container });
    expect(shortcuts().hidden).toBe(false);
    expect(click(find("#open"))).toBe(true);
    expect(dialog().open).toBe(false);
  });
});

describe("page triggers", () => {
  it.each(["global-strict", "eea", "uk", "ch"])("hide the opt-out under %s", (profile) => {
    footer(links);
    mount(config(profile));
    expect(find("#open").hidden).toBe(false);
    expect(find("#out").hidden).toBe(true);
  });
  it.each(["us", "us-ca", "us-tx"])("show the opt-out under %s", (profile) => {
    footer(links);
    mount(config(profile));
    expect(find("#out").hidden).toBe(false);
  });
  it("opens the preferences and returns focus to the trigger", () => {
    footer(links);
    mount();
    const open = find("#open");
    open.focus();
    expect(click(open)).toBe(false);
    expect(dialog().open).toBe(true);
    dialog().close();
    expect(document.activeElement).toBe(open);
  });
  it("applies the opt-out without renewing any category", async () => {
    footer(links);
    const { controller } = mount(config("us-ca"));
    click(find("#out"));
    await settle();
    expect(controller.state.restrictions).toEqual({
      sale: true,
      sharing: true,
      targeted_advertising: true,
      sensitive_data: false,
    });
    expect(controller.state.choices.marketing).toBe(false);
    expect(dialog().open).toBe(false);
  });
  it("leaves a modified click to the browser", () => {
    footer(links);
    mount();
    expect(click(find("#open"), { ctrlKey: true })).toBe(true);
    expect(dialog().open).toBe(false);
  });
  it("gives links and plain elements the keyboard behaviour of a button", () => {
    footer(links + '<span id="plain" data-consent-open>Cookie settings</span>');
    mount();
    expect(find("#plain").getAttribute("role")).toBe("button");
    expect(find("#plain").tabIndex).toBe(0);
    expect(find("#open").hasAttribute("tabindex")).toBe(false);
    for (const [selector, key] of [
      ["#open", " "],
      ["#plain", " "],
      ["#plain", "Enter"],
    ] as const) {
      press(find(selector), key);
      expect(dialog().open).toBe(true);
      dialog().close();
    }
  });
  it("does not turn a wrapper into a second control", () => {
    footer('<ul><li id="item" data-consent-open><a href="#">Privacy</a></li></ul>');
    mount();
    expect(find("#item").hasAttribute("role")).toBe(false);
    expect(find("#item").hasAttribute("tabindex")).toBe(false);
    click(find("#item a"));
    expect(dialog().open).toBe(true);
  });
  it("keeps a role chosen by the host", () => {
    footer('<a href="#" role="menuitem" data-consent-open>Privacy</a>');
    mount();
    expect(find("footer a").getAttribute("role")).toBe("menuitem");
  });
  it("is hidden and inert while consent is not in use", () => {
    footer(links);
    mount({ ...config("us-ca"), enabled: false });
    expect(find("#open").hidden).toBe(true);
    expect(find("#out").hidden).toBe(true);
    expect(click(find("#open"))).toBe(true);
    expect(dialog().open).toBe(false);
  });
  it("is released with the interface", () => {
    footer(links);
    const { ui, controller } = mount();
    mounted.pop();
    ui.destroy();
    controller.destroy();
    expect(find("#open").hidden).toBe(true);
    expect(click(find("#open"))).toBe(true);
  });
});
