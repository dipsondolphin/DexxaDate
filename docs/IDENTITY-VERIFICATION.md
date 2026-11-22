# Identity verification integration · 2026-11-06

The local backend/web integration and its acceptance checks are implemented. **Live identity verification is not activated or externally validated.** The normal preview stays in `off` mode and does not collect identity documents. Fictional provider tests exercise both live-shaped and sandbox-shaped responses in isolated databases; they are not real Stripe verification results.

## Implemented acceptance checks

- [x] Dedicated, mode-matched restricted provider key, signing secret, stable document-fingerprint key, HTTPS origin, country scope and explicit live activation gates.
- [x] Current password, unused MFA proof when enabled, explicit consent and notice-version recording before a new attempt.
- [x] One outstanding check, stable client/request IDs, provider idempotency keys and a five-attempt daily limit.
- [x] Fixed HTTPS Stripe API endpoint, pinned API version, bounded responses/deadlines and no followed redirects.
- [x] Hosted document flow requiring camera capture and a matching selfie; no app document-upload endpoint.
- [x] Owner-only continuation link on the exact approved provider origin; return links never grant verification.
- [x] Exact-byte webhook signature verification, five-minute past/future tolerance, mode checks and durable event replay handling through both proxies.
- [x] Server retrieval and strict session/account/attempt/report binding before interpreting a result.
- [x] Confirmed document/selfie checks, valid adult-age evidence, document details and expiry checks before approval.
- [x] Secret-protected document fingerprint rejects reuse of the same document by another account.
- [x] Test outcomes, old token claims and a bare database `verified` flag cannot create live verification authority.
- [x] Current live adult attestations govern discovery/media and both participants' new messages/progression. Approval/revocation requires fresh sign-in; deadlines do not resurrect old tokens.
- [x] Live underage results restrict the account while retaining the existing private appeal/privacy portal.
- [x] Paged staff review, fresh-password/TOTP revocation/recheck controls and staff-target/self-revocation restrictions. Staff cannot manually grant a badge.
- [x] Durable worker leases, provider retries, credential-change cancellation and worker heartbeat.
- [x] Consent withdrawal and approved erasure queue provider redaction; local auth erasure waits for confirmed provider cleanup. Reviewed retention holds pause new cleanup work.
- [x] Minimal personal-data export projections, local erasure cleanup and database resurrection fences.
- [x] Desktop/390-pixel browser QA: consent, queued processing, approved-origin handoff, sandbox result remaining unverified, return-to-sign-in and disabled-provider screens.
- [x] All 60 regression tests pass. Expanded identity/erasure tests pass. TypeScript, production build and offline shell generation pass.

Screens: [mobile introduction](identity-introduction-mobile.jpg), [secure handoff](identity-handoff-mobile.jpg), [sandbox result](identity-test-result-mobile.jpg), [activation pending](identity-activation-pending-mobile.jpg), [desktop](identity-verification-desktop.jpg).

## Live activation still required

- [ ] Complete provider/business onboarding and confirm actual country/document coverage.
- [ ] Configure real restricted Identity credentials, required permissions, signing secret and a production HTTPS public origin.
- [ ] Review biometric/privacy notices, lawful processing, provider retention, country restrictions and support/review procedures.
- [ ] Register and verify delivery to the production HTTPS webhook endpoint.
- [ ] Run approved provider sandbox integration and live end-to-end validation, including permissions for the required private result fields.
- [ ] Complete production security review, monitoring, database/backup encryption and staffed review/recovery operations.

No account is verified by configuring the provider or by completing a sample UI. Government/education/profession checks, cross-document duplicate-person detection, independent deepfake detection and global operational coverage are not claimed as complete. AI remains inactive. Android remains deferred.

## Provider contract and activation

The adapter uses [Stripe Verification Sessions](https://docs.stripe.com/api/identity/verification_sessions/create), requesting `document.require_matching_selfie=true` and `document.require_live_capture=true`. Results are retrieved server-side using the [documented private-result expansions](https://docs.stripe.com/identity/access-verification-results): date of birth, document number and expiration date. These require appropriate restricted-key permissions; missing evidence yields `needs_review`, never a badge.

Use [ops/identity.env.example](../ops/identity.env.example). Required variables:

| Variable | Purpose |
| --- | --- |
| `IDENTITY_MODE` | `off` by default; explicitly choose `test` or `live` |
| `IDENTITY_LIVE_ENABLED` | Must equal `true` for live mode |
| `IDENTITY_PUBLIC_URL` | Approved HTTPS origin, without credentials, query or path |
| `IDENTITY_COUNTRIES` | Comma-separated country codes reviewed for this deployment |
| `STRIPE_IDENTITY_SECRET_KEY` | Dedicated `rk_test_…` or `rk_live_…` restricted Identity key matching mode |
| `STRIPE_IDENTITY_WEBHOOK_SECRET` | This deployment's endpoint signing secret |
| `IDENTITY_FINGERPRINT_KEY` | Dedicated persistent 32-byte hexadecimal HMAC key |

Keep provider keys exclusively in auth. The local launcher strips them from other service/worker environments and persists an ignored `.local/identity-key` when no explicit fingerprint key is supplied. Keep that key stable and protect backups: changing it without migration weakens detection across old/new document fingerprints. Never paste real credentials into documentation, browser storage, URLs or source files.

The API is pinned to `2026-10-28.endive`. Revalidate the provider contract before changing it. Hosted continuation links must use HTTPS on exactly `verify.stripe.com`, a `/start/` path and no alternate port/credentials. They are returned only to the authenticated owner and remain in memory; client secrets and hosted URLs are not stored in the database or exports.

Normal `off` mode has no input form or identity file uploads. Test mode is visibly labeled and can only finish as `test_verified`. Live activation requires the separate explicit switch plus matching credentials. A provider-shaped live result in an isolated fixture is solely a test of application behavior.

## Authority and safety behavior

Auth stores minimal attestations: account/attempt references, provider, live/adult flags, a protected document fingerprint, approval time and deadline. The raw account flag and JWT claim are insufficient: every service receives current authority from auth. Verification lasts at most one year and no later than document expiry. Existing manually flagged pilot accounts require a current attestation before gaining verified-member privileges.

Provider results must match the stored provider session, account `client_reference_id`, attempt metadata, live/test mode, document type and verification report. Required document/selfie statuses and camera/selfie options must pass. Missing/invalid birth dates, unsupported details and unavailable private fields require review. Expired documents and exact-document reuse fail. Country scope is a deployment allowlist, not a claim of worldwide provider eligibility.

The webhook only schedules authoritative retrieval; a signed `verified` payload cannot directly approve an account. Event IDs with changed bodies conflict. Invalid/stale/future signatures and mismatched modes fail. Unknown sessions are acknowledged without creating records. A signed redaction event immediately withdraws any authority belonging to that exact attempt, then queues provider confirmation. Old attempts cannot revoke a newer attestation.

New messages, acceptance and relationship progression require current verification on the relevant participants. Existing own safety/reporting history remains available under the existing authorization rules. Approval revokes pre-verification sessions; a fresh login obtains the new authority. Staff withdrawal or member withdrawal revokes affected authority immediately. Credential-version changes while an unfinished check is processing prevent approval and queue cleanup.

A confirmed live underage result also creates a system account restriction and member-visible decision. This is a trusted identity-age enforcement path, separate from manually report-backed sanctions. The existing Account decisions & appeals portal still permits review requests and privacy access. Lifting the restriction alone cannot grant a verified badge; a new eligible provider check remains required. Identity checks do not attest a member's gender, profession, criminal history or future conduct.

## API

Authenticated routes use the existing account Bearer token. Expected failures include 400 validation, 401 expired/revoked session, 403 proof/role, 404 ownership, 409 changed state, 429 daily limits and 503 provider/configuration availability.

| Method and path | Input / behavior |
| --- | --- |
| `GET /api/auth/identity` | Provider availability, mode, notice, allowed countries, own current authority, latest 10 attempts/notices and worker readiness |
| `POST /api/auth/identity/sessions` | UUID `clientId`, approved `country`, `consent:true`, exact `noticeVersion`, current `password`, unused MFA `code` when enabled |
| `POST /api/auth/identity/sessions/:id/continue` | `{}`; owner-only current hosted link after provider revalidation |
| `POST /api/auth/identity/sessions/:id/refresh` | `{}`; schedules a bounded worker recheck, returns current stored status |
| `POST /api/auth/identity/sessions/:id/withdraw` | Current `version`, password and unused MFA proof; queues provider cleanup and removes that attempt's authority |
| `POST /api/auth/identity/webhook` | Public provider endpoint; exact raw body, valid `Stripe-Signature`, mode matching and replay protection |
| `GET /api/auth/identity/staff?filter=all\|needs_review\|pending_redaction&before=cursor` | Current MFA-protected Global Admin/Admin/Security role; 30-item cursor page of minimal records |
| `POST /api/auth/identity/staff/:id/recheck` | Current version, internal note (10–2,000), password and fresh TOTP; rechecks unfinished cases without manual approval |
| `POST /api/auth/identity/staff/:id/revoke` | Same proof; removes that current attestation, revokes sessions and requests provider cleanup. Staff targets require separate governance |

The internal worker endpoint is scoped and blocked at the public gateway. Relationships provides the live staff-role authority; its outage fails staff access closed. Ordinary members cannot access review queues. No document image, full ID number, date of birth, face image or address is exposed to staff in this app. Provider-side manual investigation requires separately controlled provider access.

## Workers, cleanup and operational limits

`node scripts/identity-worker.mjs --watch` checks queued work through auth; the local launcher now starts it automatically. Docker Compose includes a stateless worker and auth-only outbound Identity network/configuration. Docker execution is not verified on this host. Production egress should additionally restrict auth to required provider destinations.

Processing uses one leased record at a time, bounded provider requests and exponential retry delays. Input checks are polled less frequently than processing checks. Workers retain no provider keys; only auth makes provider requests. Provider responses are held transiently in memory, never logged/stored as raw documents or birth dates. Case/audit metadata remains in the auth SQLite store and needs production volume/backup encryption and reviewed retention.

Consent withdrawal, changed credentials on unfinished checks, expiry of an unfinished attempt, provider redaction, and approved account erasure can queue cleanup. [Provider redaction is asynchronous](https://docs.stripe.com/api/identity/verification_sessions/redact); the UI shows its pending state. A processing verification may need to finish before it can be redacted. The final local-auth erasure step waits until every owned provider session has confirmed redaction. Provider failure or a disabled/mismatched provider configuration must not produce a false deletion receipt. Existing erasure retries can enter manual-retry state while long provider cleanup continues.

Reviewed holds pause new provider cleanup requests. They do not recall a request already sent or restore previously removed records. Raw identity evidence at the provider follows the reviewed provider retention policy; the profile-photo/video 90-day original-file policy is a separate system. Normal successful-check provider retention is not yet governed by an approved production schedule.

Creating a remote session uses a stable idempotency key. If its response is lost, the worker retries that key within a bounded recovery window. An unresolved creation after 23 hours requires an operator to locate/reconcile it with the provider; the app does not silently create another potentially orphaned session. Do not switch provider modes/keys while unresolved sessions require cleanup. Settle test sessions before production migration.

Exports include the member's consent/status/history and minimal attestation dates, excluding protected document fingerprints, raw private results, provider URLs/secrets and internal staff notes. Final erasure removes owned attempts, attestations, events, notices and audit data; staff attribution on other members' retained audit records is anonymized. Database fences deny late writes for erased accounts.

Tests: `tests/identity-provider.test.mjs`, `tests/identity-store.test.mjs`, `tests/identity-integration.test.mjs`. The HTTP fixture preload exists only in test/ignored QA launchers; production has no alternate provider URL, simulation endpoint or manual badge-grant route. Browser QA used fictional accounts and a simulated provider, without opening Stripe or submitting real documents.
