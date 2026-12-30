# Website Analytics and security monitoring

Traffic Verification counts public page requests automatically and offers optional detailed monitoring through the footer privacy settings. It uses the application's existing Node HTTP server and MongoDB connection. Use Store Manager → Analytics. New detailed activity appears in **Website activity (opt-in)**. The existing snapshot remains available under **Earlier website activity** with its historical dates and CSV. The older Store Manager reports link is still available. Visitor identities in the earlier and current datasets cannot be matched reliably.

## Configuration

| Variable | Value |
| --- | --- |
| `TRAFFIC_MONITOR_ENABLED` | Set to `true` only after configuring and approving the deployment. Defaults to off. |
| `TRAFFIC_ORIGIN` | Exact public origin, for example `https://musicbusinessarena.com`. Local HTTP is supported for `localhost` and `127.0.0.1`. |
| `TRAFFIC_SIGNING_SECRET` | Stable secret of at least 32 characters. Generate a strong random value such as with `openssl rand -hex 32`. Rotation invalidates cookies and signed links and changes the keyed IP and click identifiers. |
| Store Manager credentials | The existing Store Manager session authorizes both the main console and analytics. The legacy standalone traffic password does not grant access to the integrated reports. |
| `MONGODB_URI`, `MONGODB_DB_NAME` | Existing MongoDB settings. Test with a separate database and permissions that allow index creation. |
| `TRAFFIC_TRUSTED_PROXY_CIDRS` | Comma-separated addresses or CIDRs of **verified** proxy hops. Overrides the verified Render configuration below. Other deployments default to direct connections. |
| `TRAFFIC_RETENTION_DAYS` | Default 90. Accepts 1 to 365. Expiration applies to new or updated records. |
| `SECURITY_RETENTION_DAYS` | Security log retention. Defaults to 90 days and accepts 7 to 365. |
| `SECURITY_RATE_LIMIT_ENABLED` | Defaults to true. Set to `false` to observe without blocking if validating proxy configuration. |
| `STRIPE_BEAT_WEBHOOK_SECRET` | Signing secret for the existing `/api/beats/webhook`. Set it on Render and configure the matching Stripe endpoint in the correct account and mode. |
| `TRAFFIC_AGGREGATE_ENABLED` | Defaults to on when the monitor is enabled. Set to `false` to disable anonymous page-request counts. |
| `TRAFFIC_COUNTRY_EDGE_SECRET` | Optional independent random secret of at least 32 characters for authenticating the edge that supplies the country. |
| `TRAFFIC_SUSPICIOUS_THRESHOLD` | Default 30. Accepts 20 to 79. |
| `TRAFFIC_BOT_THRESHOLD` | Default 75, adjusted upward if necessary. Accepts 60 to 100 and must exceed the suspicious threshold. |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Public widget key and server-only validation secret. Both are required for verification. |
| `IPINFO_TOKEN`, `IPINFO_MODE` | Optional IPinfo token. `lite` is the default. `plus` is for an already approved Plus entitlement. |

### Trusted proxies

On the `musicbusinessarena` Render service, the default ingress allowlist covers the observed rotating private peers in the 10.24–10.31 address block (`10.24.0.0/13`). This is an application-specific range inferred from live observations. Render does not publish it as a fixed ingress allocation. Use `TRAFFIC_TRUSTED_PROXY_CIDRS` to replace it if the service topology changes.

The TCP peer must match the allowlist. The rightmost forwarding hop must be in the published Cloudflare proxy ranges, and the address immediately before it must match `CF-Connecting-IP`. A Cloudflare request ID is also required as a consistency check. The app ignores earlier forwarding entries and `True-Client-IP`. With no validated chain, public IP and location are left blank. These checks protect against public callers supplying client-IP headers. Keep private workspace services trusted because private traffic can bypass Cloudflare. [Render ingress](https://render.com/articles/host-pocketbase-on-render) · [Render private network](https://render.com/docs/private-network) · [Cloudflare IP ranges](https://www.cloudflare.com/ips/)

Verified Cloudflare country codes feed security logs, aggregate coverage and opted-in analytics without an added service. City, region and network provider still use the existing optional geolocation configuration. Public IP is used in memory and masked for reports. The security network reference rotates daily.

### Cloudflare Turnstile

1. In Cloudflare Turnstile, create a free widget with **Non-Interactive** mode. Use **Invisible** if you prefer verification without a visible widget and update the privacy disclosure as appropriate. Allow the exact staging or production hostname.
2. Put the keys in the hosting environment. The browser receives only the site key after consent. Use a hostname-bound staging widget for end-to-end tests.
3. The backend calls Siteverify and checks success, hostname, action `mba_traffic`, session-bound custom data and token age. A short-lived unique MongoDB token digest prevents replay. Turnstile failure or unavailability affects the report only. [Cloudflare Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) · [Widget modes](https://developers.cloudflare.com/turnstile/concepts/widget/)

### Country in automatic counts

For a Cloudflare-proxied site, enable IP Geolocation and configure a request-header transform that **sets** `X-MBA-Country-Proof` to the same strong secret as `TRAFFIC_COUNTRY_EDGE_SECRET`. Apply it to the site's hostname and overwrite any incoming value. Use a secret dedicated to this purpose. The server checks it before accepting `CF-IPCountry`. Keep the secret out of public responses and logs. With no authenticated country, the dashboard shows Unknown. [Cloudflare IP geolocation](https://developers.cloudflare.com/network/ip-geolocation/)

### IPinfo

Use a free Lite token for country and ASN organization. Leave the token blank to run without IP intelligence. Use `plus` only if you have explicitly approved and obtained the relevant entitlement. That tier can return region, city, ASN network type, mobile, hosting and VPN/proxy/Tor indicators where available. The app submits a visitor IP to IPinfo only for opted-in monitoring. The separate MongoDB cache uses a keyed digest and caches successful lookups for one day and failures for five minutes. The provider response is reduced to the fields used in the report. [IPinfo Lite](https://ipinfo.io/developers/lite-api) · [IPinfo Plus](https://ipinfo.io/developers/plus-api)

## Deployment and administrator access

1. Run `npm run check`, `npm run build` and `npm run test:traffic`.
2. Use a separate Render staging service or run locally with a staging MongoDB database. Enter configuration through secret environment variables. The existing `npm start` command starts the feature.
3. Verify staging with the checks below. Check that artist pages, paid-download pages, checkout start and existing analytics still behave as expected.
4. After production approval, set the environment variables in the target Render service and deploy the reviewed revision. A linked branch can auto-deploy on push, so keep the code off that branch until approval. [Render web services](https://render.com/docs/web-services)
5. Sign in to Store Manager and open **Website Analytics**. Check Website activity, Earlier website activity, Conversions & revenue, and Security & audit logs. Confirm that their data and CSV endpoints require the Store Manager session.

To disable new collection while allowing already-issued streaming links to work until expiry, set `TRAFFIC_MONITOR_ENABLED=false` and leave the origin and signing secret configured.

## Database and retention

The feature creates the following collections and indexes lazily. It requires no migration of the existing `siteStore` document and does not write traffic data into it.

| Collection | Record and lifecycle |
| --- | --- |
| `trafficSessions` | Signed visitor/session IDs, landing source and campaign, pseudonymized ad click IDs, device and user agent, keyed IP, network and verification, aggregate behavior, and latest risk snapshot. TTL by `expiresAt`, plus source/campaign/start index. |
| `trafficVisits` | One server-generated document ID per recorded page response, landing indicator, public artist and song when resolved, timestamp, and maximum per-page behavior counters. TTL plus time and session/time indexes. |
| `trafficOutbound` | Signed release/platform context, click and redirect flags, verification and risk snapshots, and a repetition indicator. The unique document ID merges browser and server observations of one activation. TTL plus time, session/time, and session/song/platform/time indexes. |
| `trafficVisitors` | Pseudonymous first-touch profile and first recorded session. TTL refreshed by consented page activity. |
| `trafficActivity` | Opted-in site activity and server-observed checkout and download events. TTL with date and visitor/time indexes. |
| `securityAuditEvents` | Selected security and account events, status, timestamp, route label, masked public address and alert. Separate TTL and date/kind indexes. |
| `trafficNetworkCache` | Normalized IPinfo result, keyed by an IP digest. TTL by lookup validity. |
| `trafficTurnstileTokens` | Unique token digest with 10-minute TTL. |
| `trafficCoverage` | Anonymous counts by UTC date, broad source and available country, TTL and date index. |
| `trafficCampaignReports` | Administrator-entered UTC daily figures keyed by date, source and campaign. Date/source/campaign index. These aggregate business records are kept until an administrator removes them through an approved database workflow. |

MongoDB TTL cleanup is asynchronous. Verify array and index creation permissions on staging. The monitor never writes raw IPs or raw ad click identifiers to these collections. Existing analytics, infrastructure logs, and third-party retention are governed separately. If Store Manager overrides the Privacy Policy content, add the optional monitoring disclosure to the saved policy before activation.

## How to run a comparison

Tag each ad link with a distinct `utm_source`, `utm_medium` and stable `utm_id`. Example path:

```text
/listen/focuzman/easy?utm_source=instagram&utm_medium=paid_social&utm_id=ig-easy-2026
```

Meta's `fbclid` alone does not establish placement or ad status. Explicit tags distinguish Facebook Ads and Instagram Ads. The monitor recognizes Google Ads click identifiers and separates organic search, Direct and other sources.

Enter daily figures in the dashboard or import a JSON array. An import of the same UTC date, source and campaign updates that day's figures.

```json
[
  {
    "date": "2026-12-06",
    "source": "Instagram Ads",
    "campaign": "ig-easy-2026",
    "currency": "USD",
    "countries": ["US", "GB"],
    "spend": 25,
    "impressions": 1200,
    "reportedClicks": 75,
    "reportedVisits": 60
  }
]
```

Comparisons match UTC date, source and campaign. Cost per visitor uses unique landing visitors. The discrepancy subtracts recorded landing visits from reported link clicks. Unknown geolocation is listed separately from known traffic outside target countries. Campaign comparisons apply date, source and campaign filters. Activity reports also support country, classification, artist, song and platform. Platform filtering selects outbound records and can produce zero page visits. CSV includes matching event rows, and a date range containing more than 100,000 events must be narrowed.

## Test plan and interpretation

- Use a clean desktop browser and a mobile browser on staging. Load a tagged song page, allow monitoring, scroll and click a supported streaming link. Confirm the country if IPinfo is configured, the original source, the campaign, and one activity row with both browser and redirect observations. Return and click again. Confirm a separate activation.
- Verify direct streaming links work before consent, after declining, with the monitor off and during a staging provider outage. Test Global Privacy Control and opt-out. With the visit cookie already present, a JavaScript-disabled request can still be counted on the server.
- Use a local test copy with automation indicators and a WebDriver test session. Confirm that two corroborating signal groups can produce Likely Bot and that a short visit, VPN flag or failed Turnstile check alone cannot. Do not send synthetic traffic to production analytics.
- Confirm unauthorized administrator API calls and cross-origin writes fail. Verify duplicate requests and repeated clicks, provider outages, and export via staging. Compare database record counts with the dashboard and confirm checkout and download separately with Stripe test mode.
- Risk weights are implemented in `traffic-model.js`. Server automation, rapid requests, browser automation markers, and network indicators add risk. Valid Turnstile and engagement reduce it. Two independent signal groups and automation or a request burst are required for Likely Bot. Low-risk sessions without a successful check remain Unverified. Visit views use the session's current evidence; outbound events retain the evidence captured when first recorded.
- Consent and ad blockers limit visibility. Some bots can spoof multiple signals or pass challenges; some legitimate visitors use unusual networks. Server-side redirects are evidence of a navigation request. They cannot confirm that the destination loaded, that someone listened, or that a stream was counted. Each automated test uses fixtures or stand-ins; validate real widget responses, database indexes, and proxy behavior on staging.
- Hashed IDs are pseudonymous, not anonymous. Rate limits are per running instance and can affect shared networks during peaks. An unsupported, expired, or not-yet-prepared link uses the original link in the page when possible, so it might only appear in legacy analytics. The new module cannot track off-site clicks inside third-party player frames. Report discrepancies can reflect consent coverage, missing tags, redirect blockers, provider data gaps, or different reporting windows.


## Attribution, security and payments

- The first recorded landing remains available across later sessions while the visitor profile is retained. Session attribution follows the latest evidenced arrival. An untagged internal page keeps the session’s source. An untagged arrival without a referrer is shown as Source unavailable. Browser privacy settings and app redirects can remove those signals.
- Source and quality are independent. Known automation user agents appear as likely bots. Other labels use the available verification and behavior signals. Customer reports omit known internal traffic and likely bots. Visitor counts represent distinct browser IDs.
- With a trusted edge, send optional location headers `X-MBA-Geo-Region` and `X-MBA-Geo-City` alongside the country proof. Strip or overwrite all three geolocation headers and overwrite the proof at the edge. This can supply city and region without adding a paid lookup. Otherwise those fields depend on the enabled IPinfo entitlement.
- Public page requests are recorded under **Security & audit logs** independently of optional analytics. Records use the resolved page type, masked public IP and a keyed network reference that changes each UTC day. A reference identifies a network address for the day and may be shared by multiple people. Alerts appear in the same report. Request counters are per running app instance and reset on restart. Sign-in requests with a known public IP are limited to 20 per endpoint per 15 minutes and monitored download requests to 120 per minute. Shared networks can share a limit. The scope is selected application routes and denied requests, not a complete network access log.
- Sales use existing Stripe-confirmed transaction records and group gross amounts by currency. Support is tallied separately. Earlier transactions retain whichever fields were originally captured. Campaign details depend on monitoring consent and a still-retained originating session. Stripe checkout IDs and payment details are excluded from CSV.
- Register the existing endpoint for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, and `checkout.session.expired`. Verify signed test-mode delivery on staging and that a replay leaves the sale count unchanged. Test-card transactions belong in Stripe test mode. [Stripe Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment)

## Restricted IP evidence

The feature defaults to off. The service owner must document the investigation purpose, permitted scope, retention and authorized named Store Manager accounts before enabling it. Collection is limited to verified public IPs tied to public page requests, authentication, access denial, rate limit, download, alert or account and admin events. Ordinary reports and CSV exports remain masked. Earlier records cannot be reconstructed.

Use the existing MongoDB deployment. Give a dedicated application database user only `find`, `insert` and `createIndex` on `securityIpEvidence` and `securityIpAccessAudit` in `mbaSecurityEvidence`. Have the provisioning administrator create the two collections first. Do not grant update, remove, drop or collMod to this user. Scope the main application database user to its existing application database so it has no privileges on the evidence database. Confirm those grants in Atlas before enabling. MongoDB TTL removes expired rows using `expiresAt`. [Atlas custom roles](https://www.mongodb.com/docs/atlas/security-add-mongodb-roles/) · [MongoDB TTL](https://www.mongodb.com/docs/manual/tutorial/expire-data/)

Set the following in Render:

| Variable | Purpose |
| --- | --- |
| `SECURITY_EVIDENCE_ENABLED` | Set to `true` after the privacy, access and retention review. |
| `SECURITY_EVIDENCE_MONGODB_URI` | Secret TLS connection string for the dedicated MongoDB user. |
| `SECURITY_EVIDENCE_MONGODB_DB` | Defaults to `mbaSecurityEvidence`, separate from the application database. |
| `SECURITY_EVIDENCE_KEYS` | JSON mapping key IDs to independent random 32-byte keys encoded as 64 hex characters. Keep in Render secrets outside MongoDB. |
| `SECURITY_EVIDENCE_KEY_ID` | Active write key, default `v1`. Keep old keys until their evidence and audit records expire. |
| `SECURITY_EVIDENCE_ADMIN_IDS` | Comma-separated named Store Manager account IDs approved for investigation. The shared legacy credentials do not authorize disclosure. A shared session can verify the allowlisted owner account in place. |
| `SECURITY_RETENTION_DAYS` | Existing 7–365 day setting, default 90. Changes apply to new records. |

Authorized investigators open Security & audit logs and expand Restricted IP investigation. Enter an approved case reference, UTC date, network reference, and the current named account password. A shared session can stay open and enter the allowlisted owner’s separate password for each disclosure. The audit records the verified owner as the actor. Use a case reference without personal information. Each disclosure attempt that reaches decryption first writes a durable append-only audit row with the investigator, case, lookup criteria and matching evidence IDs. A failed audit write blocks disclosure. Exports are subject to the same audit and authorization checks. Handle downloaded CSVs under the case's access and retention rules.

AES-256-GCM protects each address and authenticates the linked record metadata. Separate restricted database grants protect the evidence and access history from application-level modification or deletion. Database owners can still administer the database. A privileged deletion cannot be detected from the remaining rows alone, and this storage is not an immutable archive or legal-hold system. For an authorized preservation request, make a controlled case export before expiry and record its custody and disposal separately.

Before enabling production, verify in an isolated test that the dedicated user can insert and read evidence but cannot update or remove it. Confirm with a named authorized account that reauthentication, reveal, export and corresponding audit rows work. Verify that other managers cannot access the endpoint and ordinary CSVs remain masked.
