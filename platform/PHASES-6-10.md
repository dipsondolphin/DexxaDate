# Phases 6–10 engineering delivery

Historical delivery report. The later [Phase 11](PHASE-11.md) deployed these services as an isolated LAN preview on 6 December; provider activation, data cutover and public launch remain pending. Read [the current handoff](../docs/PROJECT-HANDOFF.md) and [recorded evidence](../docs/evidence/2026-12-06/README.md) first. The original local-only statements below describe this phase's delivery time.

This update adds the contact, photo, age and ID verification backend, optional international payment adapters, and a Next.js member portal with React Native purchase and verification screens. These changes are **local source code, not an activated production release**. Existing LAN services were not replaced. All new provider flags default to off.

## What is implemented

| Phase | Delivered | Activation still requires |
| --- | --- | --- |
| 6 | Termii and WhatsApp Cloud delivery, ordered channel fallback, six-digit HMAC proofs, expiry, five attempts, single-use redemption, phone/IP/device/member quotas and cooldown ladder; existing account-email confirmation is reused | Approved messaging channels, real delivery tests, trusted proxy setup, email sender; operator-maintained disposable-domain list |
| 7 | Server-created AWS liveness sessions; server-fetched results; comparison against 3–10 approved, owned photos; DB thresholds; age-range review; KMS/private bucket validation; bounded image reads; immediate tracked-image cleanup with retries; one-day lifecycle backstop; optional consented face deduplication; consent withdrawal | AWS account/region, IAM roles, private bucket/KMS/Cognito pool, approved privacy notice and thresholds, physical-device capture tests |
| 8 | Dojah NIN and opt-in BVN+selfie checks; Smile v3 Biometric KYC token/callback flow; Sumsub applicants/tokens, HMAC and server-side applicant reconciliation; DB country routing, guarded failover; estimated cost reservations under budget locks; minimal stored outcomes and duplicate-document digests | Approved provider accounts, country/document coverage, real sandbox callbacks, rate cards, budgets and ID-result acceptance |
| 9 | Feature-flagged Stripe Checkout and Paddle transaction adapters, signed webhook ingestion into the shared outbox, shared subscriptions/credits, provider-managed renewals and cancellation; migration plan below | Merchant eligibility, catalogue mappings, approved checkout domains, real refund/dispute/renewal scenarios; no live routes enabled |
| 10 | Next.js sign-in/MFA, contact/camera/ID/membership/review screens; HttpOnly session cookies and CSRF checks; native RevenueCat purchase/restore screens; one-use encrypted camera handoff; separate live badges; capped fraud signals, review queue and spend report; request IDs, sanitized logs, health/readiness and staff metrics | Public HTTPS, Cognito and provider SDK acceptance, mobile store products, native QA and signed builds, integration into release deployment |

The existing Expo/native React Native project was extended. It was not replaced by a separate React Native CLI project. Android packaging remains last, as requested.

## Files

```text
platform/
  prisma/trust.prisma
  prisma/migrations/202612060005_contacts/ … /202612060009_pending_indexes/
  src/contacts.ts, contacts.controller.ts
  src/aws-face.ts, photo-verification.ts, verification-costs.ts
  src/identity-provider.ts, identity-adapters.ts, identity-verification.ts
  src/trust-policy.ts, trust-service.ts, trust.controller.ts, trust-worker.ts
  src/camera-tickets.ts, observability.ts
  src/stripe.ts, paddle.ts
  src/main.ts, payment-provider.ts, checkout*.ts, billing-events*.ts, provider-router.ts
  scripts/configure-trust.mjs
  tests/trust*.cjs, new-providers.test.cjs, managed-billing.integration.cjs
web-next/
  app/api/[...path]/route.ts, app/handoff/route.ts
  app/portal.tsx, app/camera/, app/identity/, app/countries.tsx, app/style.css
  scripts/smoke.mjs
mobile/
  src/TrustAndPurchases.tsx, AccountFeatures.tsx, Account.tsx, navigation.ts, api.ts
  App.tsx, app.config.js, android/app/src/main/AndroidManifest.xml
services/platform-gateway.mjs, services/gateway.mjs
```

The archive supplies full files, lockfiles and environment examples. No merchant secrets, identity documents, production databases or build caches belong in it.

## Run and test

Use Node 24, PostgreSQL and Redis. Keep service ports private and terminate HTTPS at a trusted edge. Do not point integration tests at member databases.

```bash
cd platform
npm ci
npm run db:validate
npm run db:deploy
npm run db:seed
npm run db:check
npm run build
export PRICING_TEST_DATABASE_URL='YOUR_DISPOSABLE_POSTGRES_URL'
export BILLING_REDIS_URL='YOUR_PRIVATE_TEST_REDIS_DB'
# Trust integration fixtures currently use local Redis port 56389, DBs 1 and 2.
npm test
npm run test:integration
npm audit --omit=dev
```

```bash
cd web-next
npm ci
npm run build
node scripts/smoke.mjs
npm start
```

```bash
cd mobile
npm ci
npm run typecheck
npm test
```

Local acceptance also deploys migrations twice, seeds twice and executes the SQL invariants before Jest. Web smoke checks use fictional HTTP services; they test route isolation, CSRF, private cookies and logout, not real payment or camera completion. Native checks are TypeScript and policy tests, not an APK/device result.

## Operator configuration

1. Complete `platform/.env.example`, `platform/GATEWAY.env.example`, `web-next/.env.example`, and the mobile environment entries below using a secret manager. Deploy test and live environments separately.
2. Keep the feature flags off while configuring. Set the existing account session/customer authority URLs and profile service origin. Enable the private gateway bridge with `PLATFORM_ENABLED=true` and `PLATFORM_API_URL` only when the new service is running.
3. Export the policy schema: `node platform/scripts/configure-trust.mjs --schema`. Supply an approved private JSON policy file to that script with `--validate`, then without `--validate` to save and audit it. The file contains operator-approved routing, thresholds, actual provider rate cards, spending windows, trigger rules, retention and reviewer UUIDs. No prices are invented by the installer.
4. A reviewer needs an assignment in the new PostgreSQL role table **and** an authenticator-enrolled session. An existing legacy staff role does not silently grant new trust privileges. Use the policy script's reviewer list to explicitly grant this scope.
5. Set `TRUST_ENFORCEMENT_ENABLED=true` in the existing gateway only after both service and safety tests pass. It checks restricted members before relationship access and filters restricted or blocked profiles from discovery. Existing relationship-service block/report tools remain authoritative for their own conversation workflows; broader cross-service moderation synchronization still needs release testing.
6. Configure `TRUST_PROXY_ADDRESSES` with exact private edge/BFF addresses. Set `PLATFORM_TRUSTED_PROXY_IPS` and `PLATFORM_CLIENT_IP_HEADER` for the existing gateway. Proxies must overwrite forwarded IP headers. Without a verified forwarding path, quotas conservatively group traffic by the observed proxy address; never accept arbitrary client-supplied addresses. `APP_CLIENT_IP_HEADER` is only safe when overwritten by that edge.
7. Keep `/internal/*`, databases, Redis, the Nest port and its handoff secret inaccessible from the Internet. The gateway exposes an explicit route allowlist and preserves webhook bytes.

Mobile public configuration (public SDK keys, never secret API keys):

```dotenv
EXPO_PUBLIC_REVENUECAT_APPLE_KEY=
EXPO_PUBLIC_REVENUECAT_GOOGLE_KEY=
EXPO_PUBLIC_REVENUECAT_APP_ID=
EXPO_PUBLIC_VERIFICATION_WEB_ORIGIN=
```

## Provider dashboard settings

**Termii / Meta:** activate each desired WhatsApp/SMS/voice channel in the merchant account; approve the sender and authentication template. Termii uses `/api/sms/send` with our own expiring code. SMS uses the transactional DND channel. Confirm Nigerian/regional delivery restrictions and voice support. For Meta, supply the complete approved Graph API messages URL, access token, template name and language. Exercise fallback with provider delivery failures.

**AWS:** choose a Face Liveness-supported region and a same-region private S3 bucket. Require the configured KMS key, all four S3 public-access blocks, and a bucket that has never used versioning. Add an enabled, unfiltered one-day object-expiration lifecycle rule; lifecycle deletion is asynchronous, not an exact 24-hour guarantee. Tracked captures are deleted immediately after processing and retried by the trust worker. Grant the backend only required liveness/result/compare/age, S3/KMS and optional collection permissions. The public Cognito guest role must allow **only** `rekognition:StartFaceLivenessSession`, not result reads, S3 access or identity search. Budget/rate-limit that role and monitor abuse; public guest credentials are not an attestation system.

The native route uses the official web camera UI in a restricted HTTPS WebView. It trades a smaller native integration for WebView camera compatibility and device QA. Navigation remains on the approved top-level origin, files/mixed content/third-party cookies are blocked, and the member token is exchanged by servers into an HttpOnly cookie. No account token enters a URL or page script. Identity-provider iframes and camera permission must be tested on physical Android/iOS devices before activation. Native bridge modules can replace capture later without changing verdict authority.

**Dojah:** enable NIN+selfie for the legal entity, confirm DOB format and account environment, then approve the real rate. BVN defaults off. The implemented endpoint is BVN verification with selfie, not a claim that a separately priced “BVN-lite” product exists. Obtain approval for the exact purpose before enabling it. Raw numbers and selfie bytes remain transient in server memory.

**Smile ID:** configure the sandbox/production v3 API key and partner ID, approved Biometric KYC countries/ID types, strict liveness, callback URL allowlisting and public HTTPS webhook. Supply brand logo/privacy URLs. Callback headers are validated and the job's status/ownership is re-fetched server-side. The v3 status response alone does not include DOB; ID/age outcomes also require the authenticated callback's identity fields. Validate this exact flow against the account's current webhook contract before enabling live badges. Standalone Enhanced KYC without a live biometric capture is not treated as proof of the human using the account.

**Sumsub:** create a level requiring identity document, selfie/liveness and 18+ policy; use the same case-sensitive name in configuration. Configure `HMAC_SHA256_HEX`, a private webhook secret and the public callback. Test expired/declined documents, rejection, underage results, callback retries and applicant ownership. Live and sandbox credentials must belong to the expected environment.

**Stripe:** standard Stripe Checkout is preserved by explicitly disabling Managed Payments. Approve the legal entity/business category; pin `STRIPE_API_VERSION`; map approved prices into `provider_plans`, including one-time products. Subscribe to Checkout completion/asynchronous payment, subscription, invoice, refund and dispute events. Save the endpoint's signing secret. Enable both `STRIPE_ENABLED` and the database `stripe_billing` feature only after acceptance, then enable country routes. Prices are exact server-owned minor units. Provider-managed renewals never invoke merchant-token retry logic.

**Paddle:** obtain explicit product/merchant approval for this relationship platform before assuming MoR availability. Configure approved default payment-link website, product/price catalogue with tax-inclusive amounts, credentials and signed notifications. Subscribe to transaction, subscription and adjustment events. Enable both environment and `paddle_billing` database flags only after acceptance. Refunds can require Paddle approval. Reconciliation uses the documented filtered adjustments list. A timed-out transaction creation stays unresolved for review; it never silently fails over and bills again.

**RevenueCat / stores:** configure account transfer policy, approved product mappings, offerings, Apple/Google credentials and signed webhooks from Phase 5. Native identity is our UUID. Purchases are fulfilled only after server reconciliation, not from client SDK success. Subscriptions reserve the shared entitlement first; consumables use the existing credit ledger. Test purchase, pending payment, user cancellation, renewal, refund, account switching and restore with store sandbox accounts. No web checkout links or web prices appear in the new native purchase screen.

## International subscription migration

1. Export a read-only cohort of international Flutterwave subscriptions, paid-through dates and entitlements. Reconcile pending charges/refunds first; take and verify a backup.
2. Configure the destination merchant, prices and routes with the feature flag off. Finish genuine sandbox purchase/renewal/refund/dispute tests.
3. Ask each member to cancel future Flutterwave renewals. Retain the existing entitlement and its full paid-through date; do not copy card tokens between processors.
4. Offer destination checkout only after the existing paid period ends and the old entitlement has expired. The cross-provider open-subscription constraint remains active. A reviewed promotional credit can cover a gap; never create two recurring subscriptions to bridge it.
5. Match the destination verified payment to the same user UUID and SKU. Continue writing to the same entitlement/credit tables. Keep old provider records and callback processing available for late refunds/disputes.
6. Roll out in a small cohort, reconcile daily, and pause new routing if failures rise. Roll back routing without deleting payments or cancelling already confirmed destination subscriptions. Saved checkout attempts remain bound to their original provider.

## Privacy, age and operational limits

Explicit biometric/ID consent and a current notice are required. The notice must identify the controller/contact, purpose, vendors, processing countries, retention, withdrawal and rights. Face deduplication is optional and has a separate consent/retention rule; it sends uncertain duplicates to review, not an automatic ban. Raw NIN/BVN, DOB, provider SDK tokens and image payloads are not persisted in these tables. Cost entries are conservative **estimates**, not a claim to match provider invoices; reconcile actual bills operationally.

AWS's documented supported regions include Virginia, Oregon, Ireland, Tokyo, Mumbai, São Paulo, Malaysia and Thailand; reconfirm availability for the chosen account/product. Nigeria is not listed as a Face Liveness region. Complete a DPIA and cross-border assessment before sending Nigerian biometric data abroad. Assess necessity/proportionality, lawful basis/explicit consent, processor agreements, transfer safeguards, bias and failure rates, underage review, retention/deletion, incident response and member appeals. These controls do not constitute a certification of NDPA/NDPR/GDPR compliance.

Face age ranges are estimates. Borderline estimates require additional checks; only a provider-confirmed DOB can produce the hard under-18 result. Consent withdrawal cannot erase a known failed-age restriction. Age estimates cannot override a previously failed age check. Sandbox outcomes never create live badges.

## Remaining before this can be activated

1. Real Termii/Meta/email delivery, including the complete fallback chain. No VoIP lookup vendor has been selected or billed; the code does not pretend to block virtual numbers reliably.
2. AWS capture on real supported devices, IAM/KMS/lifecycle inspection, duplicate-face and consent-withdrawal cleanup rehearsal.
3. Real Dojah, Smile and Sumsub sandbox decisions/callbacks, lawful product approval and rate-card/budget configuration. Provider tokens/results must match the verified documentation contract.
4. Real Stripe/Paddle web subscription, renewal, cancellation, refund and dispute acceptance. No Stripe/Paddle merchant activation is claimed by fixture tests.
5. Store sandbox purchase/restore/account-switch testing, native camera/ID iframe QA and signed native builds. Android packaging stays last.
6. Integrate this PostgreSQL service and Next.js portal into the LAN deployment/reverse proxy, then public HTTPS; explicitly migrate legacy entitlement/badge/role state. There is no silent conversion of old identity flags into new badges.
7. Complete cross-service erasure/export participants and moderation synchronization; verified payment-name mismatch and reliable device attestation still need authoritative integrations. Current device IDs are advisory and rotatable. Fraud evidence is capped and does not autonomously ban members.
8. Phase 11 deployment/release testing, backup/rollback rehearsal for this new database, load limits, provider dashboards and legal/privacy sign-off. Existing LAN rehearsal results do not automatically cover the new service.

## Official API references checked

- [Termii Messaging](https://developers.termii.com/messaging-api)
- [AWS Face Liveness](https://docs.aws.amazon.com/rekognition/latest/dg/face-liveness.html) and [region FAQ](https://docs.aws.amazon.com/rekognition/latest/dg/face-liveness-faq.html)
- [Dojah NIN/BVN and selfie](https://docs.dojah.io/api-reference/individual-verification/nigeria/bvn-nin-selfie)
- [Smile v3 tokens](https://docs.usesmileid.com/api-reference/set-up/access) and [webhook authentication](https://docs.usesmileid.com/developer-resources/essentials/verification-webhooks/receive-webhooks/configure-your-webhook-server)
- [Sumsub tokens](https://docs.sumsub.com/reference/generate-access-token) and [applicant data](https://docs.sumsub.com/reference/get-applicant-data)
- [Stripe Checkout](https://docs.stripe.com/api/checkout/sessions/create) and [invoice payments](https://docs.stripe.com/api/invoice-payment/list)
- [Paddle transactions](https://developer.paddle.com/api-reference/transactions/create-transaction), [adjustments](https://developer.paddle.com/api-reference/adjustments/list-adjustments) and [signatures](https://developer.paddle.com/webhooks/signature-verification)
