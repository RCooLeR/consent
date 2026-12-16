# Vendor tags

Built-in adapters connect Google, Microsoft, social advertising pixels,
analytics tools and replay services, and YouTube and Google Maps embeds. `initializeConsent` registers every declared vendor service.
Vendor behaviour below follows the vendors' documentation as read on 2026-12-05.
It is not legal advice: the operator decides what to declare, which category and
mode to use, and what to tell visitors.

## Policy configuration

A vendor is an ordinary service with a `kind` and an identifier. It appears in
the visitor's inventory, needs host page eligibility in `allowed_services`, and a
change to it needs a new policy version.

| `kind` | Identifier field and format | Allowed `category` |
| --- | --- | --- |
| `ga4` | `measurement_id` `G-[A-Z0-9]{1,32}` | `analytics` |
| `gtm` | `tag_id` `GTM-[A-Z0-9]{4,16}` | `preferences`, `analytics`, `marketing` |
| `google_ads` | `tag_id` `AW-[0-9]{5,20}` | `marketing` |
| `clarity` | `tag_id` `[a-z0-9]{4,32}` (project ID) | `analytics` |
| `uet` | `tag_id` `[0-9]{4,20}` | `marketing` |
| `meta_pixel` | `tag_id` `[0-9]{5,20}` | `marketing` |
| `tiktok_pixel` | `tag_id` `[A-Z0-9]{10,40}` | `marketing` |
| `linkedin_insight` | `tag_id` `[0-9]{3,12}` (partner ID) | `marketing` |
| `pinterest_tag` | `tag_id` `[0-9]{8,20}` (tag ID) | `marketing` |
| `x_pixel` | `tag_id` `[a-z0-9]{4,16}` (pixel ID) | `marketing` |
| `reddit_pixel` | `tag_id` `[at]2_[a-z0-9]{4,24}` (pixel ID) | `marketing` |
| `snapchat_pixel` | `tag_id` lowercase UUID | `marketing` |
| `plausible` | `tag_id` domain name (optional `destination` script URL) | `analytics` |
| `matomo` | `tag_id` `[0-9]{1,10}` (site ID) + required `destination` base URL | `analytics` |
| `umami` | `tag_id` website UUID (optional `destination` script URL) | `analytics` |
| `posthog` | `tag_id` `phc_[A-Za-z0-9_-]{10,80}` (optional `destination` API host) | `analytics` |
| `hotjar` | `tag_id` `[0-9]{4,12}` (site ID) | `analytics` |
| `cloudflare_analytics` | `tag_id` `[0-9a-f]{32}` (beacon token) | `analytics` |
| `youtube`, `google_maps` | none | `preferences`, `analytics`, `marketing` |

Each kind with an identifier may appear once. The formats are bounds chosen by
this library, not vendor specifications.

The optional `vendors` object holds the shared settings:

```json
{
  "mode": "basic",
  "google": {
    "ga4_delivery": "gtm",
    "wait_for_update_ms": 500,
    "ads_data_redaction": true,
    "url_passthrough": false,
    "region_defaults": []
  }
}
```

- `mode` is required in the object; without the object the mode is `basic`.
- `ga4_delivery` (`direct` or `gtm`) is required when both `ga4` and `gtm` are
  declared. `gtm` also needs the container in the `analytics` category.
- `wait_for_update_ms` (0–10000) becomes Google's `wait_for_update`.
- Keep `region_defaults` empty. Legacy advanced policies can still be read.
  The adapters ignore all pre-choice grants and clean denied storage everywhere.

## Basic and advanced mode

| Vendor | `basic` (default) | `advanced` |
| --- | --- | --- |
| GA4, Google Ads, GTM | load after the category grant | load on eligible pages with denied defaults |
| Clarity | loads after the grant | loads with denied signals (Clarity collects without cookies) |
| Microsoft UET | loads after the grant | loads with `ad_storage` denied |
| Other advertising, analytics and replay tags, embeds and generic scripts | load after permission | load after permission |

In advanced mode Google and Microsoft receive requests before any choice. That is
a product and legal decision, so basic is the default. Privacy restrictions
(including Global Privacy Control) and page eligibility still apply in both modes:
every service needs a reviewed `processing` declaration. Unreviewed, sensitive
or separately authorized uses stay off. A custom adapter cannot opt itself
into denied mode.

A loaded vendor script cannot be stopped in place. When its permission,
eligibility or configuration ends, the adapter sends the vendor's denial, declared
storage is cleared and the page reloads. In advanced mode a category refusal only
sends the denial.

## Google

All seven Consent Mode types are set by `gtag('consent','default', …)` before any
Google script or the container is inserted, followed by
`ads_data_redaction` and `url_passthrough`, then a `consent update` for a
returning visitor's stored choice. Every later choice sends another update.
Everything is denied by default except `security_storage`.

| Consent type | Granted when |
| --- | --- |
| `ad_storage`, `ad_user_data`, `ad_personalization` | marketing granted, no sale, sharing or advertising restriction, and the declared Ads destination is permitted, or an eligible marketing container if Ads is absent |
| `analytics_storage` | the GA4 destination is permitted, including its delivering container when applicable, or an authorized analytics container when GA4 is absent |
| `functionality_storage`, `personalization_storage` | a preferences container is permitted |
| `security_storage` | always |

A GA4-only site therefore keeps advertising denied whatever the visitor accepts.
Direct GA4 keeps its earlier rules: one sanitized `page_view`, Google signals and
ad personalization off, and nothing on addresses with a query or fragment. Google
Ads and Tag Manager load on every page the host marks eligible, including
addresses carrying click identifiers; the host decides which those are.

### Tag Manager

With a `gtm` service the layer is `window.dataLayer`; otherwise direct Google
tags use the private `rcoolerConsentLayer`. Do not also put the container snippet
in the theme: the adapter skips loading a container which the page already
includes, and cannot order consent ahead of it. Each state change pushes:

```js
{ event: "rcooler_consent_update",
  rcooler_consent: { decided: true, preferences: false, analytics: true, marketing: false } }
```

The event carries only effective permissions for the container and its
declared destinations. Configure and verify every child separately. An
allowed container cannot authorize a new recipient.

- Google tags read Consent Mode themselves. Give every other tag a trigger on
  `rcooler_consent_update` with a condition on `rcooler_consent.*`, or an
  additional consent check. In basic mode the container loads once its own
  category is granted, so unchecked custom HTML tags would then run.
- With `ga4_delivery: "gtm"` the library never loads gtag.js for GA4. The update
  event carries `rcooler_ga4_measurement_id` and `rcooler_page_location`
  (origin and path only) when both GA4 and its container may run. Both
  fields are null while permission is absent.
- Google advises Tag Manager templates (`setDefaultConsentState`) over on-page
  `gtag` commands, and documents the on-page form used here for sites without a
  template. Do not configure a second consent default inside the container.

## Microsoft

Clarity receives `clarity('consentv2', { ad_Storage, analytics_Storage })` before
its script and after every change. `ad_Storage` is granted only with marketing
permission on a page which also runs `uet`. A refusal in basic mode additionally
sends the erase call `clarity('consent', false)`. Clarity enforces consent signals
for the EEA, UK and Switzerland since 2025-10-31.

UET receives `uetq.push('consent','default',{ad_storage:'denied'})`, then updates,
and is started with `enableAutoConsent: false` and without automatic SPA tracking.
Without a default UET assumes consent in most countries.

## Meta, TikTok and LinkedIn

- Meta: `fbq('consent','grant')` precedes `init` and `PageView`; automatic event
  and metadata collection is off; withdrawal sends `revoke`.
- TikTok: `grantConsent` precedes loading. A refusal sends `revokeConsent`, which
  TikTok documents as also deleting previously collected data for that visitor; a
  configuration failure only sends `holdConsent`.
- LinkedIn offers no consent API: the Insight Tag is only gated.

Pinterest, X, Reddit and Snapchat tags can transmit page and campaign
information. Plausible, Matomo, Umami and Cloudflare can transmit page
information to the configured analytics endpoint. Check PostHog and Hotjar
for interaction capture, masking and recording settings. Exclude sensitive
pages. Revocation removes the inserted scripts, clears declared browser storage
and reloads the page for these vendors. The PostHog adapter also calls
`opt_out_capturing` when provided. Handle previously collected data separately.

No `<noscript>` pixel image is ever emitted.

## Embeds and other vendors

`youtube` frames are always loaded from `youtube-nocookie.com`; this limits
personalization but is not a promise of no storage. `google_maps` accepts
`https://www.google.com/maps/embed` addresses. Both offer **click-to-load**: a
button loads that one frame for the current page view, without granting the
category. When using receipts, the frame waits for an acknowledged version 2
`embed` action. With a legacy endpoint the category controls remain available.
A later refusal, a restriction or a
configuration failure removes it. Vendors without an adapter use the generic
`iframe` and `script` kinds, which require the exact declared `destination`.

Hosts that render markup but no script can write:

```html
<div data-consent-embed="player" data-consent-title="Talk"
     data-consent-src="https://www.youtube.com/embed/VIDEO_ID"></div>
<script type="text/plain" data-consent-service="widget"
        data-consent-src="https://widget.example/widget.js"></script>
```

Both stay inert unless the named service exists, accepts the address and is
permitted.

## Storage declarations and Content Security Policy

Declared cookies and local storage are cleared on denial; cookies declared without
a domain are also expired on parent domains. Declare exact names for your account.
Names confirmed in vendor documentation: Clarity `_clck`, `_clsk`; TikTok
`_ttp`, `ttclid`, `ttcsid_<pixel code>`; LinkedIn first-party `li_fat_id`,
`li_giant`, `ln_or`. For GA4 declare `_ga` and `_ga_<ID without G->`. Check the
current names for Google Ads, UET and Meta in your accounts. Third-party and
HttpOnly cookies cannot be cleared from the page.

A restrictive policy must allow the scripts each adapter inserts:
`www.googletagmanager.com`, `www.clarity.ms`, `bat.bing.com`,
`connect.facebook.net`, `analytics.tiktok.com`, `snap.licdn.com`,
`s.pinimg.com`, `static.ads-twitter.com`, `www.redditstatic.com`, `sc-static.net`,
`plausible.io`, `cloud.umami.is`, the configured Matomo and PostHog hosts,
`static.hotjar.com`, `static.cloudflareinsights.com`, and frames from
`www.youtube-nocookie.com` and `www.google.com`. Collection, image and further
script hosts vary by vendor and region: follow each vendor's current CSP guidance.

## IAB TCF

Not implemented, and not needed for the adapters above. Google requires a
Google-certified consent platform integrated with the IAB Transparency and Consent
Framework from publishers serving personalized ads with **AdSense, Ad Manager or
AdMob** to visitors in the EEA and UK (since January 2024) and Switzerland (since
July 2024); without one they receive limited or non-personalized ads. Strings
must follow TCF v2.3 since 2026-03-01, and IAB Europe published v2.4 in July 2026
with new platform disclosures due on the web from 2026-10-23. The pages read state
no such requirement for Google Ads advertisers or GA4. A site that serves those
publisher ads should use a certified platform rather than extend this library.

## Sources

- Google: [consent mode setup](https://developers.google.com/tag-platform/security/guides/consent),
  [consent mode overview](https://developers.google.com/tag-platform/security/concepts/consent-mode),
  [data layer](https://developers.google.com/tag-platform/tag-manager/datalayer),
  [Analytics data control changes](https://support.google.com/analytics/answer/17016975),
  [publisher consent platform requirement](https://support.google.com/adsense/answer/13554116),
  [Ad Manager TCF](https://support.google.com/admanager/answer/9805023)
- Microsoft: [Clarity consent API v2](https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-consent-api-v2),
  [UET consent mode](https://help.ads.microsoft.com/#apex/ads/en/60119/1),
  [Clarity package](https://www.npmjs.com/package/@microsoft/clarity)
- Meta: [pixel consent](https://developers.facebook.com/docs/meta-pixel/implementation/gdpr),
  [base code](https://developers.facebook.com/docs/meta-pixel/get-started)
- TikTok: [pixel cookie consent mode](https://business-api.tiktok.com/portal/docs/pixel-cookie-consent-mode/v1.3)
- LinkedIn: [Insight Tag code](https://learn.microsoft.com/en-us/linkedin/marketing/conversions/deduplication),
  [cookie table](https://www.linkedin.com/legal/l/cookie-table)
- [YouTube privacy-enhanced mode](https://support.google.com/youtube/answer/171780),
  [Maps Embed API](https://developers.google.com/maps/documentation/embed/embedding-map)
- [IAB Europe TCF](https://iabeurope.eu/transparency-consent-framework/)
