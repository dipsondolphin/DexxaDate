# Background personal-data exports

Implementation and local QA completed 6 November 2026. **100% of this module's 12 defined acceptance checks pass.** This covers bounded background exports from the six current account stores. It does not complete the broader privacy/compliance area or sign off a production subject-access process.

Members open **My account → Privacy & data**, confirm their password and fresh MFA when enabled, and create a background export. They can leave and return, refresh progress, cancel/remove a file, or retry a failed collection with fresh credentials. Downloads require a second password/MFA confirmation. One current export per account and five requests per hour limit unnecessary collection. Safety and privacy controls remain available to Free accounts.

## File and consistency

The `.jsonl.gz` download is a gzip stream with a manifest on the first JSON line and one account-owned record on each subsequent line. Standard gzip readers support its concatenated gzip members. The manifest records all six stores, per-dataset counts, capture times and page SHA-256 values. Record lines contain `type`, `service`, `dataset` and `data`.

The fixed projections in `services/privacy-export.mjs` are shared with the older bounded synchronous JSON endpoint. They exclude passwords, salts, session-token hashes, MFA secrets/recovery codes, mailbox payloads, export keys, staff-only notes and other members' private submissions. Own export-request metadata is included. Peer-authored messages are excluded; shared connection references and the member's own reports remain in scope.

Each store is captured in one SQLite transaction into immutable encrypted pages. Later edits, inserts and retries cannot change that store's snapshot. The six stores are captured at different times; this is **not a globally atomic snapshot**. Capture times are explicit in the file. The final job becomes ready only after every store is collected and its page/byte/record totals agree. Download preflight authenticates every page and checks per-dataset counts before sending a file. A transfer interrupted by session expiry, cancellation or service failure can be truncated; the web client saves only a completed response.

## Private temporary storage

- Random 256-bit key per job; AES-256-GCM encrypted gzip pages, bound to job/store/page with authenticated additional data. No temporary plaintext export file is written.
- Job keys are envelope-encrypted with the auth service's `PRIVACY_EXPORT_KEY` (64 hex characters). The local launcher creates `.local/export-key`, only passes it to auth, and preserves it across restarts. Installer and Compose wiring are included. Existing deployments without that key can derive a purpose-separated envelope key with HKDF-SHA256 from `AUTH_EMAIL_KEY`. Without either valid key, background export routes return unavailable. Set a dedicated key for deployment; changing its source/key while files are pending requires cancelling those files and creating fresh exports.
- Domains receive the per-job key only in an internal request body after validating a current auth-issued job lease. They retain ciphertext and non-secret manifest metadata, not the job key. No key or personal content is logged or embedded in a URL/token. The pilot uses trusted internal service credentials and loopback/internal-network isolation; production transport/service-identity hardening remains separate work.
- All files expire 24 hours after the request, including failed work. Auth cleanup runs on startup, every minute and during member/worker access. Domain snapshots expire on startup, access and a minute timer. Stopped services clean up when restarted. Cancel/removal and credential-version changes remove auth chunks, snapshots and key envelopes; domain ciphertext may remain until its original expiry, with no download authority or recoverable key in active export tables. Job metadata is removed seven days after expiry; normal security-audit retention remains a separate policy decision.
- Account deletion requests immediately remove auth export artifacts and revoke access. Final erasure removes export snapshot/page records in all six stores. Native SQLite triggers deny late recreation for erased account IDs. This is active-store cleanup, not a claim of physical disk, WAL or backup destruction.

## Resource and recovery limits

Pages target 64 KiB / 100 records; a single encoded record must fit within 128 KiB. Limits are 16 MiB uncompressed per non-profile store, 96 MiB for profiles with retained media, 128 MiB combined per job, 64 MiB of encrypted snapshot pages per non-profile store / 128 MiB for profiles, 256 MiB of assembled encrypted chunks in auth, and 1,000 live key-bearing jobs. Limits produce explicit failures; no partial export is labelled complete. Larger requests need a managed support process, whose legal/operational policy remains outstanding.

The stateless `scripts/export-worker.mjs --watch` calls auth every two seconds. Each call leases one job for 120 seconds and processes one page (or an empty store). A committed page and cursor advance are atomic. Store snapshot replay is immutable; a worker crash, lost response or expired lease can resume without duplicate records. Failures back off and stop after five attempts on a step; the owner can retry before expiry. Requests above the storage/record limits fail immediately. A cancelled lease cannot commit a stale response. Internal worker traffic has a separate authenticated rate bucket.

Downloads use a POST with the normal bearer session and fresh password/MFA, never a public download URL. Auth, gateway and local web proxy stream with backpressure, private `no-store` headers and attachment disposition. Only the exact download route receives a 120-second deadline; other API deadlines stay bounded. The deployment nginx route disables response buffering and upstream retries. The browser receives a bounded Blob before saving it; maximum-size file memory/latency on physical low-memory phones remains production performance validation.

## Acceptance evidence

| Check | Evidence | Result |
| --- | --- | --- |
| Owner-only job list/actions and no service-token public bypass | export-integration.test.mjs | Pass |
| Password and fresh MFA on request/retry/download; replay rejection | export-integration.test.mjs | Pass |
| More than 1,000 records with immutable per-store snapshots | export-snapshot.test.mjs, export-integration.test.mjs | Pass |
| Account-bound authenticated encryption; no stored plaintext payload | export-snapshot.test.mjs, export-integration.test.mjs | Pass |
| Leases, concurrent claims, restart and expired-lease recovery | export-integration.test.mjs | Pass |
| Outage backoff, five-attempt failure and confirmed retry | export-integration.test.mjs | Pass |
| Six-store manifest, counts, private streaming through both proxies | export-integration.test.mjs | Pass |
| Corruption rejected before download; no partial success | export-snapshot.test.mjs, export-integration.test.mjs | Pass |
| Expiry, cancellation, credential rotation and request limits | export-snapshot.test.mjs, export-integration.test.mjs | Pass |
| Bounded records/storage and rollback of oversized capture | export-snapshot.test.mjs, explicit coordinator/storage guards | Pass |
| Deletion cleanup and snapshot resurrection fences in all six stores | erasure-integration.test.mjs, export-integration.test.mjs | Pass |
| Actual worker CLI, desktop/390 px layouts and browser download | export-integration.test.mjs, personal-data-export-mobile.jpg, personal-data-export-desktop.jpg | Pass |

The full backend regression suite passes **43 tests**. The TypeScript/production web build passes. UI QA used separate fictional databases at port 4273; screenshots are labelled by the surrounding local pilot context. Docker/nginx configuration is supplied but Docker is unavailable on this host, so container execution is unverified. No real member account was exported, altered or deleted during QA.

Broader privacy work remains: policy/notice rollout, lawful retention rules and legal holds policy, managed high-volume requests, backup/restore erasure, residency, provider contracts, operational staffing, key-management review, load testing and independent security/legal assessment. Android remains deferred. Private profile photos are now a completed module; see [private photos](PRIVATE-PROFILE-PHOTOS.md). Video introductions and 90-day original cleanup are now complete; see [video delivery](VIDEO-INTRODUCTIONS.md). Moderation enforcement and appeals are next.


## New PostgreSQL platform store (17 December 2026)

With `PLATFORM_PRIVACY_URL` configured on auth, both the immediate export and background exports include a seventh store, `platform`: verification status/checks, contact verifications, phone and ID-document verification dates, consents, payment orders and adjustments, memberships and billing periods, credits, store purchases, saved payment authorizations (no tokens), transfer accounts (no account details), reminders, push devices (no tokens), own blocks, restrictions, review outcomes and staff roles. Digests, encrypted payloads, provider tokens/customer codes, vendor resource keys and staff notes are excluded. The platform seals its pages with the job key using the same AES-256-GCM page format, captures them in one repeatable-read PostgreSQL transaction and validates every request against an auth-issued lease. The manifest then lists seven stores. Background progress reports the configured store count.
