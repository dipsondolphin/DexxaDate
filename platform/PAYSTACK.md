# Phase 3 · Paystack implementation status

## Files
The Phase 1 and Phase 2 files are included. This increment adds the following files.
```text
src/
  payment-provider.ts
  paystack.ts
  provider-router.ts
  billing-crypto.ts
  checkout.controller.ts
  checkout.service.ts
  billing-events.controller.ts
  billing-events.policy.ts
  billing-events.service.ts
  billing-events.worker.ts
tests/
  checkout.integration.cjs
  paystack.test.cjs
  router.test.cjs
prisma/migrations/202612060001_paystack/migration.sql
```

## Run

Use the commands in PRICING.md to deploy both migrations and build. Populate the additional variables in .env.example. Keep sandbox and live configurations separate. The migration adds encrypted billing details, plan bindings, invoice periods and reminder outbox entries. Enable this module with BILLING_PHASE3_ENABLED=true in an isolated sandbox after configuration.

Run npm test for unit tests. Run npm run test:integration with PRICING_TEST_DATABASE_URL set to a disposable PostgreSQL database, both migrations applied and seed installed. The tests also need BILLING_REDIS_URL pointing to an isolated Redis database. Their provider calls use controlled Paystack HTTP responses. The Redis test removes only its exact sandbox circuit keys. It must run against a dedicated test Redis instance.

For sandbox activation, approve and enter effective WEB prices and payment routes. Create matching Paystack subscription plans and insert their code into provider_plans with the effective price ID, SANDBOX and WEB_PAYSTACK. The adapter verifies the provider plan amount, currency, interval and environment before opening a recurring checkout. Subscriptions require explicit recurring consent.

## API

Member endpoints require the existing member Bearer session, checked against the current authority. Finance administration requires a current FINANCE_ADMIN or GLOBAL_ADMIN role with TOTP authentication.

| Method and route | Request |
| --- | --- |
| POST /billing/orders | sku, country, currency, method, email, requestKey UUID, recurringConsent |
| GET /billing/orders/:id | Returns the owning member's order and available hosted checkout link |
| POST /billing/orders/:id/verify | Fetches provider evidence and applies matching payment once |
| POST /billing/subscriptions/:id/cancel | Stops the owning member's renewal |
| POST /billing/webhooks/paystack | Original signed JSON body with Paystack-Signature, or x-paystack-signature for legacy accounts |
| POST /admin/billing/orders/:id/refunds | amountMinor string and requestKey UUID |
| POST /admin/billing/subscriptions/:id/cancel | Finance cancellation |
| POST /admin/billing/webhooks/:id/replay | requestKey UUID and reason |

## Dashboard and operations

Set the Paystack webhook URL to your publicly accessible HTTPS origin plus /billing/webhooks/paystack (or /api/platform/billing/webhooks/paystack through the enabled core gateway). Route that path without changing the body. Set PAYSTACK_CALLBACK_URL to the member checkout-return page. A browser return alone grants no access. Test a completed checkout, refund, subscription cancellation and signed callback retries before enabling real purchases.

For the current timestamped scheme, configure the dashboard signing secret in private PAYSTACK_WEBHOOK_SECRET. The adapter verifies Paystack-Signature using HMAC-SHA512 over the timestamp, a period and the exact raw body; requires one timestamp within five minutes; and supports multiple rotating v1 signatures. When that setting is present, legacy signatures are rejected. Accounts still using the older x-paystack-signature scheme leave this setting empty and use the matching PAYSTACK_SECRET_KEY for raw-body HMAC verification. A present invalid modern header is never ignored in favor of a legacy header. Configure the receiver and dashboard together; do not log or commit either secret. See [the 17 December implementation and evidence](../docs/CORE-INTEGRATION-2026-12-17.md).

Provider credentials, callback URL, supported countries, available payment methods and currencies require merchant approval. The adapter pins requests to Paystack's documented API origin and hosted checkout origin. The Redis circuit opens after three transient errors within a minute and holds new submissions for 30 seconds. Route selection reads enabled database rows. Phase 4 adds the Flutterwave implementation.

Paystack documents that a failed subscription charge is not automatically retried. The current recovery code uses stored authorizations, scheduled invoice retry records and a grace period. A durable RUNNING retry with an uncertain response is verified with its original reference. It blocks later debit attempts until a definitive outcome. A crash before submission can therefore require operator reconciliation. Stop benefits on expiry even if provider cancellation is temporarily unavailable. The 24/72/120-hour retry and 168-hour grace values are proposed operator policy in the example environment.

Full refunds and disputes reverse consumable grants using one compensating credit movement. A dispute suspends subscription benefits pending finance review. Reinstatement after a won dispute requires reviewed reconciliation. Negative consumable balances can occur after items have been spent. Enforce their spending restrictions in the entitlement/consumable service.

## Still required to finish Phase 3 acceptance

Billing reminders have Resend email and Firebase Cloud Messaging delivery adapters. Email destinations come from the current account authority and require confirmed email. PUSH device registration requires explicit consent and the owning member session. Tokens are encrypted, and device revocation is checked before sending. A short worker lease serializes delivery. Expired jobs cancel after 20 hours, within Resend's documented 24-hour idempotency window. Jobs also cancel after five delivery attempts. Provider receipt IDs are stored only after acceptance. FCM delivery is at least once when an HTTP response is lost. The future mobile client must deduplicate billingReminderId. Receipt acceptance confirms the provider handoff. Inbox receipt and handset display require separate acceptance. Merchant sandbox credentials, a public callback URL and provider acceptance of the completed payment lifecycle are also outstanding. This module is disabled by default pending those checks. It has not been deployed to the Ubuntu member app.

Raw transaction card data never enters these endpoints. The encrypted webhook evidence contains only fields used for reconciliation. The encryption key requires rotation planning before live use. Staff reads and operational exports need the existing governance and audit boundaries.

[Paystack transaction API](https://paystack.com/docs/api/transaction/) · [Signature verification](https://paystack.com/docs/payments/webhooks/) · [Subscriptions and retry behavior](https://paystack.com/docs/payments/subscriptions/) · [Refund API](https://paystack.com/docs/api/refund/) · [Dispute API](https://paystack.com/docs/api/dispute/)


## Reminder setup and acceptance

Configure a verified Resend sender in BILLING_EMAIL_FROM and its private key in BILLING_RESEND_KEY. Set BILLING_CUSTOMER_URL to the existing auth service /internal/billing/customer endpoint and deploy the included additive emailVerified response there. Configure the Firebase project, enable the Cloud Messaging API and provision a service account or workload identity with permission to send FCM messages. Inject its credentials through the secret manager. Endpoint origins and all required values are listed in .env.example. Enable BILLING_REMINDERS_ENABLED only when these accounts are ready.

POST /billing/reminders/devices accepts {token, consent:true} under a member session. It returns a device UUID. A maximum of ten active devices is permitted per member. POST /billing/reminders/devices/:id/revoke withdraws that device's delivery permission. Tokens remain bound to their original account. Rotate the FCM registration when switching accounts on the same device. GET /billing/reminders returns the member's most recent 50 reminder statuses without contact addresses or device tokens.

The native app must request OS notification permission before registering a token and revoke its registration on logout. That UI belongs to the mobile integration phase. Add billing_push_devices and reminder receipts to the cutover erasure and retention procedures before production rollout. Verify live acceptance using a controlled confirmed email account and a physical Firebase-enabled device. Migration and code verification do not establish delivery to those destinations.

The new reminder adapters use Resend and Firebase. This is the implementation choice for the requested email and push channels. Credentials and permission setup are external inputs. The supplied environment keeps delivery disabled by default.

[Resend send API](https://resend.com/docs/api-reference/emails/send-email) · [Resend idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys) · [FCM HTTP v1 authorization](https://firebase.google.com/docs/cloud-messaging/send/v1-api)
