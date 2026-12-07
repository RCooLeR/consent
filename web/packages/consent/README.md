# @rcooler/consent

Framework-independent browser consent controls with explicit adapters for
optional services. Once published, install with `npm install @rcooler/consent`, and serve the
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
be added at any time. The opt-out shows only for visitors with a US profile
(`saleOptOutApplies(config)`). Floating buttons appear only while the page has no
`data-consent-open` element; the `shortcuts: "always" | "never"` option overrides
that. See [footer links](https://github.com/RCooLeR/consent#footer-links).

The controller checks the site, policy version and epoch when restoring a
choice. When `receipt_url` is configured, affirmative choices require a receipt
acknowledgement before optional services activate. Static inline configurations
may omit that endpoint and retain choices locally without a central receipt history.
Denial and withdrawal take effect locally even if recording
fails. When revalidation of a `configURL` fails, optional services stop; a
recorded refusal is kept, while a grant has to be given again. Declared storage
of denied services is cleared; the `storage` and `cookies` options of
`createConsent` replace the browser's own. A service that has already executed
may leave state behind after its element is removed; an adapter can request a
reload on withdrawal. The host must account for third-party data and scripts
outside this library.

Regional HTTP configurations bind choices to the current country/state selection,
policy and resolver version. The controller records browser GPC, combines it with
the server signal and keeps privacy restrictions separately from category consent.
`controller.restrict({sale: true, sharing: true, targeted_advertising: true,
sensitive_data: false})` applies an opt-out and disables optional categories without
renewing previous grants. `decide` preserves these restrictions unless an explicit
third argument changes them; an active GPC signal cannot be cleared that way.

Declare `service.processing` only after reviewing all four uses. Omitting it means
unknown processing, which stays blocked under any privacy restriction. Region and
GPC changes never start trackers automatically. See the project's regional guide
for source coverage, deployment trust and the limits of browser-only enforcement.

For a script-tag installation and Go backend, see the
[project README](https://github.com/RCooLeR/consent#readme) and
[HTTP integration guide](https://github.com/RCooLeR/consent/blob/main/httpapi/README.md).
