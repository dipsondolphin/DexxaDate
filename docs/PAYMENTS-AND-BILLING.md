# Payments and subscription billing

Updated 6 November 2026. **Local backend/web implementation complete; provider activation pending.** The normal preview has `BILLING_MODE=off`. No real payment, merchant account or production subscription was used during this work. This does not complete the entire payments area of the enterprise specification.

## Defined delivery

| Provider | One-time purchase | Automatic renewal |
| --- | --- | --- |
| Stripe | Monthly or annual paid period | Explicitly opted-in monthly or annual subscription |
| Paystack | Monthly or annual paid period | Not implemented |
| Flutterwave | Monthly or annual paid period | Not implemented |

All charges use exact integer USD cents from the server catalogue. Country/currency selection changes a dated local estimate, never the charge currency or amount. Merchant eligibility and supported USD countries must be established before enabling each provider. A selected display country is not proof of physical location or a complete tax/residency control.

Members can review a quote, choose one-time or available recurring terms, confirm their current password/MFA and consent, prepare a provider-hosted checkout, inspect its status, close an unfinished checkout, view payment records and stop renewal. Card details are not collected by Solace. The hosted link is separately requested by its owner and opened by an explicit link click. Returning to `#billing-return` never grants access.

The quote reports whether its selected country and provider can take checkout. A quote can open only one order, even after it closes or is paid. Retrying the same request ID with matching terms returns the existing order without creating a charge. Membership shows the confirmed paid-through date. Billing & receipts and restricted privacy billing provide cursor-paged payment history and owner-only downloads. The text download reads the current review state and marks test payments. It is a Solace payment record and does not replace a provider receipt or tax invoice. See [Stripe receipt and invoice options](https://docs.stripe.com/receipts).

The responsive Billing & receipts page and purchase form are loaded separately from the initial bundle. New text uses the existing English fallback when a reviewed translation is absent. Safety, blocking, reporting, consent, privacy and the women-first/identity rules are independent of payment status.

## Price, authority and fulfilment

1. `POST /api/membership/checkout-intents` saves an owner-bound USD quote with provider, plan, cycle, country, rate snapshot and 15-minute expiry. It does not take payment.
2. Checkout creation consumes that quote, a unique client identifier, the current billing-consent version, an affirmative consent choice and fresh password/MFA proof from auth. Prices supplied by the browser are ignored. A conflicting replay is rejected; an identical client request returns its existing order.
3. A leased background job asks the fixed provider API to create checkout. The member must still be active and their credential version unchanged before the link is released. Links are encrypted with account-order-bound AES-GCM data and expire locally after 24 hours. Only one unfinished checkout is allowed per account.
4. A webhook or explicit refresh queues server-to-server verification. Verified facts must match the order reference, owner metadata, currency, amount and configured payment mode. Stripe recurring invoices must also match the subscription/customer, canonical price, quantity and billing interval.
5. A unique provider payment/invoice creates one ledger entry. Prepaid months/years use calendar boundaries, including short months. Recurring access uses actual confirmed invoice periods. Replays do not add time. Only live, paid, unheld coverage can populate the membership cache; test payments always leave the member Free.

The worker rebuilds current paid access and checks known active subscriptions every 15 minutes. Unpaid/failed renewal invoices do not extend coverage. There is no paid grace period. Already-paid coverage remains after ordinary cancellation. Concurrent plan changes and proration are rejected; purchase another plan after existing coverage ends. Prepaid purchases are bounded to roughly two years of future coverage.

Refund/dispute/chargeback notices put the order on a financial review hold, remove affected paid benefits and queue renewal shutdown where relevant. A retry cannot clear the hold or issue a refund. Free safety/account controls remain available. This conservative handling is not a complete refund/dispute operation and must be reviewed before live activation.

Closing a Stripe checkout expires a still-open remote session. If a closed session completed during a race, the recorded subscription is canceled rather than silently renewing. Paystack/Flutterwave one-time links cannot currently be expired remotely by this integration: Solace hides the link locally and records any late payment for review, without granting benefits. These links do not authorize automatic renewal.

## Webhooks and provider boundaries

The only public billing callback routes are:

| Route | Authentication |
| --- | --- |
| `/api/membership/billing/webhooks/stripe` | Timestamped `Stripe-Signature`, HMAC-SHA256 and matching live/test event |
| `/api/membership/billing/webhooks/paystack` | Timestamped `Paystack-Signature`, HMAC-SHA512 with a dedicated `whsec_` signing secret |
| `/api/membership/billing/webhooks/flutterwave` | Constant-time comparison of the configured v3 `verif-hash` secret |

Exact request bytes and those headers survive both proxies. Bodies are capped at 64 KiB. Timestamped schemes accept a five-minute window and reject stale/future signatures. The Flutterwave v3 protocol used here has no timestamp; transaction verification and durable event/payment deduplication therefore remain essential. The legacy Paystack signature header is not accepted by this new integration.

External APIs are fixed HTTPS endpoints with redirects disabled, a 2.5-second timeout and 512 KiB response limit. Checkout links require the provider's exact approved HTTPS host. The Stripe billing API version is pinned to `2026-10-28.endive`; identity uses its separate configuration. Raw webhook payloads, provider errors, card information and merchant secrets are not written to the billing ledger. Event identifiers/body digests are retained for replay checks. Stripe dispute/refund charge references are resolved through the provider API; unmatched payment/customer risk signals are retained and applied when a later verified payment identifies their order. Empty provider references never match a pending checkout. These minimal provider references remain pseudonymized financial records subject to the production retention review.

Provider contract references: [Stripe Checkout](https://docs.stripe.com/api/checkout/sessions/create), [Stripe invoice object](https://docs.stripe.com/api/invoices/object), [Stripe charge object](https://docs.stripe.com/api/charges/object), [Paystack webhooks](https://paystack.com/docs/payments/webhooks/), [Paystack transactions](https://paystack.com/docs/api/transaction/), [Flutterwave v3 webhooks](https://developer.flutterwave.com/docs/webhooks), [Flutterwave verification by reference](https://developer.flutterwave.com/reference/verify-transaction-with-tx_ref). Actual merchant sandbox validation remains pending.

## Account controls and staff

| Method | Authenticated route | Purpose |
| --- | --- | --- |
| GET | `/api/membership/billing` | Own capabilities, orders, subscriptions, receipts, billing notices and worker readiness |
| GET | `/api/membership/billing/receipts?before=...` | Own payment records, 20 per page |
| GET | `/api/membership/billing/receipts/:id` | One current payment record belonging to the signed-in account |
| POST | `/api/membership/billing/orders` | Submit quote, consent, billing mode and fresh owner proof |
| POST | `/api/membership/billing/orders/:id/continue` | Retrieve the owner's validated checkout URL |
| POST | `/api/membership/billing/orders/:id/refresh` | Queue provider verification; never trust a browser payment claim |
| POST | `/api/membership/billing/orders/:id/close` | Close an unfinished checkout |
| POST | `/api/membership/billing/subscriptions/:id/cancel` | Versioned, fresh-authenticated renewal cancellation |
| GET | `/api/auth/privacy/billing` | Billing access with an ordinary or restricted privacy-only session |
| GET | `/api/auth/privacy/billing/receipts` and `/api/auth/privacy/billing/receipts/:id` | Same private history and detail for a restricted session |
| POST | `/api/auth/privacy/billing/:id/cancel` | Fresh password/MFA cancellation through the privacy portal |
| GET | `/api/membership/billing/staff?before=...` | Paged worker jobs and review indicators |
| GET | `/api/membership/billing/staff/orders?mode=live&view=review&provider=stripe&before=...` | Paged checkout orders with optional provider and cursor filters |
| GET | `/api/membership/billing/staff/orders/:id` | Exact Solace checkout lookup with recent payment records and activity |
| POST | `/api/membership/billing/staff/export` | Admin payment CSV for an inclusive UTC range and an explicit test or live mode |
| POST | `/api/membership/billing/staff/jobs/:id/retry` | Retry a failed job with current Admin authority and fresh password/TOTP |

The normal account sidebar contains Billing & receipts. Privacy & data contains Payments & automatic renewals. Restricted members reach the same cancellation control through Account decisions & appeals → Privacy & personal data. A privacy-only token is live-validated and remains denied at ordinary membership/account APIs.

Global Admin, Admin and Support with current authenticator-confirmed sessions can open **Staff workspace → Billing reconciliation**. Payment orders defaults to live records needing review, including holds without a worker job. The checkout search accepts the full Solace reference and labels the order's mode. Staff can see the latest ten payment records and twenty billing events. Checkout views are audited. The detail excludes member identifiers, hosted checkout URLs, provider customer references and private staff notes.

Admin and Global Admin can retry failed jobs or export payment records after confirming their current password and a fresh authenticator code. The service rechecks their current role after the credential prompt. The export accepts `mode`, `provider` (optional), `from` and `to` as UTC dates, plus `password` and `code`. It returns a filename, row count and CSV. Each export covers at most 31 calendar days and 1,000 payment records. Larger requests ask staff to narrow the range. The audit records the filters and row count. The CSV includes the original amount in minor currency units, record status, the Solace checkout reference and a provider payment or invoice reference when available.

Compare the export against provider records using the matching provider, environment and reference. For Stripe recurring payments, the stored reference is the invoice. Use the provider's reports for payout batches, fees, net settlement amounts and adjustment amounts. The workspace leaves financial holds in place and records payment status from the existing provider verification flow. [Stripe payout reconciliation](https://docs.stripe.com/reports/payout-reconciliation) · [Paystack settlements](https://paystack.com/docs/api/settlement/) · [Flutterwave settlements](https://developer.flutterwave.com/docs/payment-operations/settlements)

## Storage, privacy and deletion

The membership SQLite store has separate orders, subscriptions, paid periods, jobs, event digests, durable risk signals, audit records, notices and worker heartbeat tables. Paid access uses the existing four-column membership cache. Provider references and unique constraints bind reconciliation; the cache is not proof of a payment by itself. Database-at-rest encryption and protected backups remain production infrastructure work.

Personal exports include an explicit owner-only projection of orders, subscriptions, receipts and notices. Hosted URL envelopes, merchant keys, provider customer/payment identifiers and staff notes are excluded.

A deletion request immediately disables ordinary access and queues an immediate stop to recurring charges. Cancellation is still subject to confirmed provider processing, not just a queued receipt. The periodic worker also detects inactive accounts. Final account erasure waits for running work, confirmed subscription cancellation and known Stripe session cleanup. Provider/configuration outages block that step; they never produce a false cancellation confirmation. Canceling deletion does not restart subscriptions already canceled.

Erasure deletes member billing jobs/notices and membership/quote/usage rows; financial rows are separated under an `erased-...` reference, with direct account links, checkout URLs, customer references and audit notes removed. A one-way owner-binding digest and minimal provider/order references remain for reconciliation. These are **pseudonymized financial records, not guaranteed anonymous data**. Jurisdiction-specific retention periods, lawful basis, provider metadata deletion, holds and backup treatment need an approved policy before production. Erasure fences prevent records from recreating the deleted account.

## Configuration and operation

Start from [ops/billing.env.example](../ops/billing.env.example). Checkout requires a matching test/live credential set, a 64-hex-character stable encryption key, approved HTTPS public origin, explicit country allowlist and USD capability flag. Live mode additionally requires `BILLING_LIVE_ENABLED=true` and `BILLING_PRICES_APPROVED=true`. Stripe renewal is separately opt-in. A malformed/incomplete/off configuration leaves payments unavailable.

The local launcher persists `.local/billing-key` and passes billing/provider secrets only to membership. The stateless `scripts/billing-worker.mjs --watch` receives service authentication and the membership URL. It has no merchant secrets. Compose adds membership's separate billing-egress network and a worker on the internal network. The Ubuntu pilot installer generates a billing key when absent and defaults billing off. This installer still requires Docker/Compose and a separately configured TLS reverse proxy; it is not the full enterprise provisioning system.

Run `node scripts/billing-worker.mjs` for one bounded worker tick. Jobs use 90-second leases, exponential backoff and five attempts before staff recovery; signed immutable-detail mismatches stop for review immediately. Monitoring should alert on failed jobs, old cancellation requests, stale heartbeat and financial holds. Those production alerts and staffing are not yet activated.

## Staff reconciliation verification

The local integration test verifies that a signed fictional dispute creates a hold, removes paid access and remains discoverable after its worker jobs are removed. It checks mode/provider filters, current staff permissions, single-use authenticator codes, audited exports and sensitive-field exclusions. Browser QA at a 390 px viewport found the fictional test checkout, displayed its recorded payment and dispute timeline, and produced a one-record CSV with no horizontal overflow.

## Acceptance evidence

All 20 defined local acceptance checks are tracked in [module status](MODULE-STATUS.md). The final backend suite passes 71 tests, including 11 billing tests. The production web build passes. The main JavaScript bundle is about 479 kB before gzip; billing is an additional lazy chunk of about 19 kB. These are bundle sizes, not device-speed or load-test results.

Covered behavior includes all three prepaid providers; immutable USD/owner binding; exact signed callbacks through both proxies; replay/idempotency; test/live separation; Stripe invoice renewal/failure/cancellation; restricted privacy access; missing Flutterwave callbacks; amount mismatches; out-of-order disputes; outages/retries; current staff roles/fresh MFA; expired leases; export minimization; and recurring shutdown before actual six-store erasure.

Browser QA used a separate fictional provider preview. A simulated Stripe recurring payment produced a test receipt, kept the member Free, and confirmed renewal off after cancellation through Privacy & data. No real checkout host was opened. Phone QA used a 390 × 844 override (375 CSS px content after scrollbar); no horizontal overflow was found. Normal-provider-off and English fallback with the existing Yoruba preference were checked. The desktop capture is 1265 × 712.

- [Phone: test renewal off](billing-renewal-off-mobile.jpg)
- [Phone: payments inactive](billing-disabled-mobile.jpg)
- [Desktop: payments inactive](billing-disabled-desktop.jpg)

The test preload and browser fixture are under `tests/`, require an explicit test launch and are not used by the application launcher or Docker services. All their accounts, payments and exchange rates are fictional. Docker/Compose execution was not available on this Windows host; configuration was inspected, not container-tested.

## Still required for production and the wider specification

Merchant onboarding, real secret management, provider sandbox and controlled live validation, country/USD eligibility, legal purchase/refund terms, tax treatment, independent security review, database/backup protection and staffed financial support remain pending. Do not activate live billing until these have been resolved.

Further payments work includes automated refunds/dispute resolution and risk-hold recovery, historical invoice and settlement backfill, full accounting integration, full receipt/invoice delivery, upgrades/downgrades/proration, Paystack/Flutterwave recurring subscriptions, discounts/country pricing, add-on fulfilment, partner subscriptions/commission settlement, app-store billing review and native parity. Existing planned catalogue benefits are not made functional by a payment. Android remains last after major backend/web work.
