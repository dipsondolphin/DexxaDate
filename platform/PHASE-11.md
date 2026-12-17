# Phase 11 — deployment and release preparation

This update prepares an **isolated LAN preview** of the new PostgreSQL/Nest/Next.js services. It does not replace the current member site, migrate subscriptions, enable external providers, or certify public launch readiness.

## Delivered

- Multi-stage Docker builds for Nest, its separate migration job, and the Next.js standalone server; app processes run as non-root with read-only filesystems and bounded memory/process counts.
- Separate PostgreSQL and password-protected persistent Redis, with no database/API ports published to the LAN. The preview reuses the private core network only for existing account/profile APIs.
- A separate HTTPS edge on **8444**. The existing site remains on **8443**. The preview uses its own local certificate authority; trust that public certificate on test devices before signing in.
- Mounted configuration secrets protected by a private `0700` directory. Secret files are readable inside explicitly authorized containers; they are excluded from Docker build contexts and release archives. Test/live credentials and databases stay separate.
- Exact, opt-in private service DNS allowlists for Docker communication. HTTPS/loopback restrictions remain the default elsewhere. The preview fixes the portal's private IP so forwarded client addresses are trusted only from that process.
- Manifest-verified staging, serial builds for the small server, schema migration/seed/invariant checks, liveness/readiness gates and an anonymous HTTPS acceptance batch.
- Streaming AES-256-GCM database backups using a separate key. PostgreSQL's exported snapshot keeps the dump and table fingerprints consistent without stopping member writes.
- A restore rehearsal in a temporary, network-isolated PostgreSQL container. Authentication is checked before restoration; every table's row count and canonical SHA-256 fingerprint must match. The original database is never restored over.
- Private image receipts, an image-only preview rollback utility, and a resource snapshot after startup. Database rollback is never automatic.
- A Docker test stack with disposable databases and a single complete backend/backup test runner.

## Local validation

| Check | Result |
| --- | --- |
| Backend build, migrations twice, seed twice, SQL invariants | Passed |
| Backend tests, including startup with AWS disabled/unconfigured | **120 passed / 17 suites** |
| Backup authenticated encryption, corruption detection, SQL fingerprint checks | **5 passed** |
| Configuration generation, key preservation, unsafe/partial input rejection | **5 passed** |
| Web request-size tests, including chunked and UTF-8 bodies | **2 passed** |
| Standalone web production build, JS/CSS assets, CSRF/cookies/routes smoke | Passed |
| Ubuntu Docker builds, schema checks and container health | Passed on release `ffdf8e1e22cb` |
| LAN HTTPS acceptance | **11 passed**, including 48 requests at 8 clients |
| Encrypted PostgreSQL backup and isolated Docker restore | Passed; **52 tables**, all row counts and SHA-256 fingerprints matched |

The local crypto/SQL tests and the Ubuntu Docker restore are separate results. The restore used a temporary network-isolated database and did not replace the preview database. At 09:38:57 UTC on 6 December 2026, the deployment receipt recorded the entire batch as passed. A separate SSH read verified that receipt and confirmed HTTP 200 from the health endpoint with certificate verification enabled. The health burst measured median **21.69 ms** and p95 **35.9 ms**; this is an anonymous LAN smoke measurement, not authenticated user capacity.

## Ubuntu launch

The first Ubuntu run built the images and started healthy PostgreSQL, Redis, migration, API and portal services. The edge health probe failed even though the LAN HTTPS health endpoint returned 200. The recovery update replaced that probe with certificate-verified curl using the configured hostname and a loopback connection. The corrected launcher subsequently passed startup, all 11 HTTPS checks and the encrypted restore rehearsal. A sanitized `platform-preview/deployment-status.json` records the release, running/completed status, HTTPS results and restore outcome; it contains no credentials.

The current preview is **https://192.168.100.68:8444/**. The existing member site on **8443** remains available. All external paid/identity integrations remain disabled; authenticated member acceptance, legacy cutover and the public release gates below remain separate work. The deployed source archive stays immutable; this document records evidence obtained after deployment.

The uploaded release is immutable and verified against `SOURCE-SHA256.json`. Preparation identifies the account signing configuration through a scoped, non-member proof, preserves existing signing/encryption keys, generates new database/Redis/backup keys privately, and leaves every paid/identity provider off.

Run the prepared launcher on Ubuntu:

```bash
bash "$HOME/dexxadate-lan/incoming/start-platform-preview.sh"
```

It requests sudo because this server does not grant the SSH user access to the Docker socket. The launcher builds serially, deploys only the `dexxadate-platform-preview` project, runs SQL checks, exports the new public CA, checks HTTPS and access boundaries, performs a 48-request/8-client health burst, and rehearses an encrypted backup restore. It does not ask for permission between tests.

After success, the preview is `https://SERVER_LAN_IP:8444/`. Its public CA is at:

```text
~/dexxadate-lan/platform-preview/preview-root-ca.crt
```

The encrypted dumps, restore receipts, image receipts and capacity snapshot remain under the private `platform-preview` directory. Preserve a protected copy of `PLATFORM_BACKUP_KEY` outside this VM before relying on those backups. Never publish or attach `config/platform.env`, `config/portal.env`, `postgres-password` or `redis.conf`.

## Re-run checks or back up

From the uploaded release directory, with the same existing Node runtime on PATH:

```bash
sudo python3 ops/platform/deploy.py --config-dir "$HOME/dexxadate-lan/platform-preview/config" --preflight-only
sudo python3 ops/platform/check-preview.py --config-dir "$HOME/dexxadate-lan/platform-preview/config" --ca-file "$HOME/dexxadate-lan/platform-preview/preview-root-ca.crt"
sudo env PATH="$HOME/dexxadate-lan/runtime/node-v24.22.3-linux-x64/bin:$PATH" node ops/platform/backup.mjs --config-dir "$HOME/dexxadate-lan/platform-preview/config" --rehearse
```

To restore **previous preview app images**, use a complete `before-*.json` receipt from a later upgrade:

```bash
sudo python3 ops/platform/rollback.py --config-dir "$HOME/dexxadate-lan/platform-preview/config" --receipt /ABSOLUTE/PATH/TO/PRIVATE/RECEIPT.json
```

The first preview installation has no earlier image set to roll back to. Rehearse a real version-to-version rollback when a compatible second release exists. The utility does not undo migrations or expose an older database. Backward compatibility and deletion/erasure overlays must be reviewed before any database recovery can serve members.

## Complete test stack

This stack has no published database ports or real provider credentials:

```bash
docker compose -f compose.platform-test.yaml up --build --abort-on-container-exit --exit-code-from test
docker compose -f compose.platform-test.yaml down
```

For an already provisioned disposable PostgreSQL/Redis pair, run `npm run build` in `platform`, set `PRICING_TEST_DATABASE_URL`, `BILLING_REDIS_URL` and `TRUST_TEST_REDIS_URL`, then run `node scripts/test-all.mjs`. Never point this runner at member databases.

## Public release and Coolify gates

The standalone Dockerfiles can be built by Coolify. The supplied `compose.platform.yaml` is deliberately for the existing LAN environment: it expects `solace-lan_services` and binds a private IP. Do not publish it unchanged as a new public application. A public rollout needs:

1. A public HTTPS hostname and trusted certificate, controlled proxy headers, a private core-service network, immutable image references, secret injection, external monitoring and off-host backups.
2. An explicit, reconciled import/cutover of legacy memberships, credits, identity/badge state and staff roles. Never run two independent subscription authorities for the same members.
3. Real provider and store sandbox acceptance from [Phases 6–10](PHASES-6-10.md), approved country/price/rate-card settings, webhook delivery/replay/reconciliation and account recovery.
4. Verified export/erasure participation for the new database and biometric vendors, incident response, retention and cross-border/legal approval. Keep unapproved biometric/ID features disabled.
5. Authenticated discovery/chat/payment workloads at an agreed target concurrency, mobile network tests and device camera/identity/restore tests. The small anonymous health burst is a smoke baseline, not a user-capacity claim.
6. A real application rollback rehearsal against this database version and a recovery rehearsal applying completed deletion records to an older backup before access is restored.
7. Native store review, privacy disclosures, product subscriptions, purchase/restore/account-switch scenarios, signing and release packaging. **Android packaging remains last.**

The preview's image builds need at least 5 GiB free Docker storage and 1800 MiB available RAM; these are build preflight limits, not evidence that the full platform fits a 10 GB server at production scale. Retained images, uploads, PostgreSQL, Redis and encrypted backups need a measured storage/retention budget.
