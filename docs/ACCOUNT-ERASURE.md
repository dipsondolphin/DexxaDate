# Account-owned data erasure module

**Implementation acceptance: complete, 13 of 13 defined checks passed.** This is the account-owned erasure workflow for the current six live account stores. It is not a declaration that all Privacy & Data, enterprise compliance or the whole platform is complete. Further Android work remains deferred.

## Completed acceptance checks

| Check | Result | Evidence |
| --- | --- | --- |
| Member request requires password and fresh MFA when enabled, revokes all sessions and hides new discovery | Passed | privacy integration test |
| Cancellation before the first destructive step cancels queued work and requires a fresh sign-in | Passed | privacy and erasure integration tests |
| Only a live Global Admin role with an authenticator-confirmed session can review requests | Passed | erasure integration test; browser MFA sign-in |
| Decisions require password, fresh TOTP, a current record version and a decision note; permanent approval also requires typed confirmation | Passed | erasure integration test; web confirmation controls |
| Retention holds stop approval/processing and survive cancellation/re-request | Passed | erasure integration test |
| Unresolved safety cases and active third-party reservations block erasure before removal | Passed | erasure integration test |
| Each destructive participant call requires a current, account-bound coordinator lease permit; public gateways reject service identities | Passed | erasure integration test |
| Concurrent claims, expired leases, auth restart and lost participant responses recover without duplicate removal | Passed | erasure integration test |
| Transient failures use bounded exponential retries; failed/blocked jobs require a fresh authorized retry | Passed | erasure integration test |
| Completion requires matching receipts from all five domain participants before auth is erased last | Passed | erasure integration test; completed browser receipt |
| Database write fences prevent in-flight requests from recreating erased account records in all six stores | Passed | erasure integration test |
| Other members' authored messages, earned credits and booking history remain intact with anonymized counterpart references | Passed | erasure integration test |
| Staff queue/detail/hold/confirmation/receipt screens work on desktop and phone layouts; worker executable and local startup operate | Passed | browser QA, production web build, worker CLI test and local heartbeat |

## Workflow

The member requests deletion under **Privacy & data**. Auth immediately disables access and records the request. Global Admin opens **Staff workspace → Account deletion**, checks related cases and retention obligations, then applies a hold or approves permanent erasure. Every decision requires a fresh password and authenticator code; recovery codes cannot authorize staff erasure decisions. An active hold blocks approval. Releasing a hold returns the request to review and requires a new explicit approval before processing.

The durable job first checks every participant. The destructive sequence is hospitality, relationships, profiles, referrals, membership, then auth. A worker processes one step per call, using a two-minute lease and recording each receipt in the coordinator database. Another worker cannot claim the same live lease. Each domain validates its permit with auth, performs its removal and receipt write in one transaction, and returns the same receipt on an authorized retry. Auth is erased only after every preceding receipt matches the account and job.

The member may cancel while review/checks are pending or approved work has not started removal. Once the first destructive step claims the request, cancellation and new holds are unavailable. Transient failures retry up to five times per step, with delays starting at two seconds and capped at five minutes. Failed or blocked jobs remain visible and require a fresh authorized retry after the problem is resolved. They never masquerade as completed erasure.

## Removal and retained records

- Auth removes the account, password/salt, sessions, factors/recovery codes, challenges, email actions/outbox, owned security activity and preference data. Review notes associated with the erased account are cleared. Operational request/job references are anonymized.
- Profiles removes the detailed profile and related hidden-suggestion references.
- Relationships removes authored messages, own tickets/reports, reads, notifications and owned safety activity; removes staff access; closes and anonymizes shared connections. Other participants' authored messages and resolved case submissions remain their records. Open safety cases prevent processing.
- Referrals removes the invitation code, referral records, owned credits and related review decisions. It anonymizes a deleted reviewer's actions on other referrals. Another inviter keeps the original credit and any linked reversal with an anonymized invitee reference.
- Membership removes owned tier/usage/quote records. Other members' consumed allowances retain their count with an anonymized target reference.
- Hospitality removes owned applications, quotes, bookings and unused listing inventory. Active customer reservations prevent processing. Historical customer reservations retain minimal dates/prices and a generic, unpublished **Former venue** record with the former owner's listing details removed.

Each store retains a minimal technical denylist: opaque account UUID, fingerprint, job UUID and erasure timestamp. This prevents stale writes or copied IDs from recreating the account. These are retained technical records, not proof of physical media destruction. Future backups/restores must preserve and apply the denylist before data is served. A new registration with the released email receives a new identity and inherits no previous data or privileges.

## API and worker

- `GET /api/auth/privacy/staff/requests?before=CURSOR`: Global Admin queue, 30 requests per page, worker heartbeat.
- `GET /api/auth/privacy/staff/requests/:id`: current request, hold, job progress, six-store receipts and recent review history.
- `POST /api/auth/privacy/staff/requests/:id`: `action` (`hold`, `release`, `approve`, `retry`), `version`, `password`, fresh `code`, and a 10–1000 character `note`. Approval also requires `confirmation: "APPROVE PERMANENT ERASURE"`.
- Internal `/internal/privacy/run`, `/internal/privacy/permit` and per-service `/internal/privacy-erasure/check|erase` routes require narrowly checked service identities; they are not public gateway routes.

`npm run start:local` starts the worker alongside the local services. For a separately managed worker, configure the same `TOKEN_SECRET` and `AUTH_URL`, then run:

```sh
node scripts/erasure-worker.mjs
node scripts/erasure-worker.mjs --watch
```

The first command processes at most one step. Watch mode polls every two seconds and prints job/step/status only. Docker Compose includes a stateless worker with only the internal service network and read-only source mounts. Docker runtime has not been verified on this workstation. No request is approved automatically, and no real account was erased during validation.

## Scope boundary and next module

The subsequent **background personal-data exports** module is now complete; see [its scope and acceptance evidence](PERSONAL-DATA-EXPORTS.md). Private profile photos are now a completed module. Video introductions and 90-day original cleanup are now complete; see [video delivery](VIDEO-INTRODUCTIONS.md). Moderation enforcement and appeals are next. Broader privacy work still requires policy/consent rollout, lawful retention and hold decisions, review of personal information in third-party-authored evidence, backup/restore erasure integration, data residency, future external media/payment erasure adapters, operational staffing and independent privacy/security assessment. Current databases have no live identity/media/payment provider stores. These limitations remain tracked in the full platform checklist.

Validation: all 41 backend tests pass; web TypeScript/production build passes; isolated browser QA verifies MFA-gated staff access, held/pending/completed states, explicit approval fields and a completed 6/6 receipt. Phone layout was checked at 390×844 without horizontal overflow. No Android build or native code change was made for this module.


Identity provider sessions, when present, are cleaned up before the final local-auth deletion receipt. The identity worker requests and confirms provider redaction; pending/unavailable cleanup leaves auth erasure retryable. Reviewed retention holds pause new provider cleanup requests. Identity-owned metadata is erased and late writes are fenced. This does not claim destruction of unreviewed provider backups or physical backup copies. See [identity cleanup operations](IDENTITY-VERIFICATION.md).


## New PostgreSQL platform participant (17 December 2026)

When `PLATFORM_PRIVACY_URL` is set on the auth service, the additive NestJS/PostgreSQL platform joins as a seventh participant named `platform`. Without it, behavior is unchanged and the platform must hold no member data. The sequence becomes checks, hospitality, relationships, profiles, referrals, membership, **platform**, auth, so both billing stores stop renewals before the account record is removed. The platform needs `PRIVACY_AUTH_URL` (the auth origin) to validate each job lease; if either side is missing or unavailable the job retries and never completes partially.

- Readiness blocks with `active_subscription` (an auto-renewing platform subscription; the member cancels it first, store subscriptions in the App Store/Google Play), `payment_in_progress` (an unresolved checkout attempt from the last 48 hours) or `unresolved_safety_cases` (open trust review about the member). Staff retry after it is resolved.
- Vendor-held verification media is purged first: erasure sets outstanding liveness/face resources due now and returns `vendor_cleanup_pending` until the trust worker has deleted them.
- Removed: contact challenges, consents, phone/ID-document proofs, risk signals, push devices, saved payment authorizations, transfer accounts, verification status, store-customer polling, reminders, blocks in either direction and export snapshots.
- Retained but pseudonymized with the erasure job ID: payment orders (encrypted email removed), attempts (checkout data removed), memberships (auto-renew off, customer code removed), store purchases, credit ledger, verification checks (provider reference, country, document type and photo IDs removed), revoked staff roles, closed review cases, restrictions and the access audit. The credit ledger and audit log stay append-only; a database trigger permits only this pseudonym change inside the erasure transaction.
- A PostgreSQL fence stores the same account fingerprint as the other stores and rejects later inserts/updates for the erased account in every member-keyed table (late webhooks, retries, restores).
- Known limits: encrypted provider webhook payloads are kept under their retention policy; vendor-side applicant records (Dojah/Smile/Sumsub) and RevenueCat customers need provider deletion procedures; deletion-aware restore checks for the PostgreSQL backup are not yet automated.

Evidence: `platform/tests/privacy.integration.cjs` (4 checks) and the cross-stack `tests/platform-privacy-integration.test.mjs`, which runs the real auth coordinator and platform against PostgreSQL.
