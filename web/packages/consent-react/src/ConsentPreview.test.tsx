// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConsentPreview } from "./ConsentPreview.js";
import type { ConsentSettingsValue } from "./settings.js";
import { regionalRulesVersion } from "@rcooler/consent";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("previews a regional notice without network or provider activation", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("navigator", { ...navigator, globalPrivacyControl: true });
  const initial: ConsentSettingsValue = {
    enabled: true,
    choice_ttl_days: 180,
    receipt_retention_days: 365,
    notices: {
      en: { title: "Base notice", description: "Base description", privacy_url: "/privacy" },
    },
    services: [],
    regional: {
      rules_version: regionalRulesVersion,
      applicable_profiles: [],
      notices: {
        "us-ca": {
          en: {
            title: "California notice",
            description: "Regional description",
            privacy_url: "/privacy",
          },
        },
      },
    },
  };
  render(<ConsentPreview value={initial} />);
  expect(screen.queryByText(/Global Privacy Control is active/)).toBeNull();
  fireEvent.change(screen.getByLabelText("Preview profile", { exact: true }), {
    target: { value: "us-ca" },
  });
  fireEvent.change(screen.getByLabelText("Preview country code", { exact: true }), {
    target: { value: "US" },
  });
  fireEvent.click(screen.getByLabelText("Preview Global Privacy Control"));
  await waitFor(() => expect(screen.getByText("California notice")).toBeTruthy());
  expect(screen.getAllByText(/Global Privacy Control is active/).length).toBeGreaterThan(0);
  expect(fetcher).not.toHaveBeenCalled();
  expect(document.querySelectorAll("script[src],iframe[src],link[rel=preconnect]")).toHaveLength(0);
});

it("keeps the administrator's cookies, and its own choice across an unrelated rerender", async () => {
  document.cookie = "admin_session=kept; Path=/";
  const value: ConsentSettingsValue = {
    enabled: true,
    choice_ttl_days: 180,
    receipt_retention_days: 365,
    notices: {
      en: { title: "Preview privacy", description: "Preview choices", privacy_url: "/privacy" },
    },
    services: [
      {
        id: "saved-view",
        name: "Saved view",
        description: "Remembers a view",
        provider: "Example",
        category: "preferences",
        kind: "custom",
        policy_url: "/privacy",
        storage: [{ name: "admin_session", type: "cookie", path: "/" }],
      },
    ],
  };
  const { rerender } = render(<ConsentPreview value={value} />);
  fireEvent.click(screen.getByRole("button", { name: "Reject optional" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Accept all" })).toBeNull());
  rerender(<ConsentPreview value={value} />);
  expect(screen.queryByRole("button", { name: "Accept all" })).toBeNull();
  expect(document.cookie).toContain("admin_session=kept");
  document.cookie = "admin_session=; Max-Age=0; Path=/";
});

it("previews actual controls without persistence or provider activation", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  localStorage.setItem("existing-preference", "unchanged");
  const before = { ...localStorage };
  const value: ConsentSettingsValue = {
    enabled: true,
    choice_ttl_days: 180,
    receipt_retention_days: 365,
    notices: {
      en: { title: "Preview privacy", description: "Preview choices", privacy_url: "/privacy" },
    },
    services: [
      {
        id: "ga4",
        name: "Analytics",
        description: "Page views",
        provider: "Google",
        category: "analytics",
        kind: "ga4",
        measurement_id: "G-PREVIEW",
        policy_url: "https://example.com/privacy",
        storage: [],
      },
    ],
  };
  render(<ConsentPreview value={value} />);
  fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Accept all" })).toBeNull());
  expect(fetcher).not.toHaveBeenCalled();
  expect(document.querySelectorAll("script[src],iframe[src],link[rel=preconnect]")).toHaveLength(0);
  expect({ ...localStorage }).toEqual(before);
});
