# Embedding the consent backend

The host supplies its current public configuration and a durable receipt store.
The library does not create an administration surface, database connection, or
authentication system. `memorystore` is for local demonstrations and tests only.

```go
handler, err := httpapi.New(httpapi.Options{
    Origin: "https://example.com",
    ConfigProvider: consent.ConfigProviderFunc(func(ctx context.Context) (consent.Config, error) {
        return host.CurrentConsentConfig(ctx)
    }),
    Store: host.ConsentReceiptStore(),
})
if err != nil {
    return err
}
mux.Handle("/consent/", handler)
mux.Handle("/consent/assets/", http.StripPrefix("/consent/assets", browser.Assets()))
```

`ConfigProvider.CurrentConfig` returns site policy and page-specific
`allowed_services`. Eligibility belongs to the host: a visitor's analytics choice
does not make a private page eligible for analytics. Pass host request information
through a private context key when the provider needs it. Do not place visited URLs
or raw client headers in receipts.

The provider returns a validated policy even when consent is disabled. Constructed
Go policies set `ExpiresAfterDays` and `RetentionDays` explicitly. `DecodePolicy`
defaults omitted JSON fields to 180 and 365 days respectively; those values are
product defaults. Policy version is a positive JavaScript-safe integer. The host
increments it for material policy changes and changes `Epoch` after a restore or
reset. Reusing a version for different policy content violates the store contract.

Receipt retention must cover the whole timed choice. For an approved
until-change policy set `RememberUntilChange` and keep the numeric fields
valid for compatibility. Use `Policy.ChoiceExpiry(decidedAt)` to implement
the default acknowledgement bound. The year 9999 denotes no scheduled
renewal. A host can always acknowledge an earlier expiry.

## HTTP protocol

`GET /consent/config` returns the public `consent.Config` directly. A zero recheck
interval defaults to 10 seconds; a missing receipt URL defaults to
`/consent/receipts`. Set `ConfigPath` and `ReceiptsPath` together with the host routes
when mounting elsewhere. An explicitly supplied receipt URL must equal the
configured receipt route. Both endpoints respond with `Cache-Control: no-store`.

`POST /consent/receipts` requires `Content-Type: application/json` and the exact
configured `Origin`, including its port. `Sec-Fetch-Site`, if present, must be
`same-origin`. No CORS permission is granted. This prevents cross-site browser
submissions; it does not authenticate a person or prevent arbitrary HTTP clients
from reporting choices. `CheckCSRF` optionally applies additional host checks.

Build the submission from the latest configuration; the opaque region selection
must be echoed unchanged. For example, in JavaScript:

```js
const submission = {
  "event_id": crypto.randomUUID(),
  "site": config.policy.site,
  "epoch": config.policy.epoch,
  "policy_version": config.policy.version,
  "locale": "en",
  "choices": {"preferences": false, "analytics": true, "marketing": false},
  "decided_at": new Date().toISOString(),
  "sequence": Date.now(),
  "region": config.region,
  "privacy_signals": {"gpc": config.privacy_signals.gpc || navigator.globalPrivacyControl === true},
  "restrictions": {"sale": false, "sharing": false, "targeted_advertising": false, "sensitive_data": false}
};
if (submission.privacy_signals.gpc) {
  submission.restrictions.sale = true;
  submission.restrictions.sharing = true;
  submission.restrictions.targeted_advertising = true;
}
```

`previous_receipt_id` is optional. IDs contain 1–128 ASCII letters, digits,
underscores or hyphens. Every category boolean is required. The locale must have a
notice in the current policy. Decisions may be at most 24 hours old or five minutes
ahead of the configurable server clock. The request body is limited to 16 KiB;
unknown fields, duplicate keys, null values and trailing JSON are rejected.

Success returns HTTP 200 with exactly `receipt_id`, `event_id`, `received_at` and
`expires_at`. Times are RFC 3339 strings. The browser respects the earlier of
the server expiry and the policy's `ChoiceExpiry` bound. Only timed policies
add `expires_after_days` to the decision time. Receipt retention must never
extend a visitor's choice. An identical retry within the submission window returns
the original acknowledgement. A changed submission using the same event ID
returns HTTP 409.

Errors contain `{"error":"code"}`. Codes include `invalid_submission` (400),
`invalid_origin` (403), `method_not_allowed` (405), `stale_policy` or `conflict`
(409), `invalid_content_type` (415), `rate_limited` (429), and `unavailable` (503).
Invalid or stale choices never reach successful persistence. The browser must
await successful persistence before enabling an optional service. Rejection and
withdrawal take effect locally even when recording fails.

A configuration with `receipt_version: 2` supports `evidence`. Its `action` is
`accept`, `reject`, `preferences`, `opt_out`, `confirm`, `privacy_signal` or
`embed`. The `notices` map records the displayed language for `base` and
each applicable supplement. `controls` identifies the controls language.
`controls_revision` identifies the host copy or built-in revision. Preserve
the exact translation bundle alongside its revision. `descriptions` names
localized service variants. `channel` distinguishes browser, embed and signal.
An `embed` action supplies `service_id` with all category bits false. Check
the named service against page eligibility and restrictions before issuing
this scoped acknowledgement. Never treat an embed as a general withdrawal
or an opt-out event as a new category permission. Keep the server and
browser assets in step. Older strict clients reject unfamiliar config keys.

## Store and operations

For until-change policies retain evidence while the policy remains active.
The example store keeps records for at least the configured retention duration
and only purges them after policy replacement. Agree a retirement and deletion
schedule before enabling this mode. Anonymous previous receipt IDs cannot
authorize erasure of somebody else's evidence.

When a user is known, propagate their latest applicable restrictions to the
account, queued jobs, advertising recipients and other processors. A durable
store can write a downstream work item atomically with the receipt, keyed by
the same event ID. Deduplicate delivery and process withdrawals before grants.
A browser acknowledgement alone cannot prove downstream completion.
Use `Config.ServiceAllowed` with trusted eligibility and the active decision
for server-side gates. Enforce any age or role limits separately.

`ReceiptStore.Record` must compare the supplied policy against the currently
active policy inside the same transaction that deduplicates the event and stores
the receipt and immutable policy snapshot. The deduplication key includes site,
epoch and event ID. Return `consent.ErrStalePolicy` if configuration changed during
the request; return `consent.ErrConflict` if an event ID was reused with different
content. Do not return success until the receipt is durable. A stale affirmative
response must never override a newer browser denial.

The host schedules retention deletion using the policy's retention duration,
removes snapshots only when no retained receipt references them, and manages
backup retention. The library does not start background tasks. Receipts report
choices and do not authorize other APIs or establish visitor identity.

The default limiter shares a single bucket across configuration reads and
receipt writes for each handler. It allows 20 requests per second with a burst
of 100 and stores no IP addresses. Configure `NewLimiter` or supply `RateLimiter`
to accommodate both saves and polls from each open page every
`recheck_after_seconds`. A failed poll pauses optional services and keeps the
choice for the next successful check. An interrupted submission retries with
its original event ID and decision time. After 24 hours a fresh submission
may be needed. A local withdrawal remains in force during the outage.
The host also owns transport security, timeouts, administration authorization
and database lifecycle.

`browser.Assets()` serves the generated script and stylesheet without a Node
runtime. The stable filenames revalidate against content tags. Hosts can
fingerprint those assets and apply immutable caching. Run the complete local example with
`go run ./examples/go`, then open `http://localhost:8080`.

## Regional selection and privacy signals

`Policy.Regional` optionally enables the built-in, versioned regional catalogue.
Set `RulesVersion` to `consent.RegionalRulesVersion` and supply a non-nil
`ApplicableProfiles` list, which may be empty. Operator applicability adds to the
detected profiles. Every profile requires optional-service opt-in; a profile never
starts trackers or relaxes the global fallback. Catalogue coverage is separate
from legal review. Refer to the versioned regional-source documentation when
configuring notices and rights links.

`Options.RegionResolver` supplies trusted coarse country/subdivision information.
Use uppercase country codes and full subdivisions such as `US-CA` or `CA-QC`.
Unknown, unsupported, malformed, or untrusted input selects `global-strict` and
removes location codes. No resolver means unknown location. The library makes no
external IP lookups and never requests browser geolocation. `ResolutionVersion`
binds changes to a host's resolution/trust configuration into the selection.

`TrustedProxyRegionResolver` accepts an explicit immediate-peer CIDR allowlist
and header names. Its defaults are `X-Pressprout-Country` and
`X-Pressprout-Subdivision`; no peers are trusted by default. The proxy must strip
visitor-supplied values before setting these headers. Duplicate or malformed
values use the strict fallback. Forwarded-for headers do not establish trust.
The default resolution version is a hash of the configured trust parameters.

The HTTP configuration includes `region` and `privacy_signals`. New submissions
echo the complete `region` selection, include `privacy_signals: {"gpc": false}`
or true, and include all four restriction booleans:

```json
{"sale": false, "sharing": false, "targeted_advertising": false, "sensitive_data": false}
```

The selection fingerprint binds the entire immutable policy, selected profile,
additional applicability, coarse source and resolution version. Revalidation and
receipt POST independently resolve the current request. A changed selection
returns `stale_region` (409). A store adapter must call
`consent.ValidateRequestPrivacy(ctx, lockedPolicy, submission)` inside its
transaction before returning an existing acknowledgement or appending a receipt.
`WithRequestPrivacy` and `RequestPrivacyFromContext` carry trusted request data
without changing the `ReceiptStore.Record` interface. Never populate this context
from the submission or untrusted request headers.

`Sec-GPC: 1` and a browser-reported GPC true combine by logical OR. An asserted
signal requires sale, sharing and targeted-advertising restrictions to be true;
a contradictory report returns `privacy_signals_changed` (409) for revalidation.
GPC does not imply a sensitive-data assertion. Category choices and independent
restrictions are both recorded. `Service.processing` declares the same four
booleans. Missing declarations, sensitive data and `requires_authorization`
block activation even after a category grant. Every other declared use is
blocked when its matching restriction is active. GPC always blocks marketing. Necessary services cannot declare restricted
processing. `consent.ServiceAllowed` applies these conditions to a service and
explicit category choices. Use `Config.ServiceAllowed` to include page
eligibility, regional exclusions and server privacy signals.

Historical nil-regional policies and receipts retain their original JSON shape.
Legacy local-only inline configurations remain supported. Newly served HTTP
configurations always carry regional context, including strict unknown fallback,
so old saved grants must be revalidated before reuse. Policy snapshots retain all
regional notice variants; receipts retain the selected coarse provenance and
restriction flags without IP addresses or precise location.
