# Handoff publication checks · 17 December 2026

These checks were run while preparing the complete GitHub handoff. They are distinct from the [6 December full application/LAN evidence](../2026-12-06/README.md).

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
