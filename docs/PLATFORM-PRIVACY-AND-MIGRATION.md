# PostgreSQL privacy and legacy data migration · 17 December 2026

This update connects PostgreSQL to the existing account export/deletion workflow and provides a staged membership/referral-points import. It does not activate providers, deploy to the LAN/cloud, or switch the member financial authority.

## Account export and deletion

The core's synchronous export and durable encrypted background export include a seventh `platform` participant when `PLATFORM_PRIVACY_ENABLED=true` or `PLATFORM_ENABLED=true` is configured in the private **core Compose** environment. The API origin and exact private hostname allowlist use the existing bridge settings. The account authority persists this requirement in `privacy_required_stores`: removing a flag later cannot silently omit PostgreSQL. Preserve that database and its latch during upgrades. Missing required configuration stops startup; an unavailable participant prevents a complete export/deletion receipt.

The Nest internal endpoints verify scoped, expiring HMAC grants. Snapshot and erasure requests must also obtain a current account/job/lease permit from the account authority. Ordinary member sessions and anonymous requests cannot use them. Public gateway/portal internal-route restrictions remain in place.

Exports contain explicit member-owned billing, credits, reminder/device status, verification/consent and staged-import projections. Billing email is decrypted for its owner; encrypted payment credentials, device tokens, OTP/document digests, biometric objects, internal risk evidence and other reporters' submissions are excluded. Pages use AES-256-GCM, job/service/page binding and SHA-256 integrity compatible with the existing coordinator. Captures are immutable within the PostgreSQL transaction, bounded to 16 MiB, and expire after at most 24 hours. A 64 MiB temporary-store budget prevents unbounded accumulation. Older six-store background exports must be recreated after activation; they cannot download successfully as complete seven-store files.

Approved erasure waits for unresolved safety cases, verification work, external document-provider cleanup and unsettled/recurring financial obligations. Existing biometric cleanup is scheduled before erasure. A pending Dojah/Smile/Sumsub reference or unconfirmed financial cancellation blocks completion: this update does not invent a vendor deletion receipt or silently discard an active subscription. Operator/provider cleanup integration remains necessary for those cases.

After prerequisites pass, PostgreSQL removes verification/consent/proof data, blocks, owned reviews, snapshots, push devices and imported membership grants. It clears stored billing email, checkout links, authorization tokens and virtual-account detail. Necessary financial/audit records and staged point movements are unlinked to a new random pseudonym; their amounts/history stay immutable. These retained records are **pseudonymized**, not a claim of complete anonymity or approved statutory retention. Legal retention schedules and vendor policies still need approval.

An immutable account/job erasure fence prevents delayed writes or reimports under the erased UUID. Database guards cover owner/actor columns, related verification resources/callbacks, financial history and retained import records. Erased UUIDs are also excluded by trust access/visibility. The fence retains only technical account/job identifiers needed to prevent resurrection. Existing account sessions are revoked by the core deletion request. Ephemeral Redis challenges/tickets retain their existing bounded expiries; they cannot restore a revoked account session.

The old core worker verifies the PostgreSQL receipt before deleting the account authority. Consent withdrawal and every enabled external vendor's actual cleanup still require operational acceptance; local fixtures are not vendor acceptance.

## Staged membership and referral migration

Build the backend with `npm ci --ignore-scripts` and `npm run build` in `platform/`. Use coordinated, quiesced **private backup copies** of auth, membership and referrals, with the same member UUIDs. Keep `DATABASE_URL` in the operator's private environment. Then, from the repository root:

```sh
node scripts/migrate-legacy.mjs --auth-db /PRIVATE/auth.sqlite --membership-db /PRIVATE/membership.sqlite --referrals-db /PRIVATE/referrals.sqlite --batch YOUR_UUID
```

The default performs a database-backed dry run and prints only batch/hash/count/balance metadata. It refuses unknown/deletion-pending source owners, invalid plans/dates/UUIDs, missing original awards, duplicate reversals and erased PostgreSQL owners. Limits are 1,000 memberships and 5,000 movements per manifest; larger estates need a reviewed partitioned source snapshot, with complete award/reversal pairs. Source databases are opened read-only and never changed by this command.

Add `--apply-staged` to import in one serializable PostgreSQL transaction. Global import and member locks, immutable source hashes, unique source IDs and batch receipts prevent repeated awards. Identical retries reuse the receipt; another batch with unchanged rows adds nothing. Changed rows or a reused batch ID with different content stop for reconciliation. Held status, positive awards, linked negative reversals, paid-through dates and net point totals are preserved. Referral points remain non-cash and separate from BOOST/SUPER_LIKE/gift credits.

Staging writes `legacy_membership_grants` and `legacy_referral_credits`; it creates **no** active `entitlements`, paid credit movements, identity badges or staff roles. The legacy services remain authoritative. A later controlled cutover must freeze source financial writes, reconcile new activity/renewals and imported holds, select one authority, wire all benefit/redemption reads/writes, and rehearse rollback. Do not enable two subscription authorities or interpret staged rows as spendable benefits. This update completes import/reconciliation tooling, not live authority cutover.

## Deletion-aware recovery

Use a separate current trusted auth backup as the deletion ledger and a network-isolated PostgreSQL restore. Supply only private `RESTORED_PLATFORM_DATABASE_URL`; the helper deliberately does not fall back to the ordinary database URL.

```sh
node scripts/check-platform-restored-erasures.mjs --reference-auth /PRIVATE/current-auth.sqlite
node scripts/check-platform-restored-erasures.mjs --reference-auth /PRIVATE/current-auth.sqlite --apply-isolated
```

The first command verifies receipts and absence of restored owner/actor references. The second replays missing deletions using the same checks/cleanup rules. Any pending vendor/financial cleanup or a fence with inconsistent resurrected rows keeps the restore unverified. Keep it isolated and remediate; never expose an older restore because a backup checksum alone matched. A real deployed overlay/restore rehearsal remains an acceptance task.

## Pre-cutover reconciliation report

`scripts/reconcile-platform.mjs` is a read-only companion to the staged import. It opens the same private auth, membership, referrals and relationships backup copies read-only, reads PostgreSQL in one `READ ONLY` repeatable-read transaction from a private `PLATFORM_RECONCILE_DATABASE_URL`, and prints counts plus 16-character one-way fingerprints only (`writes: 0`).

```sh
node scripts/reconcile-platform.mjs --auth=/PRIVATE/auth.sqlite --membership=/PRIVATE/membership.sqlite --referrals=/PRIVATE/referrals.sqlite --relationships=/PRIVATE/relationships.sqlite --environment=LIVE
```

Exit 1 means a blocking conflict: paid legacy access plus an open platform entitlement in the same environment (two authorities), a platform staff role with no legacy staff record, a platform member unknown to the account authority, a sandbox identity pass counted in LIVE, or an erasure-fenced UUID that still exists in legacy auth. Exit 2 means missing inputs. Decision categories (legacy identity without a platform badge, unmapped or missing staff roles, referral/platform credits, paid legacy memberships not staged or staged with a different plan/status) need an approved mapping; the report never converts them. Credits under unknown UUIDs are counted as retained pseudonymous history from completed erasures. Run it after each staged import and again immediately before any authority switch.

Validation, 17 December 2026 (local container, Node 24.24.0, disposable PostgreSQL 16 migrated and seeded from this tree): the pure comparison test and the PostgreSQL CLI test (read-only, exit codes 0/1/2, dual-authority detection) passed 2/2 with `PLATFORM_RECONCILE_TEST_DATABASE_URL` set. It has not been run against operator snapshots.

## Validation and next work

The full core regression passed **178 tests**, including actual worker tests with a seventh contract participant. The expanded backend tests exercise real disposable PostgreSQL, the Nest HTTP authorization boundary, 1,205-row encrypted paging, ownership, immutable snapshots, erasure/fences, history protection, staged imports/retries/concurrency, reversals and recovery. Results and hosted CI are recorded in [dated evidence](evidence/2026-12-17/README.md).

[All four hosted verification jobs passed](https://github.com/dipsondolphin/DexxaDate/actions/runs/50040555154) at runtime commit `c08ba9f`. A later financial-retention regression brings the full local backend suite to 137 tests; it changes tests/evidence only. [The exact hosted receipt](evidence/2026-12-17/github-privacy-migration.json) distinguishes those counts.

Next: deploy the joint build with the required-store latch enabled, finish approved provider cleanup contracts, perform staged imports on coordinated operator snapshots, then implement/rehearse single-authority cutover. The original launch ledger keeps its existing IDs/status; these fixture checks do not complete live deletion, payment, recovery or device acceptance.
