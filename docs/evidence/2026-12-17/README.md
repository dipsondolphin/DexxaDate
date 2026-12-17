# Publication and core integration checks · 17 December 2026

The initial checks below were run while preparing the complete GitHub handoff. They are distinct from the [6 December full application/LAN evidence](../2026-12-06/README.md). Later on 17 December, the repository was confirmed public and the core integration batch below was run afresh.

## Core integration batch

The later financial cutover rehearsal passed activation, balance continuity and rollback on disposable data. All four hosted jobs passed at `66b3204`, including 180 core tests. The provider confirmation follow-up at `540065b` passed 143 backend tests and five backup checks locally. [Financial cutover evidence](financial-cutover.json)

The later [PostgreSQL privacy/migration update](../../PLATFORM-PRIVACY-AND-MIGRATION.md) passed **178 core tests**, **137 backend tests in 19 suites**, **five backup checks** and **five configuration checks** locally. [All four hosted jobs passed](https://github.com/dipsondolphin/DexxaDate/actions/runs/50040555154) at runtime commit `c08ba9f`, with 136 backend tests at that point. A subsequent test-only regression brings the local suite to 137 and verifies real fictional financial rows retain amounts while erasure removes billing email, checkout links and revoked tokens; runtime source is unchanged. See [the hosted receipt](github-privacy-migration.json). Coverage also includes actual seventh-participant worker contracts, 1,205-row encrypted paging, erasure/fences/recovery and staged import/retry/concurrency/reversal checks. A user-authorized read-only Paystack sandbox request returned HTTP 200; local webhook signing/tamper checks passed, with no charge or message created. Provider-generated callback delivery was not tested. [The local receipt](privacy-migration.json) contains no credentials. Imports remain staged, with no live authority switch or deployment.

[Public GitHub verification passed all four jobs](https://github.com/dipsondolphin/DexxaDate/actions/runs/50034533179) at code commit `879c397`: core, Docker backend, portal and native source. All 176 Linux core tests, seven-store fictional recovery, handoff verification and source packaging passed. The corrected runner also passed 176 tests again on Windows. See [the CI receipt](github-core-integration.json). The first public attempt exposed 52 core startup failures caused by an absent demo-build directory; the corrected member-build runner passed the complete rerun. The earlier private-repository execution blocker is superseded by this successful public run.

All **176 core tests**, **125 backend tests across 18 suites**, **five backup checks**, the member production build and Compose source checks passed. The backend used temporary PostgreSQL and a dedicated loopback Redis with fixture provider responses. The first backend attempt failed because that test Redis was stopped; the full rerun passed after restoring the disposable dependency. A missing-Redis preflight now fails before migrations without exposing private connection URLs. See [the machine-readable receipt](core-integration.json) and [changes, configuration and remaining core work](../../CORE-INTEGRATION-2026-12-17.md).

The fresh batch did not rerun LAN/public HTTPS, vendor calls, physical devices or dependency audits. It did not activate provider/trust flags or switch member financial/verification authorities. The original launch scenarios retain their IDs and status.

## Initial publication checks

- Installed the native dependency tree with the committed lockfile: `npm ci` completed; its install audit reported zero vulnerabilities at that time.
- Native TypeScript check passed; all **3 native source/session-policy tests passed** with zero failures/skips. No Android/iOS binary, physical-device or store release was produced.
- `node --check scripts/check-lan-auth.mjs` and the portable CLI help passed. This adapts the earlier controlled QA batch to explicit LAN origins/public CA configuration. The live LAN batch was not rerun for this publication.
- `node scripts/verify-handoff.mjs` passed local documentation links, expected source files and consistency of dated evidence.
- Parsed the manual GitHub workflow as YAML and verified its four jobs, manual trigger and read-only repository permission. Dispatch [50022647559](https://github.com/dipsondolphin/DexxaDate/actions/runs/50022647559) succeeded, but GitHub prevented all four jobs from starting due to account billing/spending-limit settings. No CI steps ran; see [the recorded result](github-workflow.json).
- Checked candidate source for actual provider/GitHub tokens, private keys, known private chat values, generated files and unexpected large artifacts. Fictional test values remain clearly marked. Credentials, member databases, caches and signing material are excluded.
- Replaced an old hardcoded test-mail receiver in the operator helper with private `DEXXADATE_TEST_RECEIVER` configuration or an interactive prompt. The helper was syntax-checked; no email was sent.
- Whitespace/diff checks passed. Full core/backend acceptance and dependency-audit figures from Dec 6 remain dated historical results, not fresh claims.
- Added and checked the portable additive-preview packaging helper. It excludes private/generated files and creates the checksum manifest consumed by the staging/deployment scripts, with deterministic archive bytes on repeated runs.

The publication includes all source families, 34 existing Android native source/configuration files, full product requirements, 44 amendments, the exact later phase request and the complete remaining-work/acceptance records. Source availability and these checks do not clear the documented public-launch gates.
