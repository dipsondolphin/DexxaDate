# Membership, referral points and provider cleanup

The member app can use PostgreSQL for current plan limits, saved-search access, referral balances and point history. Previously paid periods carry over with their original expiry. A later legacy reversal can shorten or remove that carried period. A new verified live purchase uses its configured SKU mapping. Sandbox purchases are excluded from live member access. The configured HTTPS billing portal provides the new checkout and subscription management.

Referral qualification and staff decisions stay in the existing referral service. Its SQLite transaction records a delivery for each award, hold, release and reversal. PostgreSQL uses immutable award and reversal IDs and a separate ordered review state. An undelivered movement pauses a member's balance response until it can be applied. Referral points retain their non-cash status and remain separate from paid feature credits.

## Activate on a coordinated release

1. Deploy the core and platform revisions together. Add the PostgreSQL migration and connect the same account authority and private Docker network. Set `PLATFORM_PRIVACY_ENABLED=true` and configure the existing private API origin and exact service hostname allowlist. Set `CUTOVER_REQUIRE_ACTIVE=true` on the PostgreSQL billing deployment to keep new live checkout closed until cutover. Supply `CUTOVER_SUBSCRIPTION_SKUS` as a JSON object mapping each available subscription SKU to its approved `plus`, `gold` or `elite` tier. Keep provider callback routes, history and reconciliation available during the transition.
2. Set `CORE_FINANCIAL_MODE=frozen` on the core and recreate membership and referrals together. This stops new legacy checkout launches, referral awards and reward reviews. Let existing work finish. Resolve unsettled live orders, still-open checkouts, renewal obligations and financial reviews. Both source databases record the frozen mode. Take coordinated private snapshots of auth, membership and referrals with SQLite's backup facility after reconciliation.
3. Run the [migration tool](PLATFORM-PRIVACY-AND-MIGRATION.md) with the frozen snapshots and a new batch UUID, first as a dry run and then with `--apply-staged`. Compare the counts and points. The activation command checks exact imported hashes against that same batch. A previous import from a different snapshot can conflict if memberships or holds have changed. Reconcile it before activation.
4. From the repository root, run the command below using private `DATABASE_URL` and the same frozen snapshots. It defaults to a dry run. Append `--apply` to switch the PostgreSQL flag once the result matches the release plan.

```sh
node scripts/financial-cutover.mjs activate /PRIVATE/auth.sqlite /PRIVATE/membership.sqlite /PRIVATE/referrals.sqlite BATCH_UUID
```

5. Set `CORE_FINANCIAL_MODE=platform` and `CORE_BILLING_PORTAL_URL` to the approved HTTPS portal origin. Recreate the core services and confirm paid-through dates, credit balances, new awards and reversal history with controlled accounts. In this mode the core checks the PostgreSQL authority at startup. The legacy membership checkout stays closed and the membership page links to the new portal. Retain the coordinated snapshots and original keys.

For rollback, freeze both services again and let the referral outbox drain before taking new snapshots. Use the same command with `rollback` and the fresh snapshots. The command blocks changes with outstanding PostgreSQL live membership, checkout or paid-credit state. Reconcile that state before attempting rollback. Once the PostgreSQL switch is off, return the core services to `legacy`. The mirrored referral delivery source preserves awards and reversals during this transition.

## Complete external cleanup for approved erasure

During the approved platform erasure step, the worker can cancel supported provider-managed Stripe, Paddle and Paystack renewals. It checks the provider customer, subscription and environment, then re-reads the subscription to confirm future charges have stopped. A retry first reads the provider state. Paystack reusable authorizations are removed only after the provider confirms the exact authorization is inactive. Financial reconciliation is still required for uncertain payments, running charge attempts, active virtual accounts, store subscriptions and unsupported routes. The existing erasure completion remains gated on these obligations. [Paystack subscription states](https://paystack.com/docs/payments/subscriptions/) · [Paystack authorization API](https://paystack.com/docs/v2/api/customer) · [Stripe subscription updates](https://docs.stripe.com/api/subscriptions/update)

For Sumsub, the existing signed webhook can record a matching `applicantDeleted` event bound to applicant, local check and environment. Requests for deletion, deactivation and general status events do not produce a deletion receipt. An account owner can initiate removal through the Sumsub dashboard with the required permission. Default dashboard deletion can involve an archive period. [Sumsub deletion events](https://docs.sumsub.com/docs/user-verification-webhooks) · [Sumsub owner controls](https://docs.sumsub.com/docs/owner-account)

For Dojah, Smile ID or a Sumsub exception, use the vendor's approved support or privacy process. After independently confirming completed deletion, an operator with private database access can bind the evidence to the exact approved erasure request and check. Keep the provider confirmation in the restricted case archive. The command stores only its SHA-256 digest alongside the matching check and source. An open safety case or an active retention hold remains a separate blocker. [Dojah privacy process](https://dojah.io/privacy-policy)

```sh
node scripts/confirm-identity-cleanup.mjs /PRIVATE/current-auth.sqlite REQUEST_UUID CHECK_UUID DOJAH LIVE /PRIVATE/completed-provider-evidence
```

Retry the existing approved erasure job after the provider receipt is recorded. Work stays inside the private service network. Provider sandbox and production cleanup depend on the actual merchant and identity accounts, current configuration and provider receipts.

The disposable rehearsal passed dry run, staged import, activation, paid-through and points continuity, and rollback. GitHub passed all four verification jobs with 180 core tests at `66b3204`. The provider confirmation follow-up at `540065b` passed 143 backend tests and five backup checks locally. That follow-up requires explicit provider proof for cancellation, including distinguishing Paddle cancellation from a pause. [Verification receipt](evidence/2026-12-17/financial-cutover.json) · [GitHub run](https://github.com/dipsondolphin/DexxaDate/actions/runs/50091073183) · [Paddle subscription changes](https://developer.paddle.com/api-reference/subscriptions/pause-subscription/)
