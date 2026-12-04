import { describe, expect, it } from "vitest";
import { previewPolicy, validSettings } from "./settings.js";
import type { ConsentSettingsValue } from "./settings.js";
import { regionalRulesVersion } from "@rcooler/consent";

const settings = (): ConsentSettingsValue => ({
  enabled: true,
  notices: {
    en: { title: "Privacy", description: "Choose optional services.", privacy_url: "/privacy" },
  },
  choice_ttl_days: 180,
  receipt_retention_days: 365,
  services: [
    {
      id: "video",
      name: "Video",
      description: "Play requested videos",
      provider: "Example",
      category: "preferences",
      kind: "iframe",
      destination: "https://example.com/video",
      policy_url: "https://example.com/privacy",
      storage: [],
    },
  ],
});

describe("consent administration validation", () => {
  it("refuses unsafe declarations, missing notices and duplicate host-owned services", () => {
    const value = settings();
    expect(validSettings(value)).toBe(true);
    expect(validSettings({ ...value, choice_ttl_days: 0 })).toBe(false);
    expect(validSettings({ ...value, notices: {} })).toBe(false);
    const service = value.services[0]!;
    expect(
      validSettings({ ...value, services: [{ ...service, destination: "javascript:alert(1)" }] }),
    ).toBe(false);
    expect(validSettings(value, [service])).toBe(false);
  });

  it("keeps preview identity separate from site policy and does not mutate declarations", () => {
    const value = settings();
    const policy = previewPolicy(value);
    expect(policy.site).toBe("preview");
    expect(policy.epoch).toBe("preview");
    expect(policy.services).not.toBe(value.services);
    expect(policy.notices).toEqual(value.notices);
  });

  it("retains regional notices, profiles and rights when constructing a policy", () => {
    const value = settings();
    value.regional = {
      rules_version: regionalRulesVersion,
      applicable_profiles: ["us-ca"],
      notices: {
        "us-ca": {
          en: { title: "California", description: "Your rights", privacy_url: "/privacy" },
        },
      },
      rights: { en: { request_url: "/rights", appeal_url: "/appeal" } },
    };
    expect(validSettings(value)).toBe(true);
    expect(previewPolicy(value).regional).toEqual(value.regional);
  });
});
