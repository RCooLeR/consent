import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { after, test } from "node:test";
import { chromium, firefox, webkit } from "playwright";

const fixtures = JSON.parse(
  await readFile(new URL("../../testdata/policies.json", import.meta.url), "utf8"),
);
const baseline = fixtures.find((fixture) => fixture.name === "complete").policy;
let policy = structuredClone(baseline);
let enabled = true;
let region;
const publicConfig = () => ({
  enabled,
  policy,
  allowed_services: policy.services.map((service) => service.id),
  receipt_url: "/receipts",
  receipt_version: 2,
  recheck_after_seconds: 1,
  ...(region ? { region } : {}),
});
const vendor = (id, kind, category, fields = {}) => ({
  id,
  name: id,
  description: "Optional service",
  provider: "Example",
  category,
  kind,
  policy_url: "/privacy",
  storage: [],
  processing: { sale: false, sharing: false, targeted_advertising: false, sensitive_data: false },
  ...fields,
});
const vendorServices = [
  vendor("tags", "gtm", "analytics", { tag_id: "GTM-AB12CDE" }),
  vendor("analytics", "ga4", "analytics", { measurement_id: "G-A1" }),
  vendor("ads", "google_ads", "marketing", { tag_id: "AW-12345" }),
  vendor("clarity", "clarity", "analytics", { tag_id: "abc123" }),
  vendor("uet", "uet", "marketing", { tag_id: "12345678" }),
  vendor("meta", "meta_pixel", "marketing", { tag_id: "1234567" }),
  vendor("tiktok", "tiktok_pixel", "marketing", { tag_id: "C4ABCDEFGHIJ" }),
  vendor("linkedin", "linkedin_insight", "marketing", { tag_id: "123456" }),
  vendor("player", "youtube", "preferences"),
];
// Every vendor script is replaced by this recorder: what its queue held when it ran.
const recorder = `(() => {
  const plain = (queue) => Array.from(queue ?? [], (entry) =>
    Object.prototype.toString.call(entry) === "[object Arguments]" ? Array.from(entry) : entry);
  (window.vendorLoads ||= []).push(JSON.parse(JSON.stringify({
    src: document.currentScript.src, google: plain(window.dataLayer), clarity: plain(window.clarity?.q),
    uet: Array.from(window.uetq ?? []), meta: plain(window.fbq?.queue), tiktok: Array.from(window.ttq ?? []),
  })));
  if (document.currentScript.src.includes("bat.bing.com"))
    window.UET = function (options) {
      window.uetOptions = { ti: options.ti, enableAutoConsent: options.enableAutoConsent };
      return { push() {} };
    };
})();`;
const vendorHosts = [
  "www.googletagmanager.com",
  "www.clarity.ms",
  "bat.bing.com",
  "connect.facebook.net",
  "analytics.tiktok.com",
  "snap.licdn.com",
];
const selection = (profile, country, id) => ({
  country,
  source: "host",
  profile_id: profile,
  applicable_profiles: ["global-strict", profile],
  rules_version: "2026-12-03",
  selection_id: id.repeat(64),
});
const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  const json = (value) => {
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(value));
  };
  try {
    if (url.pathname === "/config") {
      json(publicConfig());
      return;
    }
    if (url.pathname === "/receipts") {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const value = JSON.parse(raw);
      json({
        receipt_id: value.event_id,
        event_id: value.event_id,
        received_at: new Date().toISOString(),
        expires_at: new Date(Date.parse(value.decided_at) + 180 * 86400000).toISOString(),
      });
      return;
    }
    if (url.pathname === "/theme.css") {
      // A theme which sets the display of footer items must not reveal hidden triggers.
      response.writeHead(200, { "Content-Type": "text/css" });
      response.end("footer li { display: flex } footer a { display: inline-block }");
      return;
    }
    if (url.pathname === "/consent.js" || url.pathname === "/consent.css") {
      response.writeHead(200, {
        "Content-Type": url.pathname.endsWith(".js") ? "text/javascript" : "text/css",
      });
      response.end(await readFile(new URL(`../../browser/dist${url.pathname}`, import.meta.url)));
      return;
    }
    if (/^\/esm\/[a-z.-]+\.js$/.test(url.pathname)) {
      response.writeHead(200, { "Content-Type": "text/javascript" });
      response.end(
        await readFile(
          new URL(`../packages/consent/dist/${url.pathname.slice(5)}`, import.meta.url),
        ),
      );
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/html",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'self'; script-src 'self' ${vendorHosts.map((host) => `https://${host}`).join(" ")}; style-src 'self'; connect-src 'self' https://provider.test; img-src 'self' https://provider.test; frame-src https://video.example https://www.youtube-nocookie.com`,
    });
    const footer = url.pathname.startsWith("/footer")
      ? '<footer><link rel="stylesheet" href="/theme.css"><nav aria-label="Footer"><ul><li><a id="footer-open" href="/privacy" data-consent-open>Cookie preferences</a></li><li><a id="footer-opt-out" href="/privacy" data-consent-opt-out hidden>Do not sell or share my personal information</a></li></ul></nav></footer>'
      : "";
    const shortcuts = /-(always|never)$/.exec(url.pathname)?.[1];
    const attribute = shortcuts ? ` data-consent-shortcuts="${shortcuts}"` : "";
    response.end(
      `<!doctype html><html lang="${url.pathname === "/uk" ? "uk" : "en"}" ${url.pathname === "/rtl" ? 'dir="rtl"' : ""}><head><meta charset="utf-8"><link rel="stylesheet" href="/consent.css"></head><body><main><h1>Public content</h1><a id="content" href="#content">Content</a><div id="embed"></div>${url.pathname === "/embeds" ? '<div data-consent-embed="player" data-consent-src="https://www.youtube.com/embed/abc123" data-consent-title="Talk"></div>' : ""}</main>${footer}<script defer src="/consent.js" data-consent-config="/config"${attribute}></script>${url.pathname === "/duplicate" ? '<script defer src="/consent.js" data-consent-config="/config"></script>' : ""}</body></html>`,
    );
  } catch {
    response.writeHead(500);
    response.end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
after(() => new Promise((resolve) => server.close(resolve)));
const engines = { chromium, firefox, webkit };

for (const name of (process.env.CONSENT_BROWSERS ?? "chromium,firefox,webkit").split(",")) {
  test(`consent in ${name}`, async (t) => {
    const run = (title, body) =>
      !process.env.CONSENT_TEST_FILTER || title.includes(process.env.CONSENT_TEST_FILTER)
        ? t.test(title, body)
        : Promise.resolve();
    const browser = await engines[name].launch({ headless: true });
    try {
      async function pageAt(path = "/", options = {}) {
        policy = structuredClone(baseline);
        enabled = true;
        region = options.region;
        if (options.regionalPolicy) policy.regional = options.regionalPolicy;
        if (options.services) policy.services = structuredClone(options.services);
        else
          for (const item of policy.services)
            item.processing = {
              sale:
                Boolean(options.gpc || options.region?.profile_id === "us-ca") &&
                item.kind === "ga4",
              sharing: false,
              targeted_advertising: false,
              sensitive_data: false,
            };
        if (options.vendors) policy.vendors = options.vendors;
        const context = await browser.newContext(
          options.mobile ? { viewport: { width: 375, height: 700 } } : {},
        );
        if (options.gpc)
          await context.addInitScript(() => {
            Object.defineProperty(navigator, "globalPrivacyControl", {
              configurable: true,
              get: () => true,
            });
          });
        const requests = [];
        await context.route("https://**/*", async (route) => {
          requests.push(route.request().url());
          if (options.services && vendorHosts.includes(new URL(route.request().url()).hostname)) {
            await route.fulfill({ contentType: "text/javascript", body: recorder });
          } else if (route.request().url().startsWith("https://www.googletagmanager.com/")) {
            await route.fulfill({
              contentType: "text/javascript",
              body: "new Image().src='https://provider.test/pixel';fetch('https://provider.test/collect',{method:'POST',body:'page_view'}).catch(()=>{});",
            });
          } else
            await route.fulfill({
              contentType: "text/html",
              body: "<!doctype html><title>Provider fixture</title>",
            });
        });
        const page = await context.newPage();
        await page.goto(origin + path);
        await page.locator(".consent-banner").waitFor();
        return { context, page, requests };
      }
      await run("puts every vendor's consent calls before its script in basic mode", async () => {
        const { context, page, requests } = await pageAt("/embeds", {
          services: vendorServices,
          vendors: { mode: "basic", google: { ga4_delivery: "gtm" } },
        });
        try {
          await page.waitForTimeout(300);
          assert.deepEqual(requests, []);
          await page.getByRole("button", { name: "Accept all", exact: true }).click();
          await page.waitForFunction(() => window.vendorLoads?.length === 7 && window.uetOptions);
          await page.locator("iframe").waitFor();
          const loads = await page.evaluate(() => window.vendorLoads);
          const at = (part) => loads.find((load) => load.src.includes(part));
          for (const part of ["gtm.js?id=GTM-AB12CDE", "gtag/js?id=AW-12345"]) {
            const layer = at(part).google;
            assert.deepEqual(layer[0].slice(0, 2), ["consent", "default"]);
            assert.equal(layer[0][2].ad_storage, "denied");
            assert.equal(Object.keys(layer[0][2]).length, 7);
            assert.deepEqual(layer[1].slice(0, 2), ["consent", "update"]);
            assert.equal(layer[1][2].ad_user_data, "granted");
          }
          // GA4 runs inside the container only.
          assert.equal(requests.filter((url) => url.includes("gtag/js?id=G-")).length, 0);
          assert.deepEqual(at("clarity.ms").clarity[0], [
            "consentv2",
            { ad_Storage: "granted", analytics_Storage: "granted" },
          ]);
          assert.deepEqual(at("bat.bing.com").uet.slice(0, 6), [
            "consent",
            "default",
            { ad_storage: "denied" },
            "consent",
            "update",
            { ad_storage: "granted" },
          ]);
          assert.deepEqual(await page.evaluate(() => window.uetOptions), {
            ti: "12345678",
            enableAutoConsent: false,
          });
          assert.deepEqual(at("fbevents.js").meta[0], ["consent", "grant"]);
          assert.deepEqual(at("tiktok.com").tiktok[0], ["grantConsent"]);
          assert.ok(at("insight.min.js"));
          assert.equal(
            await page.locator("iframe").getAttribute("src"),
            "https://www.youtube-nocookie.com/embed/abc123",
          );
          const loaded = page.waitForEvent("load");
          const before = requests.length;
          await page
            .getByRole("button", { name: "Privacy preferences", exact: true })
            .first()
            .click();
          await page
            .getByRole("dialog")
            .getByRole("button", { name: "Reject optional", exact: true })
            .click();
          await loaded;
          await page.waitForTimeout(500);
          assert.equal(requests.length, before);
          assert.equal(await page.evaluate(() => window.vendorLoads), undefined);
          assert.equal(await page.locator("iframe").count(), 0);
        } finally {
          await context.close();
        }
      });
      await run("loads Google and Microsoft tags denied in advanced mode", async () => {
        const { context, page } = await pageAt("/", {
          services: vendorServices.filter((service) =>
            ["tags", "clarity", "uet", "meta"].includes(service.id),
          ),
          vendors: { mode: "advanced" },
        });
        try {
          await page.waitForFunction(() => window.vendorLoads?.length === 3);
          const loads = await page.evaluate(() => window.vendorLoads);
          const at = (part) => loads.find((load) => load.src.includes(part));
          assert.equal(at("gtm.js").google[0][2].analytics_storage, "denied");
          assert.deepEqual(at("clarity.ms").clarity[0][1], {
            ad_Storage: "denied",
            analytics_Storage: "denied",
          });
          assert.deepEqual(at("bat.bing.com").uet, [
            "consent",
            "default",
            { ad_storage: "denied" },
          ]);
          await page.evaluate(() => (window.sameDocument = true));
          await page.getByRole("button", { name: "Reject optional", exact: true }).click();
          await page.waitForFunction(() =>
            window.dataLayer.some(
              (entry) => entry.event === "rcooler_consent_update" && entry.rcooler_consent.decided,
            ),
          );
          assert.equal(await page.evaluate(() => window.sameDocument), true);
          assert.equal(await page.evaluate(() => window.fbq), undefined);
        } finally {
          await context.close();
        }
      });
      await run("loads one embed on a click without granting its category", async () => {
        const { context, page, requests } = await pageAt("/embeds", {
          services: vendorServices.filter((service) => service.id === "player"),
        });
        try {
          await page.waitForTimeout(300);
          assert.deepEqual(requests, []);
          await page.getByRole("button", { name: "Load content", exact: true }).click();
          await page.locator("iframe").waitFor();
          assert.deepEqual(requests, ["https://www.youtube-nocookie.com/embed/abc123"]);
          assert.equal(
            await page.evaluate(
              async () => (await window.rcoolerConsent).controller.state.choices.preferences,
            ),
            false,
          );
        } finally {
          await context.close();
        }
      });
      await run(
        "GPC blocks Google after acceptance and locks only applicable controls on mobile",
        async () => {
          const { context, page, requests } = await pageAt("/", { gpc: true, mobile: true });
          try {
            const banner = page.locator(".consent-banner");
            assert.equal(
              await banner.getByText(/Global Privacy Control is active/).isVisible(),
              true,
            );
            await page.getByRole("button", { name: "Customize", exact: true }).focus();
            await page.keyboard.press("Enter");
            const dialog = page.getByRole("dialog");
            assert.equal(await dialog.isVisible(), true);
            for (const name of [
              "Do not sell my personal information",
              "Do not share my personal information for cross-context advertising",
              "Opt out of targeted advertising",
            ]) {
              const input = dialog.getByRole("checkbox", { name, exact: true });
              assert.equal(await input.isChecked(), true);
              assert.equal(await input.isDisabled(), true);
            }
            const sensitive = dialog.getByRole("checkbox", {
              name: "Limit use of sensitive personal information",
              exact: true,
            });
            assert.equal(await sensitive.isDisabled(), false);
            await sensitive.check();
            await page.keyboard.press("Escape");
            await page.getByRole("button", { name: "Accept all", exact: true }).click();
            await page.waitForFunction(async () => {
              const state = (await window.rcoolerConsent).controller.state;
              return state.decided && !state.pending && !state.error;
            });
            assert.equal(
              await page.evaluate(async () =>
                (await window.rcoolerConsent).controller.isAllowed("analytics"),
              ),
              false,
            );
            assert.deepEqual(requests, []);
          } finally {
            await context.close();
          }
        },
      );
      const california = () => ({
        region: selection("us-ca", "US", "a"),
        regionalPolicy: { rules_version: "2026-12-03", applicable_profiles: [] },
      });
      await run("a stale preference dialog cannot undo an opt-out in a second tab", async () => {
        const service = vendor("seller", "custom", "marketing", {
          processing: {
            sale: true,
            sharing: false,
            targeted_advertising: false,
            sensitive_data: false,
          },
        });
        const { context, page } = await pageAt("/", {
          ...california(),
          services: [service, vendor("preferences", "custom", "preferences")],
        });
        try {
          await page.evaluate(async () => {
            window.activations = 0;
            (await window.rcoolerConsent).controller.register("seller", {
              activate: () => {
                window.activations++;
              },
            });
          });
          await page.getByRole("button", { name: "Accept all" }).click();
          await page.waitForFunction(() => window.activations === 1);
          await page.getByRole("button", { name: "Privacy preferences" }).click();
          const other = await context.newPage();
          await other.goto(origin + "/");
          const posts = [];
          context.on("request", (request) => {
            if (request.url() === origin + "/receipts") posts.push(request.postDataJSON());
          });
          await other.locator(".consent-optout").click();
          const event = await other.evaluate(
            async () => (await window.rcoolerConsent).controller.state.event_id,
          );
          await page.waitForFunction(async (id) => {
            const { state } = (await window.rcoolerConsent).controller;
            return (
              state.event_id === id &&
              state.restrictions.sale &&
              state.delivery === "received" &&
              state.choices.preferences
            );
          }, event);
          const dialog = page.getByRole("dialog");
          assert.equal(await dialog.locator("[name=restrict_sale]").isChecked(), true);
          await dialog.getByRole("checkbox", { name: "Preferences", exact: true }).uncheck();
          await dialog.getByRole("button", { name: "Save preferences" }).click();
          await dialog.waitFor({ state: "hidden" });
          const state = await page.evaluate(
            async () => (await window.rcoolerConsent).controller.state,
          );
          assert.equal(state.restrictions.sale, true);
          assert.equal(state.choices.preferences, false);
          assert.equal(await page.evaluate(() => window.activations), 1);
          assert.deepEqual(
            posts.map((item) => item.evidence.action),
            ["opt_out", "preferences"],
          );
          assert.ok(posts.every((item) => item.restrictions.sale));
        } finally {
          await context.close();
        }
      });
      await run(
        "a saved choice survives a fresh browser context and a failed recheck",
        async () => {
          const { context, page } = await pageAt("/", {
            services: [vendor("metrics", "custom", "analytics")],
          });
          try {
            await page.getByRole("button", { name: "Accept all" }).click();
            await page.waitForFunction(async () =>
              (await window.rcoolerConsent).controller.isAllowed("metrics"),
            );
            await page.route("**/config?**", (route) => route.fulfill({ status: 503 }));
            await page.evaluate(async () => (await window.rcoolerConsent).controller.recheck());
            assert.equal(await page.locator(".consent-banner").isHidden(), true);
            const second = await browser.newContext({ storageState: await context.storageState() });
            try {
              const reopened = await second.newPage();
              let receipts = 0;
              reopened.on("request", (req) => {
                if (req.url() === origin + "/receipts") receipts++;
              });
              await reopened.goto(origin + "/");
              await reopened.waitForFunction(async () =>
                (await window.rcoolerConsent).controller.isAllowed("metrics"),
              );
              assert.equal(await reopened.locator(".consent-banner").isHidden(), true);
              assert.equal(receipts, 0);
            } finally {
              await second.close();
            }
          } finally {
            await context.close();
          }
        },
      );
      await run("persistent opt-out stops a loaded service across tabs", async () => {
        const { context, page, requests } = await pageAt("/", california());
        try {
          await page.getByRole("button", { name: "Accept all", exact: true }).click();
          await page.waitForFunction(() => window.rcoolerConsentLayer?.length >= 5);
          const other = await context.newPage();
          await other.goto(origin + "/");
          await other
            .getByRole("button", {
              name: "Do not sell or share my personal information",
              exact: true,
            })
            .waitFor();
          assert.equal(await other.locator(".consent-banner").isHidden(), true);
          const loaded = page.waitForEvent("load");
          await other
            .getByRole("button", {
              name: "Do not sell or share my personal information",
              exact: true,
            })
            .click();
          await loaded;
          await page.waitForFunction(
            async () => !(await window.rcoolerConsent).controller.isAllowed("analytics"),
          );
          assert.equal(await page.evaluate(() => window.rcoolerConsentLayer === undefined), true);
          const afterOptOut = requests.filter((url) => url.includes("googletagmanager")).length;
          await page.reload();
          await page.waitForFunction(
            async () => (await window.rcoolerConsent).controller.state.restrictions.sale,
          );
          assert.equal(
            await page.evaluate(async () =>
              (await window.rcoolerConsent).controller.isAllowed("analytics"),
            ),
            false,
          );
          assert.equal(
            requests.filter((url) => url.includes("googletagmanager")).length,
            afterOptOut,
          );
        } finally {
          await context.close();
        }
      });
      await run(
        "changed region invalidates a grant and presents the new regional notice",
        async () => {
          const regionalPolicy = {
            rules_version: "2026-12-03",
            applicable_profiles: [],
            notices: {
              "us-ca": {
                en: {
                  title: "California privacy notice",
                  description: "California choices",
                  privacy_url: "/privacy",
                },
              },
              "us-co": {
                en: {
                  title: "Colorado privacy notice",
                  description: "Colorado choices",
                  privacy_url: "/privacy",
                },
              },
            },
          };
          const { context, page } = await pageAt("/", {
            region: selection("us-ca", "US", "a"),
            regionalPolicy,
          });
          try {
            assert.equal(
              await page
                .locator(".consent-banner")
                .getByText("California privacy notice")
                .isVisible(),
              true,
            );
            await page.getByRole("button", { name: "Accept all", exact: true }).click();
            await page.waitForFunction(() => window.rcoolerConsentLayer?.length >= 5);
            const loaded = page.waitForEvent("load");
            region = selection("us-co", "US", "b");
            await page.evaluate(async () => {
              void (await window.rcoolerConsent).controller.recheck();
            });
            await loaded;
            await page.locator(".consent-banner").getByText("Colorado privacy notice").waitFor();
            const state = await page.evaluate(
              async () => (await window.rcoolerConsent).controller.state,
            );
            assert.equal(state.decided, false);
            assert.equal(state.choices.analytics, false);
            assert.equal(await page.evaluate(() => window.rcoolerConsentLayer === undefined), true);
          } finally {
            await context.close();
          }
        },
      );
      await run(
        "does not request scripts, pixels, frames, fetches or preconnect before permission or after rejection",
        async () => {
          const { context, page, requests } = await pageAt();
          try {
            assert.equal(await page.locator("link[rel=preconnect],iframe").count(), 0);
            await page.getByRole("button", { name: "Reject optional", exact: true }).click();
            await page.waitForTimeout(1100);
            assert.deepEqual(requests, []);
            assert.equal(await page.locator(".consent-preferences").count(), 1);
          } finally {
            await context.close();
          }
        },
      );
      await run(
        "starts one sanitized page view, denies ads, and reloads on withdrawal",
        async () => {
          const { context, page, requests } = await pageAt();
          try {
            await page.getByRole("button", { name: "Accept all", exact: true }).click();
            await page.waitForFunction(() => window.rcoolerConsentLayer?.length >= 5);
            // The real gtag.js ignores commands which are not Arguments objects.
            assert.equal(
              await page.evaluate(() =>
                window.rcoolerConsentLayer.every(
                  (item) => Object.prototype.toString.call(item) === "[object Arguments]",
                ),
              ),
              true,
            );
            const layer = await page.evaluate(() => window.rcoolerConsentLayer);
            assert.equal(
              layer.filter((item) => item[0] === "event" && item[1] === "page_view").length,
              1,
            );
            assert.equal(layer[1][2].ad_storage, "denied");
            assert.equal(layer[4][2].page_location, origin + "/");
            assert.equal(layer[4][2].page_referrer, "");
            assert.equal(requests.filter((url) => url.includes("googletagmanager")).length, 1);
            await page.getByRole("button", { name: "Privacy preferences", exact: true }).click();
            const navigation = page.waitForEvent("load");
            await page
              .getByRole("dialog")
              .getByRole("button", { name: "Reject optional", exact: true })
              .click();
            await navigation;
            await page.locator(".consent-preferences").waitFor();
            assert.equal(await page.evaluate(() => window.rcoolerConsentLayer === undefined), true);
            assert.equal(requests.filter((url) => url.includes("googletagmanager")).length, 1);
          } finally {
            await context.close();
          }
        },
      );
      await run("lets footer links replace the floating shortcuts", async () => {
        const { context, page, requests } = await pageAt("/footer");
        try {
          assert.equal(await page.locator(".consent-shortcuts").isHidden(), true);
          // Not needed outside the US: neither the link nor its list item shows.
          assert.equal(await page.locator("#footer-opt-out").isHidden(), true);
          assert.equal(await page.locator("li:has(#footer-opt-out)").isHidden(), true);
          await page.getByRole("button", { name: "Reject optional", exact: true }).click();
          const link = page.getByRole("button", { name: "Cookie preferences", exact: true });
          const returned = () =>
            page.waitForFunction(() => document.activeElement?.id === "footer-open");
          for (const key of ["Enter", "Space"]) {
            await link.focus();
            await page.keyboard.press(key);
            assert.equal(await page.getByRole("dialog").isVisible(), true);
            await page.keyboard.press("Escape");
            await returned();
          }
          await link.click();
          await page
            .getByRole("dialog")
            .getByRole("button", { name: "Close", exact: true })
            .click();
          await returned();
          assert.equal(page.url(), origin + "/footer");
          assert.deepEqual(requests, []);
        } finally {
          await context.close();
        }
      });
      await run("applies a footer opt-out for a US visitor from the keyboard", async () => {
        const { context, page } = await pageAt("/footer", california());
        try {
          const optOut = page.getByRole("button", {
            name: "Do not sell or share my personal information",
            exact: true,
          });
          await optOut.waitFor();
          assert.equal(await optOut.count(), 1);
          await optOut.focus();
          await page.keyboard.press("Space");
          await page.waitForFunction(
            async () => (await window.rcoolerConsent).controller.state.restrictions.sale,
          );
          assert.equal(await page.getByRole("dialog").count(), 0);
          assert.equal(page.url(), origin + "/footer");
        } finally {
          await context.close();
        }
      });
      await run("lets a host force the floating shortcuts either way", async () => {
        for (const [path, visible] of [
          ["/footer-always", true],
          ["/plain-never", false],
        ]) {
          const { context, page } = await pageAt(path);
          try {
            assert.equal(await page.locator(".consent-shortcuts").isVisible(), visible);
          } finally {
            await context.close();
          }
        }
      });
      await run("keeps in-page anchors and keyboard focus in place", async () => {
        const { context, page, requests } = await pageAt();
        try {
          await page.evaluate(() => (window.sameDocument = true));
          await page.locator("#content").click();
          await page.waitForTimeout(300);
          assert.equal(await page.evaluate(() => window.sameDocument), true);
          assert.deepEqual(requests, []);
          await page.getByRole("button", { name: "Reject optional", exact: true }).focus();
          await page.keyboard.press("Enter");
          const preferences = page.getByRole("button", {
            name: "Privacy preferences",
            exact: true,
          });
          assert.equal(await preferences.evaluate((node) => node === document.activeElement), true);
        } finally {
          await context.close();
        }
      });
      await run("reports a failed save inside the open dialog", async () => {
        const { context, page } = await pageAt();
        await page.route("**/receipts", (route) => route.fulfill({ status: 503 }));
        try {
          await page.getByRole("button", { name: "Customize", exact: true }).click();
          const dialog = page.getByRole("dialog");
          await dialog.getByRole("checkbox", { name: "Analytics", exact: true }).check();
          await dialog.getByRole("button", { name: "Save preferences", exact: true }).click();
          await dialog.getByRole("alert").filter({ hasText: "has not confirmed" }).waitFor();
          assert.equal(await dialog.isVisible(), true);
        } finally {
          await context.close();
        }
      });
      await run("keeps a late affirmative receipt from outrunning rejection", async () => {
        const { context, page, requests } = await pageAt();
        let release;
        const gate = new Promise((resolve) => {
          release = resolve;
        });
        await page.route("**/receipts", async (route) => {
          const request = route.request().postDataJSON();
          if (request.choices.analytics) await gate;
          await route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({
              event_id: request.event_id,
              receipt_id: request.event_id,
              received_at: new Date().toISOString(),
              expires_at: new Date(Date.now() + 86400000).toISOString(),
            }),
          });
        });
        try {
          await page.getByRole("button", { name: "Accept all", exact: true }).click();
          await page.getByRole("status").filter({ hasText: "Saving" }).waitFor();
          assert.deepEqual(requests, []);
          await page.getByRole("button", { name: "Privacy preferences", exact: true }).click();
          await page
            .getByRole("dialog")
            .getByRole("button", { name: "Reject optional", exact: true })
            .click();
          release();
          await page.waitForTimeout(200);
          assert.deepEqual(requests, []);
          assert.equal(
            await page.evaluate(
              async () => (await window.rcoolerConsent).controller.state.choices.analytics,
            ),
            false,
          );
        } finally {
          release();
          await context.close();
        }
      });
      await run(
        "renders Ukrainian, contains modal focus, returns focus and never steals initial focus",
        async () => {
          const { context, page } = await pageAt("/uk");
          try {
            assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
            await page.getByRole("button", { name: "Налаштувати", exact: true }).click();
            assert.equal(await page.getByRole("dialog").isVisible(), true);
            assert.equal(
              await page
                .getByRole("checkbox", { name: "Аналітика", exact: true })
                .evaluate((node) => node === document.activeElement),
              true,
            );
            for (let i = 0; i < 12; i++) await page.keyboard.press("Tab");
            assert.equal(
              await page.evaluate(() =>
                document.querySelector("dialog").contains(document.activeElement),
              ),
              true,
            );
            await page.keyboard.press("Escape");
            // The dialog reports its closing asynchronously, so focus returns a task later.
            await page.waitForFunction(() => document.activeElement?.textContent === "Налаштувати");
            assert.equal(
              await page.evaluate(
                async () => (await window.rcoolerConsent).controller.state.decided,
              ),
              false,
            );
          } finally {
            await context.close();
          }
        },
      );
      await run(
        "initializes once, supports RTL, and blocks initial query/hash measurement",
        async () => {
          for (const path of ["/duplicate", "/rtl", "/?private=1", "/#private"]) {
            const { context, page, requests } = await pageAt(path);
            try {
              assert.equal(await page.locator(".consent-root").count(), 1);
              if (path === "/rtl")
                assert.equal(await page.locator(".consent-root").getAttribute("dir"), "rtl");
              if (path.includes("?") || path.includes("#")) {
                await page.getByRole("button", { name: "Accept all", exact: true }).click();
                await page.waitForTimeout(150);
                assert.deepEqual(requests, []);
              }
            } finally {
              await context.close();
            }
          }
        },
      );
      await run(
        "keeps iframe placeholders inert until their category is allowed and removes them on withdrawal",
        async () => {
          const { context, page, requests } = await pageAt();
          try {
            await page.evaluate(async () => {
              const { mountIframePlaceholder } = await import("/esm/integrations.js");
              const { controller, ui } = await window.rcoolerConsent;
              mountIframePlaceholder(controller, "video", document.getElementById("embed"), {
                source: "https://video.example/embed",
                title: "Provider video",
                ui,
              });
            });
            assert.equal(await page.locator("iframe").count(), 0);
            assert.deepEqual(requests, []);
            await page.getByRole("button", { name: "Customize", exact: true }).click();
            await page.getByRole("checkbox", { name: "Marketing", exact: true }).check();
            await page.getByRole("button", { name: "Save preferences", exact: true }).click();
            await page.locator("iframe").waitFor();
            assert.equal(
              requests.some((url) => url.includes("video.example")),
              true,
            );
            assert.equal(
              requests.some((url) => url.includes("googletagmanager")),
              false,
            );
            await page.locator(".consent-preferences").click();
            await page
              .getByRole("dialog")
              .getByRole("button", { name: "Reject optional", exact: true })
              .click();
            assert.equal(await page.locator("iframe").count(), 0);
          } finally {
            await context.close();
          }
        },
      );
      await run("fails closed on a live policy epoch change and cross-tab withdrawal", async () => {
        const { context, page, requests } = await pageAt();
        try {
          await page.getByRole("button", { name: "Accept all", exact: true }).click();
          await page.waitForFunction(() => window.rcoolerConsentLayer?.length >= 5);
          const other = await context.newPage();
          await other.goto(origin + "/");
          await other.locator(".consent-preferences").click();
          const navigation = page.waitForEvent("load");
          await other
            .getByRole("dialog")
            .getByRole("button", { name: "Reject optional", exact: true })
            .click();
          await navigation;
          assert.equal(await page.evaluate(() => window.rcoolerConsentLayer === undefined), true);
          await page.locator(".consent-preferences").click();
          await page
            .getByRole("dialog")
            .getByRole("checkbox", { name: "Analytics", exact: true })
            .check();
          await page.getByRole("button", { name: "Save preferences", exact: true }).click();
          await page
            .waitForFunction(() => window.rcoolerConsentLayer?.length >= 5)
            .catch(async (cause) => {
              const details = await page.evaluate(async () => {
                const controller = (await window.rcoolerConsent).controller;
                return {
                  choices: controller.state.choices,
                  pending: controller.state.pending,
                  error: controller.state.error,
                  allowed: controller.isAllowed("analytics"),
                  layer: window.rcoolerConsentLayer,
                };
              });
              throw new Error(
                `Analytics did not resume after cross-tab withdrawal: ${JSON.stringify(details)}`,
                { cause },
              );
            });
          const changed = page.waitForEvent("load");
          policy.epoch = "restored";
          await changed;
          await page.locator(".consent-banner").waitFor();
          assert.equal(await page.evaluate(() => window.rcoolerConsentLayer === undefined), true);
          assert.ok(requests.length >= 1);
        } finally {
          await context.close();
        }
      });
    } finally {
      await browser.close();
    }
  });
}
