# @rcooler/consent

Framework-independent browser consent controls with explicit adapters for
optional services. Install with `npm install @rcooler/consent` and serve the
configuration and receipt endpoints from the same origin as the page.

```ts
import { deferredScript, initializeConsent } from "@rcooler/consent";
import "@rcooler/consent/consent.css";

const installation = await initializeConsent({ configURL: "/consent/config", locale: "en" });
const unregister = installation.controller.register(
  "optional-service",
  deferredScript("https://example.com/optional.js"),
);

// On application teardown:
// unregister();
// installation.destroy();
```

Declare the service in the policy and include its ID in the host's
`allowed_services` for eligible pages. Do not also include its script as an
active script tag. `initializeConsent` mounts the UI, registers every declared
vendor service (GA4, Tag Manager, Google Ads, Clarity, Microsoft UET and the
Meta, TikTok and LinkedIn pixels) and connects inert
`data-consent-embed` elements and `text/plain` scripts. The headless
`createConsent`, `mountConsent` and `registerVendors` exports provide lower level
control. `mountIframePlaceholder` provides an inert iframe placeholder, with
click-to-load for `youtube` and `google_maps` services. Adapters are responsible
for their own activation and cleanup. See the
[vendor guide](https://github.com/RCooLeR/consent/blob/main/docs/vendors.md) for
the configuration, consent signals and basic or advanced loading.

Elements with `data-consent-open` open the preferences, and elements with
`data-consent-opt-out` opt out of sale, sharing and targeted advertising; they may
be added at any time. The opt-out appears for US profiles and for relevant
or unclassified processing anywhere. Each host trigger replaces its own
floating shortcut. Use `shortcuts: "always" | "never"` to override placement.
See [footer links](https://github.com/RCooLeR/consent#footer-links).

The controller checks the site, policy version and epoch when restoring a
choice. When `receipt_url` is configured, affirmative choices require a receipt
acknowledgement before optional services activate. Static inline configurations
may omit that endpoint and retain choices locally without a central receipt history.
Denial and withdrawal take effect locally even if recording
fails. A failed recheck pauses services until revalidation succeeds. The browser
keeps the saved choice across ordinary restarts. Policies can set
`remember_until_change: true` after review of renewal and retention. A shorter
receipt expiry still applies. Use `controller.state.delivery` and
`controller.retry()` to track interrupted delivery. The last unsent choice
retries on reconnect and on the next visit. Acknowledgement confirms receipt
only. Account-level suppression is a host operation.

Declared storage
of denied services is cleared; the `storage` and `cookies` options of
`createConsent` replace the browser's own. A service that has already executed
may leave state behind after its element is removed; an adapter can request a
reload on withdrawal. The host must account for third-party data and scripts
outside this library.

Regional HTTP configurations bind choices to the current country/state selection,
policy and resolver version. The controller records browser GPC, combines it with
the server signal and keeps privacy restrictions separately from category consent.
`controller.restrict({sale: true, sharing: true, targeted_advertising: true,
sensitive_data: false})` affects covered uses without renewing unrelated grants.
`decide` preserves independent restrictions. A custom UI must first request and
then separately confirm any relaxation before passing `"confirm"` as the fourth
argument. An active signal still prevails.

Declare all four uses in `service.processing` after review. Unclassified services,
sensitive uses and services requiring separate authorization stay disabled.
Use `descriptions` for localized service copy. Hosts can provide controls via
`translations` or set `window.rcoolerConsentTranslations` before the script runs.
Keep the control language and supplied translations aligned with the page.
Give every custom translation bundle a stable `controlsRevision` or set
`data-consent-revision` on the script. Archive that copy with the policy. See the project's regional guide
for source coverage, deployment trust and the limits of browser-only enforcement.

For a script-tag installation and Go backend, see the
[project README](https://github.com/RCooLeR/consent#readme) and
[HTTP integration guide](https://github.com/RCooLeR/consent/blob/main/httpapi/README.md).
