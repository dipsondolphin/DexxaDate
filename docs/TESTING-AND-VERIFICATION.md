# Reproducing the project checks

Start with [CLAUDE.md](../CLAUDE.md) and the [handoff](PROJECT-HANDOFF.md). Commands below run isolated source/fixture tests unless a LAN/provider exercise is explicitly named. Historical results are dated in [evidence](evidence/2026-12-06/README.md); they are not fresh results for your checkout.

## Fresh clone and core application

Use Node 24 and npm, Git, and working FFmpeg/FFprobe on PATH. Windows PowerShell can use `npm.cmd`. Clone the private repository with an account that has access:

```sh
git clone https://github.com/dipsondolphin/DexxaDate.git
cd DexxaDate
git checkout main
npm ci
npm run build:core
npm run build
node --test --test-concurrency=1 tests/*.test.mjs
node scripts/restore-drill.mjs --fixture
node scripts/verify-handoff.mjs
```

`npm run build` is required before the tests: about 21 integration tests start `server.mjs`, which serves the sample build from `dist/`. Without it they fail with `Startup failed` (reproduced 17 December 2026; the manual GitHub workflow now runs this step too). Set `FFMPEG_PATH` and `FFPROBE_PATH` explicitly if the encoders are not on PATH. The serialized test command matches the recorded acceptance harness and avoids competing media/service test peaks. Tests create their own temporary stores and fictional records. Do not substitute member databases or merchant live credentials.

`npm run build` builds the sample/demo experience. `npm run build:core` builds the actual member app into `dist-core/`. The existing local-stack launcher expects `dist/`; to inspect local source, follow [README](../README.md) or the installer/build-mode instructions rather than assuming the two build outputs are interchangeable.

## Full new backend with Docker

Docker Engine and the Compose plugin are required. The test stack publishes no database ports and uses disposable, explicitly fictional credentials. It never calls real payment/identity providers.

```sh
docker compose -f compose.platform-test.yaml up --build --abort-on-container-exit --exit-code-from test
docker compose -f compose.platform-test.yaml down
python3 -m unittest discover -s ops/platform -p test_prepare.py -v
```

The test image compiles Nest/Prisma, repeats migrations and seeding, verifies SQL constraints, runs all backend Jest tests and the backup crypto/SQL checks. PostgreSQL uses temporary storage. Remove only this test project; never use broad Docker prune or delete another deployment's volumes.

For already provisioned **disposable** PostgreSQL and Redis, set these private environment entries:

```dotenv
PRICING_TEST_DATABASE_URL=YOUR_DISPOSABLE_POSTGRES_URL
BILLING_REDIS_URL=YOUR_PRIVATE_TEST_REDIS_DB_0
TRUST_TEST_REDIS_URL=YOUR_PRIVATE_TEST_REDIS_DB_1
```

Then:

```sh
cd platform
npm ci --ignore-scripts
npm run build
node scripts/test-all.mjs
```

This runs actual PostgreSQL/Redis transactions and fixture provider HTTP responses. A passing adapter test is not a live provider decision, payment settlement or delivered callback.

Use a **fresh** disposable database and Redis for each full backend run. Re-running the suite against a database that already holds a previous run's rows produced six false failures in `checkout.integration.cjs` (duplicate fixture provider transaction IDs) on 17 December 2026; the same code passed on a fresh database.

### Cross-stack privacy and reconciliation checks

The new platform takes part in account export/erasure. With a built platform (`cd platform && npm run build`) and a migrated, seeded disposable database:

```sh
PLATFORM_PRIVACY_TEST_DATABASE_URL=YOUR_DISPOSABLE_POSTGRES_URL node --test tests/platform-privacy-integration.test.mjs tests/platform-reconcile.test.mjs
```

This starts the real auth coordinator and member services with the real platform, then checks immediate and background exports (seven stores) and a full erasure with platform blocking, receipt and fence. Without the variable the database-backed cases are reported as skipped, not passed; the dataset-name consistency and pure reconciliation checks still run.

Before any cutover, run the read-only reconciliation against copies or read-only replicas:

```sh
PLATFORM_RECONCILE_DATABASE_URL=READ_ONLY_URL node scripts/reconcile-platform.mjs --auth=auth.sqlite --membership=membership.sqlite --referrals=referrals.sqlite --relationships=relationships.sqlite --environment=LIVE
```

Exit 0 means no blocking conflicts, 1 lists blocking conflicts (paid access in both billing authorities, platform-only staff privilege, platform data for unknown accounts, sandbox identity badges in a live environment), 2 means missing inputs. It prints counts and one-way fingerprints only and writes nothing.

## Next.js portal

```sh
cd web-next
npm ci
npm run build
node --test scripts/body.test.mjs
node scripts/smoke.mjs
```

Smoke starts the actual standalone server with fictional upstream services, verifies referenced assets, CSRF/private cookies, route isolation, camera/identity entry pages and logout, then stops its own processes. It does not request a real camera, purchase or identity check.

## Native source, with Android release deferred

```sh
cd mobile
npm ci
npm run typecheck
npm test
```

These are source/policy checks, not APK/device/store acceptance. Existing Android source/custom security configuration is versioned. Android SDK, Gradle/JDK and device setup must match the checked-in native/Expo versions. Local SDK paths, caches and signing keys are ignored.

If building a local preview, create an ignored **development-only** debug keystore when missing (the default Gradle config expects `android/app/debug.keystore`):

```sh
keytool -genkeypair -storetype PKCS12 -keystore android/app/debug.keystore -storepass android -alias androiddebugkey -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
npm run android
```

Do not overwrite an existing keystore. Production signing, physical-device speed/animation/camera/biometric/security and store purchase/restore acceptance remain separate. Do not claim the older ignored preview APK contains every newer source change. iOS remains in the full scope.

## Optional actual LAN acceptance

Create the new platform's verified source bundle from a fresh checkout with:

```sh
python3 ops/platform/package-preview.py
```

It uses Git-tracked source, writes an ignored `.local/preview-packages/dexxadate-phase11-RELEASE.tar.gz` and prints the release/checksum. Commit or stage intended new source before packaging; ignored private files are excluded. Copy that archive and `ops/platform/stage-preview.py` to the authorized Ubuntu user's `~/dexxadate-lan/incoming/`. Run the staging helper as that user with `--archive`, `--release` and `--lan`; it verifies the bundle, preserves existing keys and prepares `start-platform-preview.sh`. Docker startup subsequently needs the operator's privileges. See [Phase 11](../platform/PHASE-11.md). This is an additive LAN deployment artifact; clone GitHub for the full core/mobile/handoff source. It does not publish a cloud host.

Trust/export the actual deployment's **public** CA certificates to the test client. Do not disable certificate validation. Use the current LAN address supplied by the operator; the Dec 6 address may have changed.

The old core's unauthenticated LAN smoke:

```sh
NODE_EXTRA_CA_CERTS=/PRIVATE/PATH/core-public-ca.crt node scripts/check-core-release.mjs https://LAN_IP:8443 --stage lan
```

That stage explicitly expects external provider capabilities to remain disabled. It cannot stand in for public sandbox or live acceptance.

The new preview batch is run on its Ubuntu host, using its private configuration and public CA:

```sh
python3 ops/platform/check-preview.py --config-dir /PRIVATE/PREVIEW/config --ca-file /PATH/preview-root-ca.crt
```

The optional authenticated script uses a controlled account under `example.test`. Supply `{ "email": "...@example.test", "password": "..." }` as **standard input from a private credential source**, not command-line arguments, Git or diagnostic logs:

```sh
node scripts/check-lan-auth.mjs --core-origin https://LAN_IP:8443 --portal-origin https://LAN_IP:8444 --ca-file /PRIVATE/PATH/combined-public-cas.crt --report /PRIVATE/PATH/lan-auth-result.json
```

The CA file may contain both public CA PEM certificates. This script opens only its own QA sessions, reads account-bound endpoints, checks staff/internal access boundaries, performs a bounded read burst, then revokes its test sessions. It does not alter member profiles, grant verification, approve staff actions, charge money or deliver messages to real people. MFA-enrolled QA accounts require an approved interactive exercise; the script reports incomplete rather than bypassing it.

## Combined release runner and provider acceptance

```sh
node scripts/test-release-batch.mjs
node scripts/provider-preflight.mjs --env-file /PRIVATE/PATH/sandbox.env --core sandbox
```

The combined runner exits **0** when all configured automated checks pass, **1** for a failure and **2** for missing acceptance inputs. Provider preflight prints missing **field names**, not secret values. Supply the documented public origin, provider settings and deletion/recovery evidence only in private configuration. Read [FINAL-ACCEPTANCE](FINAL-ACCEPTANCE.md) and [the readiness report](CLOUD-READINESS-2026-12-06.md) for the exact original open scenarios. A missing-input exit must not be relabeled a full release pass.

Real sandbox payment/identity callbacks, email inbox receipt, fresh staff MFA, controlled live purchase, two physical phones and store sandbox/device acceptance require the corresponding approved accounts/participants. No general test password or real identity bypass is supplied in Git.

The operator mail helper `ops/rehearse-alert-email.py` takes the controlled recipient from private `DEXXADATE_TEST_RECEIVER` or an interactive prompt, and prompts privately for the sending key. It sends a real test message only when explicitly invoked by the operator. A provider-accepted response still requires actual inbox confirmation.

## Manual GitHub verification workflow

The repository includes `.github/workflows/verify.yml` with manual dispatch and read-only repository permissions. It defines core/media/restore, disposable backend, portal and native-source jobs. It does not deploy or require merchant secrets. Maintainers may select **Actions → Verify project source → Run workflow**, or run:

```sh
gh workflow run verify.yml --ref main
```

Workflow availability/syntax is distinct from a successful GitHub-hosted run; inspect the actual run before claiming green CI. Native jobs check source only, preserving the user's Android-last release priority. Action usage follows [checkout](https://github.com/actions/checkout) and [setup-node](https://github.com/actions/setup-node).

On 17 December, dispatch [50022647559](https://github.com/dipsondolphin/DexxaDate/actions/runs/50022647559) was accepted, but GitHub prevented every job from starting because of account billing/spending-limit settings. No CI test steps ran. An account owner must resolve that GitHub setting before rerunning; this is separate from source/local test results.
