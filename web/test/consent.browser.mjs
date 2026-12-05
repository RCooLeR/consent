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
  allowed_services: ["analytics", "video"],
  receipt_url: "/receipts",
  recheck_after_seconds: 1,
  ...(region ? { region } : {}),
});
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
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self' https://www.googletagmanager.com; style-src 'self'; connect-src 'self' https://provider.test; img-src 'self' https://provider.test; frame-src https://video.example",
    });
    response.end(
      `<!doctype html><html lang="${url.pathname === "/uk" ? "uk" : "en"}" ${url.pathname === "/rtl" ? 'dir="rtl"' : ""}><head><meta charset="utf-8"><link rel="stylesheet" href="/consent.css"></head><body><main><h1>Public content</h1><a id="content" href="#content">Content</a><div id="embed"></div></main><script defer src="/consent.js" data-consent-config="/config"></script>${url.pathname === "/duplicate" ? '<script defer src="/consent.js" data-consent-config="/config"></script>' : ""}</body></html>`,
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
          if (route.request().url().startsWith("https://www.googletagmanager.com/")) {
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
      await run("persistent opt-out stops a loaded service across tabs", async () => {
        const { context, page, requests } = await pageAt();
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
            assert.equal(await page.getByText("California privacy notice").isVisible(), true);
            await page.getByRole("button", { name: "Accept all", exact: true }).click();
            await page.waitForFunction(() => window.rcoolerConsentLayer?.length >= 5);
            const loaded = page.waitForEvent("load");
            region = selection("us-co", "US", "b");
            await page.evaluate(async () => {
              void (await window.rcoolerConsent).controller.recheck();
            });
            await loaded;
            await page.getByText("Colorado privacy notice").waitFor();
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
          await dialog.getByRole("alert").filter({ hasText: "could not be saved" }).waitFor();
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
                .getByRole("checkbox", { name: "Налаштування", exact: true })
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
            assert.equal(
              await page
                .getByRole("button", { name: "Налаштувати", exact: true })
                .evaluate((node) => node === document.activeElement),
              true,
            );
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
