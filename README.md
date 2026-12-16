# Consent

Consent is an embeddable consent preferences library for Go hosts, browser
applications, and React administration interfaces. It provides a visitor UI,
explicit service adapters, receipt handling, and policy validation. The host owns
its policy, persistence, administration, and integration with optional services.

## Try the Go example

With Go 1.27.4 installed, run `go run ./examples/go` and open
<http://localhost:8080>. This example stores receipts in memory and loses them
on restart. It is for local demonstration, not a production server. The Go
module embeds the generated browser assets, so Go consumers do not need Node.

## Integrate

1. Implement a durable `consent.ReceiptStore` and a `consent.ConfigProvider`,
   and mount `httpapi.New` on the same origin as the site. See the
   [HTTP integration guide](httpapi/README.md) for the transaction contract,
   routes, security checks, and operational responsibilities.
2. Serve `browser.Assets()` and include the stylesheet and script as shown in
   [the Go example](examples/go/main.go), or use the
   [browser package](web/packages/consent/README.md) directly. Configure page
   eligibility through `allowed_services`. Declared
   [vendor tags](docs/vendors.md) (Google Analytics, Ads and Tag Manager,
   Microsoft Clarity and Advertising, Meta, TikTok, LinkedIn) are connected by
   the built-in adapters; register every other optional service.
3. Optionally use the [React settings editor](web/packages/consent-react/README.md)
   in a host administration interface. The host must authenticate administrators,
   validate and save changes, and update policy versions.

When a receipt endpoint is configured, an affirmative choice activates registered,
eligible services only after receipt acknowledgement. Static sites may omit that
endpoint and keep choices locally, without a central receipt history. Denial and
withdrawal take effect locally immediately. Choices
are scoped to the site, policy version, and installation epoch; update the epoch
after a restore or reset. Registration is explicit: the library cannot block
scripts or embeds already loaded independently by the host. Removing an element
cannot undo code that has already run or remove third-party data; adapters may
require a page reload on withdrawal.

Hosts are responsible for privacy notices, applicable requirements, durable
storage, retention and deletion, backup lifecycle, and deployment security.
This project does not certify legal compliance.

## Remembering a choice

Each browser profile stores the latest decision in local storage for the site's
origin, site identifier and installation epoch. Normal restarts do not renew or
discard it. A failed policy check pauses services and leaves the decision intact.
An interrupted save resumes with the same event ID. Clearing site data, using a
private window or moving to another browser or origin can leave no local record.

For sites that can keep the choice until it changes, set
`remember_until_change: true` in a **new policy version**. In Go use
`RememberUntilChange: true`. The examples enable this mode. An earlier server
expiry, a new policy or installation, or a different trusted regional selection
can still end a grant. A refusal survives a change of location. Existing timed
policies keep their configured lifetime. Before using open-ended choices check
the required renewal interval and implement [evidence retention](httpapi/README.md#store-and-operations).

Every registered service needs an explicit, reviewed `processing` declaration.
Missing declarations, sensitive uses and `requires_authorization: true` stay
blocked even on Accept all. Classify services before upgrading. Keep prohibited
uses out of the page and account pipelines. Supply an independent workflow for
separate permissions, guardianship and rights requests where relevant.

## Footer links

Mark elements in the page's own markup, such as a footer navigation, and the
library connects them:

```html
<nav aria-label="Privacy">
  <a href="/privacy" data-consent-open>Privacy preferences</a>
  <a href="/privacy" data-consent-opt-out>
    Do not sell or share my personal information
  </a>
</nav>
```

- `data-consent-open` opens the preferences dialog. Focus returns to the element
  when the dialog closes.
- `data-consent-opt-out` opts out of sale, sharing and targeted advertising in one
  step. Unrelated choices keep their original expiry. See
  [when the control appears](docs/regional-consent.md#where-the-opt-out-link-appears).
- Links and other elements get `role="button"` and a button's keyboard behaviour.
  A modified click still follows a link.
- The library manages the `hidden` attribute on these elements, so each shows
  only while it can act. Give both links a working destination without JavaScript.
- Until the library has loaded its configuration, a link keeps its `href`.
- The library does not change your text; write it in the page's language.

Each floating shortcut gives way independently to its equivalent page link.
To override automatic placement, set `data-consent-shortcuts="always"` or
`"never"` on the script tag, or the `shortcuts` option in the package. With
`never`, the page must offer its own way back to the preferences.

## Regional privacy controls

The regional catalogue selects country and US state profiles from trusted coarse
host information. Missing or untrusted location retains the strict opt-in default.
Profiles can supply regional notices and rights-request links; operator-selected
applicability adds to detected profiles. All optional services still require consent;
the [advanced vendor mode](docs/vendors.md#basic-and-advanced-mode) is an explicit
operator choice to load Google and Microsoft tags with denied signals earlier.

Browser Global Privacy Control and `Sec-GPC` apply sale, sharing and targeted
advertising restrictions. Visitors can also limit sensitive-data processing.
Privacy restrictions apply across categories. A signal or one-step opt-out never
renews a grant. Removing GPC cannot restart suppressed marketing. To lift a
restriction, use preferences and confirm the change separately.

See [regional consent](docs/regional-consent.md) for supported profiles, source
coverage and operational limits, and the [HTTP guide](httpapi/README.md#regional-selection-and-privacy-signals)
for trusted proxy configuration. Geolocation requires a host resolver or a
configured trusted proxy; the library does not send visitor IPs to a lookup service.
The source matrix has not been reviewed by legal counsel and is not a worldwide
compliance certification.

## Development

Use Go 1.27.4, Node 26.13.1 and npm 11.21.3. From `web`, run `npm ci`,
`npm run verify`, and `npx playwright install --with-deps chromium firefox webkit`
followed by `npm run test:browser`. From the repository root, run `go vet ./...`
and `go test ./...`. `npm run build` regenerates the tracked `browser/dist`
assets as well as the npm package outputs; commit matching assets with source
changes. Browser tests use local fixtures rather than live providers.

Licensed under the [MIT License](LICENSE).
