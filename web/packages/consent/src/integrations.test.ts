// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createConsent } from "./headless.js";
import { deferredScript, mountIframePlaceholder } from "./integrations.js";
import type { ConsentController, PublicConfig } from "./types.js";
import type { ConsentUI } from "./ui.js";

const grant = { preferences: false, analytics: false, marketing: true };
const reject = { preferences: false, analytics: false, marketing: false };
function config(kind: "iframe" | "script" = "iframe"): PublicConfig {
  return {
    enabled: true,
    policy: {
      schema_version: 1,
      site: "embed",
      epoch: "install-1",
      version: 1,
      expires_after_days: 180,
      retention_days: 365,
      notices: {
        en: { title: "Privacy", description: "Choose services.", privacy_url: "/privacy" },
      },
      services: [
        {
          id: "provider",
          name: "Provider",
          provider: "Example",
          description: "Optional content.",
          category: "marketing",
          kind,
          destination: "https://provider.example/resource",
          policy_url: "/privacy",
          storage: [],
        },
      ],
    },
    allowed_services: ["provider"],
    recheck_after_seconds: 10,
  };
}
const controllers: ConsentController[] = [];
const ui: ConsentUI = { open: vi.fn(), destroy: vi.fn() };
function setup(initial: PublicConfig) {
  let fresh = initial;
  const controller = createConsent({
    config: initial,
    configURL: "/config",
    origin: location.origin,
    storage: localStorage,
    reload: vi.fn(),
    fetcher: vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(fresh), { headers: { "Content-Type": "application/json" } }),
      ),
    ),
  });
  controllers.push(controller);
  return {
    controller,
    update: (value: PublicConfig) => {
      fresh = value;
    },
  };
}
afterEach(() => {
  controllers.splice(0).forEach((controller) => controller.destroy());
  localStorage.clear();
  document.body.replaceChildren();
  document.head.querySelectorAll("script").forEach((script) => script.remove());
});
describe("declared resource adapters", () => {
  it("shares one service registration between multiple iframe placeholders", async () => {
    const { controller } = setup(config());
    const container = document.createElement("div");
    document.body.append(container);
    const first = mountIframePlaceholder(controller, "provider", container, {
      source: "https://provider.example/resource",
      title: "First",
      ui,
    });
    const second = mountIframePlaceholder(controller, "provider", container, {
      source: "https://provider.example/resource",
      title: "Second",
      ui,
    });
    expect(container.querySelectorAll("iframe")).toHaveLength(0);
    await controller.decide(grant);
    expect(container.querySelectorAll("iframe")).toHaveLength(2);
    first();
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    await controller.decide(reject);
    expect(container.querySelectorAll("iframe")).toHaveLength(0);
    second();
  });
  it("refuses an obsolete iframe destination after policy replacement and regrant", async () => {
    const initial = config();
    const { controller, update } = setup(initial);
    const container = document.createElement("div");
    document.body.append(container);
    mountIframePlaceholder(controller, "provider", container, {
      source: "https://provider.example/resource",
      title: "Old",
      ui,
    });
    await controller.decide(grant);
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    const fresh = structuredClone(initial);
    fresh.policy.version++;
    fresh.policy.services[0]!.destination = "https://new.example/resource";
    update(fresh);
    await controller.recheck();
    await controller.decide(grant);
    expect(container.querySelectorAll("iframe")).toHaveLength(0);
    mountIframePlaceholder(controller, "provider", container, {
      source: "https://new.example/resource",
      title: "New",
      ui,
    });
    expect(container.querySelector("iframe")?.src).toBe("https://new.example/resource");
  });
  it("refuses obsolete deferred scripts after a policy destination change", async () => {
    const initial = config("script");
    const { controller, update } = setup(initial);
    controller.register(
      "provider",
      deferredScript("https://provider.example/resource", { reloadOnRevoke: false }),
    );
    expect(document.head.querySelectorAll("script")).toHaveLength(0);
    await controller.decide(grant);
    expect(document.head.querySelectorAll("script")).toHaveLength(1);
    const fresh = structuredClone(initial);
    fresh.policy.version++;
    fresh.policy.services[0]!.destination = "https://new.example/script.js";
    update(fresh);
    await controller.recheck();
    await controller.decide(grant);
    expect(document.head.querySelectorAll("script")).toHaveLength(0);
  });
});
