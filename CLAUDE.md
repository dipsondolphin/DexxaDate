# DexxaDate / Solace: start here

This is the full source handoff for a women-led relationship platform by DexxaByte. DexxaDate is the original product brief; the later phased engineering request calls it Solace. Both names occur in the code. Read this file before changing the project.

## Read in this order

1. [Project handoff](docs/PROJECT-HANDOFF.md): what exists, how/why it was built, validation boundaries and next work.
2. [Original product requirements](docs/requirements/PRODUCT-BRIEF.md): full feature families, visual direction, 24-screen journey and enterprise deliverables.
3. [User corrections and decisions](docs/requirements/AMENDMENTS.md): accepted changes, sequencing and policy conflicts requiring a real decision.
4. [User's phased payments/verification request](docs/requirements/PHASED-PAYMENTS-AND-VERIFICATION.txt): supplied attachment preserved verbatim, without credentials.
5. [Testing guide](docs/TESTING-AND-VERIFICATION.md): fresh-clone commands, isolated databases, optional LAN checks and result meanings.
6. [Remaining work](docs/REMAINING-WORK.md), [core acceptance ledger](docs/FINAL-ACCEPTANCE.md) and [dated evidence](docs/evidence/2026-12-06/README.md).

## Rules established by the user

- Prioritize the shippable daily web/backend journey and payments. Expanded support, emergency, hospitality and community can ship later. Android production packaging comes after major web/backend completion; iOS is still in the full scope.
- Finish defined modules with meaningful acceptance evidence. Continue routine authorized development/testing without repeatedly asking for permission. Missing cloud details, provider credentials, actual participant actions and fresh MFA are real dependencies.
- Women initiate interests, the first message and relationship progression. Preserve consent, block, identity and account-restriction checks across services.
- Profiles allow at most 10 photos; a shared gallery needs at least 3 approved photos. Video: at most 30 seconds and 2,000,000 bytes after compression, bounded to 480p/24 fps. Keep optimized shared copies; original media expires 90 days after first sharing, with unshared expiry separately enforced.
- Invite rewards qualify at 80% of canonical major profile information (16/20 current core fields), exactly once. Credits are non-cash unless an approved product policy explicitly changes that.
- Preserve saved field-visibility choices. New completed profile details default to sharing with verified members unless individually disabled; sensitive fields remain optional.
- Prefer private account-bound media and provider-hosted checkout. Never bypass verification/MFA or create live badges from sandbox/fixture evidence.
- Preserve the current shared signing/encryption keys across updates. Do not publish environment files, API keys, passwords, account databases, identity documents, authentication QR/recovery material or personal screenshots.

## Engineering facts to preserve

- `services/`, `src/` and root `compose*.yaml`: existing member web app, Node/SQLite services and workers.
- `platform/`: additive NestJS/Prisma/PostgreSQL/Redis/BullMQ pricing, payment, entitlement and trust services.
- `web-next/`: Next.js verification/purchase portal with a server-side session bridge.
- `mobile/`: React Native/Expo source and native configuration; previews are not store-ready releases.
- The new service remains isolated until explicit legacy membership/credit/badge/staff cutover and new-store export/erasure participation are complete. Do not introduce two subscription authorities for the same members.
- Providers, routes, prices, costs and legal eligibility require actual configuration and acceptance. New provider flags default off. Optional adapters do not imply merchant approval.
- Fresh local core/backend regression and the core production build passed **17 December 2026**; see [the integration update](docs/CORE-INTEGRATION-2026-12-17.md). The latest recorded LAN acceptance and full dependency audits remain **6 December 2026**. Do not represent old results as a fresh run or infer overall completion percentages from passing test counts.
- Eleven preview HTTPS checks are separate from the original 12-scenario core launch ledger. That ledger still has checks 2–9, 11 and 12 open. Preserve IDs rather than resetting the remaining count.
- Root `npm run build` is the sample experience; use `npm run build:core` for the actual member release.

## Updating the handoff

The [PostgreSQL privacy and migration guide](docs/PLATFORM-PRIVACY-AND-MIGRATION.md) supersedes the old blanket statement that no new-store participation exists. Required-store export/erasure and staged legacy import now exist in source. Their deployment, vendor cleanup and single-authority activation remain separate; staging must never grant paid benefits.

The public GitHub [four-job verification passed](https://github.com/dipsondolphin/DexxaDate/actions/runs/50034533179) at code commit `879c397` on 17 December, including all 176 core tests. Use `npm run test:core` after `build:core` to select the member build from a fresh checkout. See [the exact receipt](docs/evidence/2026-12-17/github-core-integration.json); documentation-only follow-ups do not imply another full run.

Record each change's purpose, implementation, evidence/date/environment and remaining limitations. Update the relevant acceptance row and `docs/NEXT-UPDATE.md`; keep historical reports dated. Re-run only checks justified by changes or unresolved risks. Never replace tests with successful-looking fixture claims, disable safety checks to make acceptance pass, or mark public launch ready because the LAN smoke is green.
