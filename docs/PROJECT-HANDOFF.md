# DexxaDate / Solace project handoff

Handoff updated 17 December 2026, including fresh local core/backend regression. Latest recorded LAN acceptance: 6 December 2026. The full requested enterprise platform is still in progress. The now-public repository contains working source, tests, schemas, deployment tooling, accepted requirements and a release backlog; it is not a certification of public launch readiness.

## Requirements and intent

Build a premium, safe, women-led relationship ecosystem for meaningful relationships. Women initiate engagement and progression. The initial shippable product is mobile-first web, with daily account/profile/discovery/messaging/paid-access/referral/notification functions prioritized. The long-term scope also includes full native apps, global operations, advanced trust and AI, hospitality, community, emergency features, design-system deliverables and the Dexxa ecosystem.

The original product name is DexxaDate. The later attached engineering brief explicitly calls the project Solace by DexxaByte. Both labels remain in source and some UI; final branding consistency is still a release task. The original technical/visual requests are retained in [the product brief](requirements/PRODUCT-BRIEF.md); corrections and conflicts are tracked in [amendments](requirements/AMENDMENTS.md). The [later phased engineering request](requirements/PHASED-PAYMENTS-AND-VERIFICATION.txt) is preserved verbatim from the supplied attachment. These documents capture requested outcomes, not claims that each has shipped.

## What was implemented, how and why

| Work | How it works | Why / boundary |
| --- | --- | --- |
| Member web app | React/TypeScript mobile-first core build, guarded account routes, responsive dark/rose-gold design, language fallback and regional display | Deliver the daily member product; sample/demo build is separate |
| Accounts and staff | Revocable sessions, server-authoritative logout, password changes, adaptive throttling, TOTP/QR/recovery, scoped staff access and audited fresh-MFA actions | Protect private member operations; live mail and operational acceptance remain |
| Profiles/media | Detailed choices, optional fields/sharing controls, canonical completion, private encrypted reviewed photos/video/voice, publication checks and retention workers | Rich profiles without long free-text forms; 3–10 shared photos, 30-second/2 MB video and 90-day originals are enforced |
| Women-led relationships | Interest/acceptance, first-message and progression authority, pause/resume, current identity/availability checks, two-way blocks | Enforce the product rule in the backend rather than UI alone |
| Communication | Private paged inbox, idempotent sends, live hints/catch-up, unread state, photo/voice consent and manual review; consent-based call/signaling source | Preserve privacy and prevent duplicate sends; calls stay off pending separate relay/device acceptance |
| Referrals | Immutable signup attribution, canonical 16/20 completion qualification, idempotent 100-credit pilot reward, history/holds/reversals | Prevent repeated awards; approved redemption and cross-ledger cutover remain |
| Existing billing | Standard hosted Stripe Checkout, Paystack/Flutterwave adapters, signed callbacks, receipts, recurring lifecycle, member limits and staff recovery | Minimize card-data exposure; sandbox session creation is not completed-payment or live acceptance |
| New database and pricing | Prisma migrations, SQL constraints/triggers, integer minor units, channel fee/price calculations, server-owned catalog and auditable operator configuration | One authoritative financial model with explicit country/store policy |
| New payment platform | Shared provider interface/router, Redis circuit breaker, transaction/outbox/BullMQ processing, verified callbacks, entitlements/credit ledger, dunning/reconciliation; optional Stripe/Paddle and RevenueCat adapters | Reuse financial effects across sources and avoid double billing. Ambiguous original attempts must be reconciled before failover |
| Tiered verification | Contact OTP/fallback/rate limits; server-created/fetched AWS liveness/photo comparison/age state; country-driven Dojah/Smile/Sumsub adapters, cost reservations, consent and cleanup | Spend on expensive checks when policy requires them; no client-trusted verdicts or live badges from sandbox results |
| New portal/native features | Next.js server-side account-session bridge, private cookies/CSRF/body limits, verification/purchase/review UI, one-use encrypted camera handoff; native purchase/restore/verification source | Reuse account authority and keep credentials out of URLs/scripts; physical-device and vendor SDK acceptance remain |
| Safety/operations pilots | Reporting, manual media review, decisions/appeals, support, notification preferences/outbox, coarse-location/network review, date plans, venues/events | Useful foundations for later operations; no automatic emergency response or universal fraud prevention is claimed |
| LAN deployment | Separate non-root/read-only API/portal images, private PostgreSQL/Redis, mounted secrets, HTTPS edge on 8444, checksums, health gates and bounded resources | Validate the additive platform while the existing member application on 8443 stays available |
| Recovery | AES-256-GCM streaming backup with consistent PostgreSQL snapshot; temporary network-isolated restore; table-count/content fingerprints; image receipts/rollback utility | Prove data recovery without restoring over member data. Deletion-aware recovery and a real new-platform version rollback are separate gates |

## Architecture and entry points

| Path | Purpose |
| --- | --- |
| `src/`, `services/`, `tests/`, `shared/` | Existing member UI/domain services, Node/SQLite workers, policy/data and regression tests |
| `platform/src/`, `platform/prisma/`, `platform/tests/` | NestJS service, actual Prisma schemas/migrations/seed/invariants and Jest integration tests |
| `web-next/app/`, `web-next/scripts/` | Next.js portal/BFF/camera/identity pages and standalone smoke/request-body checks |
| `mobile/` | React Native/Expo app, native configuration, purchase/verification screens and policy tests |
| `ops/install.sh`, `compose.yaml`, `compose.core.yaml` | Existing core installer/public deployment path and private service topology |
| `ops/platform/`, `compose.platform.yaml` | Additive, provider-disabled LAN preview preparation/deployment/health/backup/rollback |
| `ops/platform/package-preview.py` | Reproducible source bundle/checksum manifest for that LAN preview, without private chat-local packaging dependencies |
| `compose.platform-test.yaml` | Disposable private PostgreSQL/Redis test stack; no provider keys or published DB ports |
| `scripts/check-lan-auth.mjs` | Portable fictional-account LAN sign-in/read/access/revocation batch |
| `docs/evidence/2026-12-06/` | Sanitized recorded receipts and exact result scope; raw private logs remain excluded |

The currently recorded LAN addresses are `https://192.168.100.68:8443/` (core) and `https://192.168.100.68:8444/` (new preview), SSH user `dipsondolphin`. These are historical environment coordinates and may change; do not hardcode them into new application logic. The new preview release was `ffdf8e1e22cb`. Git release snapshots and operational archive IDs use different hash schemes and must not be confused.

## What was verified

On 6 December: 169 core tests (zero failures/skips), 120 backend tests across 17 suites, five backup checks, five configuration checks, two request-body checks, core build, portal standalone smoke, seven-store fixture recovery, seven core LAN checks, eleven preview HTTPS checks and 26 authenticated checks across both applications passed. Migrations and seeds were each repeated. A 32-request/four-client authenticated read burst passed; it is not a production user-capacity claim. Production dependency audits reported zero vulnerabilities on that date. The real Ubuntu encrypted restore matched all 52 tables in an isolated database.

The combined core runner exited **2** for missing acceptance inputs, with no failed code checks. Public staging, provider configuration and restored QA erasure evidence remained unavailable. Exact dated results are in [the readiness report](CLOUD-READINESS-2026-12-06.md). The 17 December handoff does not refresh those audit or production-readiness claims.

The [17 December publication checks](evidence/2026-12-17/README.md) separately record fresh native dependency/type/policy checks, source hygiene, portable checker/packaging, documentation/evidence consistency and workflow validation. The earlier manual GitHub workflow was prevented from starting due to account billing/spending-limit settings while the repository was private; no test steps ran in that attempt. Check subsequent run evidence independently now that the source is public.

The [17 December core integration update](CORE-INTEGRATION-2026-12-17.md) fixes the optional core-to-platform Docker wiring, current/legacy Paystack signature handling and controlled safety-outage responses. Fresh local validation passed **176 core tests**, **125 backend tests across 18 suites**, **five backup checks** and the member production build, with migrations/seeding repeated. Actual gateway/session and Nest HTTP tests use fictional upstream/provider fixtures; they do not establish deployed cutover or live payment acceptance. New-store privacy participation and legacy-state reconciliation remain the next core work.

Public GitHub [verification passed all four jobs](https://github.com/dipsondolphin/DexxaDate/actions/runs/50034533179) at code commit `879c397`, including the disposable Docker backend and all 176 Linux core tests, seven-store recovery and packaging. The corrected member-build runner also passed 176 tests again on Windows. The earlier execution blocker and test/demo build-path mismatch are resolved for this run. [The receipt](evidence/2026-12-17/github-core-integration.json) preserves the tested revision and unsuccessful first public attempt.

## Remaining work and sequence

The staged data now has a [financial activation and rollback procedure](FINANCIAL-CUTOVER.md) with member-facing access and referral history, a durable referral delivery queue and external cleanup backed by provider state or reviewed evidence. Live activation requires the matching deployment and provider accounts.

The subsequent [PostgreSQL privacy and staged import update](PLATFORM-PRIVACY-AND-MIGRATION.md) adds the seventh export/erasure participant, persisted requirement, encrypted snapshots, deletion fences, recovery overlay and atomic read-only-source membership/referral staging. Those implementation gaps are now covered. Real deployment/vendor cleanup and live authority cutover remain open; the sequence below describes those remaining activation/acceptance steps, not an absence of the new source.

1. Continue authenticated member/staff integration and reconcile old/new account, membership, credit, badge and role state before switching authorities.
2. Add new PostgreSQL and every enabled vendor to privacy export/erasure. Prove deletion propagation and recovery overlays; close authorized staged QA deletion.
3. Obtain cloud IP/SSH identity and public hostname; configure trusted HTTPS, private networks, persistence, least privilege, secrets, off-host backup/key recovery and monitoring. No cloud target was supplied in this chat.
4. Configure only approved provider/country/currency/price routes. Exact missing settings and merchant/account prerequisites are in [the cloud report](CLOUD-READINESS-2026-12-06.md). Keep unused providers disabled.
5. Complete real sandbox payment/identity callbacks, subscription/refund/dispute/replay behavior, delivered email/reset/operator alerts, physical-phone and authenticated load acceptance, then an explicitly authorized live paid-access check.
6. Close [the original ten open core acceptance scenarios](FINAL-ACCEPTANCE.md); retain their existing IDs. Obtain operational/legal/privacy and security review before public live launch.
7. Ship a clearly limited mobile-first web release with working advertised benefits. Advanced support/emergency/community/hospitality/AI/device controls can follow per [all 27 remaining areas](REMAINING-WORK.md).
8. Finish native parity, real-device speed/effects/security/biometrics/camera/push/store-purchase tests, production signing and Android/iOS releases after major backend/web work. Android production packaging remains last.

## Important limitations and private material

- `compose.platform.yaml` expects the existing LAN core network and private-IP binding. It is not an unchanged public cloud deployment configuration.
- Existing core and new PostgreSQL financial/trust models coexist. Do not silently copy old boolean badges into new live verification or enable two billing authorities.
- Manual review is implemented; automated AI moderation/translation/matching is not activated. Availability, merchant approval, legal compliance and security certifications are not established by adapter source or fixture tests.
- The repository intentionally omits raw chat credentials, provider secrets, member databases, raw IDs/biometrics, recovery codes, signed private downloads, personal screenshots, SDK paths, caches and generated release binaries. Use private secrets management and approved test identities. The operational scripts/config examples and sanitized evidence preserve the reproducible work.
- Historical percentage estimates and earlier dated notes remain archival. Current work is tracked by scoped evidence and explicit remaining acceptance, not an invented updated percentage.
