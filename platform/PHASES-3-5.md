# Phases 3–5 · Payments and store purchase delivery

## Status and evidence

The backend implementations for Paystack, Flutterwave and RevenueCat are delivered in this package. The 6 December 2026 isolated acceptance run passed 78 tests across 12 suites. Every migration applied to a fresh PostgreSQL 17.12 database. Repeat deployment and repeat seeding passed. Tests exercised actual Redis 7 and BullMQ. Provider HTTP responses in automated tests are controlled fixtures. A separate call using the saved Flutterwave test key created an unpaid USD 1.00 hosted checkout through the new adapter. Production dependency audit reported zero known vulnerabilities.

Public callback delivery, merchant dashboards, email inboxes and physical Apple/Google/Firebase devices still need acceptance in the configured accounts. The Ubuntu sandbox configuration was checked and is missing the public origin, Paystack server secret, RevenueCat credentials, email delivery configuration and Firebase project. The existing encrypted Flutterwave key was accepted. Its dashboard webhook hash and deployed callback remain to be configured.

The member application currently runs its existing services. These new PostgreSQL modules require deployment and an account/credit/subscription cutover before they can serve existing members. Keep integration flags disabled until the account-specific checks below pass. Native purchase and restore UI is delivered in Phase 10, after the web/backend phases.

## File tree

The archive contains every platform file in full, plus services/billing-auth.mjs with the additive verified-email response needed by reminders.

```text
platform/
  .env.example, .gitignore
  package.json, package-lock.json, tsconfig.json
  README.md, PRICING.md, PAYSTACK.md, PHASES-3-5.md
  scripts/acceptance-preflight.mjs
  prisma/
    schema.prisma, billing.prisma, trust.prisma
    seed.sql, verify.sql
    migrations/migration_lock.toml
    migrations/202612050001_platform/migration.sql
    migrations/202612060001_paystack/migration.sql
    migrations/202612060002_reminders/migration.sql
    migrations/202612060003_mobile_stores/migration.sql
    migrations/202612060004_adjustment_recovery/migration.sql
  src/
    auth.ts, database.ts, main.ts
    store-price.ts, pricing.service.ts, pricing.controller.ts
    payment-provider.ts, provider-json.ts
    paystack.ts, flutterwave.ts, provider-router.ts
    checkout.service.ts, checkout.controller.ts
    billing-crypto.ts
    billing-events.policy.ts, billing-events.service.ts
    billing-events.controller.ts, billing-events.worker.ts
    billing-reminders.ts, billing-reminders.controller.ts
    entitlements.ts, revenuecat-api.ts, revenuecat.ts, store.controller.ts
  tests/
    store-price.test.cjs, pricing.integration.cjs
    paystack.test.cjs, router.test.cjs, checkout.integration.cjs
    billing-bootstrap.integration.cjs
    reminder-transports.test.cjs, reminders.integration.cjs
    flutterwave.test.cjs, failover.integration.cjs
    revenuecat.test.cjs, revenuecat.integration.cjs
services/
  billing-auth.mjs
```

## Run and test

Use Node.js 22 or newer, PostgreSQL 17 and a private Redis instance. PostgreSQL needs btree_gist for the pricing exclusion constraint. Inject all environment values from the secret manager. The complete list is in .env.example. For local development, Node supports loading a private .env file using its --env-file argument. The npm scripts inherit exported environment variables.

From platform, run the following commands.

```sh
npm ci
npm run db:deploy
npm run db:seed
npm run build
npm test
npm run acceptance:preflight
npm start
```

For integration tests, set PRICING_TEST_DATABASE_URL to a dedicated disposable PostgreSQL database and BILLING_REDIS_URL to a separate test Redis database. Apply both db:deploy and db:seed to that PostgreSQL database using DATABASE_URL first. Then run npm run test:integration. Fixtures create fictional account IDs, immutable ledger records and audit entries. Never point this suite at a member database. The Redis circuit test removes its own sandbox circuit keys.

acceptance:preflight checks the values supplied to its process and reports missing variable names. A private encrypted key store can contain credentials that have not yet been injected. Exit 2 means required inputs are missing. Exit 0 means inputs were supplied. Provider account validation and callback delivery require separate evidence.

## Phase 3 behavior

Paystack hosted checkout uses server-owned prices and unique order references. Concurrent requests reuse the order or reserve only one subscription. The existing session authority verifies members on every request. Finance actions require a current database staff role and a TOTP-confirmed session.

Raw webhook signatures are verified before encrypted event evidence and an outbox job are committed together. BullMQ processes the event and supports durable admin replay. Membership activation re-fetches matching provider evidence. Money uses integer minor units. Refund reservations prevent over-refunding. Confirmed full refunds and disputes create one compensating consumable entry. Refund status reconciliation also runs after missed callbacks. An uncertain refund stays reserved for operator reconciliation.

Paystack invoice events establish renewal periods. Retry references are persisted before charging an authorization. An uncertain submission is reconciled using that same reference and prevents later retries from creating another charge. Definite final failure stops renewal where a provider subscription reference is available. Grace expiry removes paid access even if provider cancellation is temporarily unavailable.

Email reminders use the current verified account email from the account authority. Push tokens require member consent, are encrypted, and can be revoked. Email requests have a stable provider idempotency key and a 20-hour expiry. FCM supplies a stable billingReminderId and collapse tag. Lost push responses can cause another delivery. The native client must deduplicate that identifier.

## Phase 4 behavior and dashboard setup

Enable FLUTTERWAVE_ENABLED after configuring the test secret, dashboard secret hash and HTTPS callback URL. The adapter pins the documented v3 API origin and approved checkout hosts. The v3 verif-hash header is compared in constant time. Configure the dashboard webhook URL as your public origin plus /billing/webhooks/flutterwave.

payment_routes determines provider priority by country, currency and method. The Redis circuit excludes a provider after repeated transient failures. A definitive pre-payment failure can move to the next configured provider. An ambiguous submission blocks fallback until its original reference is reconciled. A successful primary checkout therefore never opens a second provider checkout for the same order.

Flutterwave recurring purchases use merchant-managed card tokens. The initial hosted payment must return a reusable token in its verified response. A missing token holds the purchase for review. Renewal periods, token charges, dunning and cancellation are managed in PostgreSQL. No native Flutterwave payment plan is attached to this checkout, so the platform is the only renewal scheduler for these purchases. The adapter also implements documented payment-plan verification and native subscription operations for operator-managed records. Enable recurring billing only after confirming token availability and your merchant agreement.

Configure approved prices, routes and supported methods for each target country and currency. Currency conversion to and from Flutterwave decimal values respects the ISO currency exponent and uses integer arithmetic. Provider fees and FX conversion remain operator pricing inputs.

## Phase 5 behavior and dashboard setup

Create RevenueCat applications for the Apple and Google apps. Connect the App Store and Play credentials required by RevenueCat. Configure the nine requested store products and the corresponding subscription groups/base plans and consumables. Map their real product IDs to the seeded SKUs with POST /admin/billing/store-products. Enter the approved RevenueCat app IDs in REVENUECAT_APP_IDS. Only finance staff can create mappings, and an existing mapping cannot silently change SKU.

Configure RevenueCat's webhook URL as the public origin plus /billing/webhooks/revenuecat. Enable HMAC signing and set both the Authorization header and HMAC secret from the private environment values. Enable the required sandbox or production deliveries. The handler checks raw-body HMAC, a five-minute signature timestamp tolerance, application ID and purchase environment. Store events are persisted once and processed by the same durable queue.

Use our member UUID as RevenueCat app_user_id before purchasing or restoring. The current policy requires the returned original_app_user_id to match that UUID. Configure restore behavior to keep purchases with the original member. Anonymous identity aliases, transfers and family sharing require an explicit reviewed policy before enabling them.

The server fetches RevenueCat's subscriber snapshot and applies its own SKU and ownership checks before updating PostgreSQL. INITIAL_PURCHASE, RENEWAL, CANCELLATION, EXPIRATION, BILLING_ISSUE and PRODUCT_CHANGE trigger reconciliation. RevenueCat reports refunds through CANCELLATION with CUSTOMER_SUPPORT and refunded snapshot evidence. The handler also accepts an explicit REFUND instruction from an authenticated integration. Consumable refund records survive event reordering, so a late purchase callback cannot regrant refunded units. Transaction IDs cannot be reused by another member.

A periodic job reconciles registered members hourly and retries unavailable snapshots later. Stale snapshots do not replace newer state. Membership access is read from our own entitlements table. Consumable grants and spends use the immutable credit ledger. Concurrent spending checks balance under a member lock, and retries reuse their effect key. Refunds after credits were spent can leave a negative balance, which prevents further spending.

A member reserves a subscription before the native SDK purchase. That reservation shares the database constraint used by web billing. Web purchases also refresh a registered member's store state before reserving another subscription. Purchases initiated externally in a store cannot be prevented by this server. Conflicting external subscriptions open a review case. Independently verified consumables still fulfil during that review.

## Mobile API

All member paths require the current member Bearer session.

| Method and path | Purpose |
| --- | --- |
| GET /billing/mobile/catalog?source=APPLE&appId=approved-app-id | Returns the authenticated appUserId, approved native product IDs and SKUs |
| GET /billing/mobile/entitlements | Returns current membership from PostgreSQL |
| GET /billing/mobile/credits | Returns balances as integer strings |
| POST /billing/mobile/reservations | Accepts sku and APPLE or GOOGLE source before the native purchase |
| POST /billing/mobile/reservations/:id/release | Confirms purchaseCancelled=true and checks the current snapshot before releasing an abandoned reservation |
| POST /billing/mobile/sync | Refreshes server state after native purchase or restore |
| POST /admin/billing/store-products | Maps appId, environment, source, productId and SKU under finance authorization |
| POST /admin/billing/store-members/:id/reconcile | Finance-initiated reconciliation |

The mobile catalog returns product identifiers for the native SDK to price. These mobile APIs include no web checkout link or web price. The store-steering allowlist remains empty until policy approval.

## Acceptance still requiring external inputs

Complete these account-specific exercises on the public staging deployment after configuration.

- Paystack hosted sandbox payment, signed callbacks, native subscription renewal/cancellation, refund and chargeback.
- Flutterwave completed sandbox payment, callback, verified reusable token, renewal and refund.
- Resend provider acceptance plus receipt in the controlled mailbox.
- Firebase provider acceptance and display on a consented physical device.
- Apple sandbox and Google license-test purchases through the RevenueCat SDK, followed by backend entitlement/credit checks, restore and refund.
- Repeat callbacks and interrupted delivery with the same references and confirm one financial effect.
- Reconcile account, ledger and subscription records during the cutover from the existing services.

Verify merchant eligibility, payment method and currency availability, recurring consent, configured retry/grace policy, store commission programs, refund policy, SDK restore behavior and app-store steering rules with the relevant provider. Secrets, device credentials and private IDs must be supplied through private configuration. The module's source and mock-provider tests cannot establish these external approvals or account outcomes.

## Official implementation references

[Paystack transactions](https://paystack.com/docs/api/transaction/) · [Paystack subscription events](https://paystack.com/docs/payments/subscriptions/) · [Flutterwave API specification](https://developer.flutterwave.com/api/v3/openapi.json) · [Flutterwave v3 webhooks](https://developer.flutterwave.com/docs/webhooks) · [RevenueCat webhook authentication](https://www.revenuecat.com/docs/integrations/webhooks) · [RevenueCat customer schema](https://www.revenuecat.com/docs/api-v1/customer-info-model)
