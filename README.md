# DexxaDate / Solace

**For Claude and other engineers: read [CLAUDE.md](CLAUDE.md), then [the project handoff](docs/PROJECT-HANDOFF.md).**

This public repository preserves the full source and the user's requirements, corrections, goals, implementation decisions, test procedures and remaining work. Handoff and fresh local core/backend regression updated **17 December 2026**; latest recorded LAN acceptance **6 December 2026**. Public live launch is still pending the documented provider, privacy, migration, device and operational gates.

- [Full product brief and 24-screen journey](docs/requirements/PRODUCT-BRIEF.md)
- [User corrections and policy decisions](docs/requirements/AMENDMENTS.md)
- [Exact phased payments/verification request](docs/requirements/PHASED-PAYMENTS-AND-VERIFICATION.txt)
- [Fresh-clone testing and manual GitHub workflow](docs/TESTING-AND-VERIFICATION.md)
- [Latest core integration changes and test results](docs/CORE-INTEGRATION-2026-12-17.md)
- [PostgreSQL export/deletion and staged membership/referral migration](docs/PLATFORM-PRIVACY-AND-MIGRATION.md)
- [Dated, sanitized test/deployment evidence](docs/evidence/2026-12-06/README.md)
- [All remaining work](docs/REMAINING-WORK.md), [core launch acceptance](docs/FINAL-ACCEPTANCE.md) and [cloud readiness](docs/CLOUD-READINESS-2026-12-06.md)

Source includes the existing React/member services, NestJS/Prisma/PostgreSQL/Redis platform, Next.js portal, React Native/Expo/native configuration, schemas, tests and deployment/recovery tooling. Credentials, member databases and generated caches/binaries are intentionally private. Android production packaging remains last after major backend/web work.

[GitHub verification passed all four jobs](https://github.com/dipsondolphin/DexxaDate/actions/runs/50034533179) at code commit `879c397`, including 176 core tests, the Docker backend, portal and native source. See [the dated receipt](docs/evidence/2026-12-17/github-core-integration.json) for scope and earlier failed attempts.

## Earlier module notes (historical context)

A premium, women-led relationship platform foundation based on the DexxaDate brief. AI is inactive. This is an interactive web app and backend pilot, not a production-complete global platform.

The [first-release checklist](docs/FIRST-RELEASE.md) covers the mobile-first member app, the HTTPS staging installer, required providers and public launch checks. Build it with `npm run build:core`.

The complete [27-area platform checklist](docs/PLATFORM-CHECKLIST.md) retains the user-confirmed [original scope snapshot](docs/BASELINE-PLATFORM-SCOPE.md). The [current completion assessment](docs/COMPLETION-AUDIT.md) records the overall estimate, per-area weights, evidence and uncertainty. Native Android is one workstream within that scope. No whole enterprise area is signed off as complete.

Current [delivery priority](docs/DEVELOPMENT-PRIORITIES.md): finish one defined module and verify its complete acceptance checklist before beginning another; complete major backend/web coding before resuming Android. The [account-owned erasure module](docs/ACCOUNT-ERASURE.md) is implementation-complete with 13/13 checks: Global Admin review/holds, fresh authentication, durable jobs/retries, six-store receipts and resurrection protection. Broader privacy and production acceptance remain open; see [privacy controls](docs/PRIVACY-CONTROLS.md).

The [hosted billing module](docs/PAYMENTS-AND-BILLING.md) is implementation-complete with 20/20 local acceptance checks: Stripe/Paystack/Flutterwave prepaid purchases, opt-in Stripe renewals, signed callbacks, provider verification, private receipts, cancellation, staff recovery and deletion safeguards. Normal payments remain off; live merchant activation and full refund/settlement operations are pending. The real-time web messaging module has also passed 20/20 local checks: live synchronization, opt-in online/typing/read receipts, bounded streams and privacy/revocation controls. See [real-time messaging](docs/REALTIME-MESSAGING.md). The [foreground call module](docs/CONSENT-BASED-CALLS.md) has passed 20/20 scoped implementation checks, including actual direct browser media with generated test devices, fresh consent and safety cleanup. Separate TURN activation remains pending and normal calls stay off. See the [completion assessment](docs/COMPLETION-AUDIT.md) for the latest full regression results.

The [private voice-message module](docs/PRIVATE-VOICE-MESSAGES.md) has passed 20/20 scoped checks: recipient opt-in, microphone-only recording, actual audio compression, encrypted files, audited manual review before owner-controlled sharing, private playback, withdrawal, exports and erasure. Open an accepted Messages thread and expand Private voice messages. The normal pilot requires verified members and a provisioned reviewer; no automatic moderation or transcription is active.

The [conversation photo module](docs/PRIVATE-CONVERSATION-PHOTOS.md) has passed 20/20 scoped checks: separate recipient permission, normalized encrypted photos, manual review before explicit owner Send, private on-demand viewing, withdrawal, exports and erasure. Original files expire 90 days after first sharing; optimized shared copies stay. Open an accepted Messages thread and expand Private photo sharing.

Profiles now include 47 detailed fields with per-field sharing, canonical completion progress and invitation credits. Open My account → Your profile or Invite & earn. A qualifying invited account earns the inviter 100 non-cash pilot credits after completing 16 of 20 core fields. See `docs/PROFILES-AND-REFERRALS.md` for the exact rule, privacy behavior and implementation limits.

Web and Android now include paged verified-member discovery, exact shared-answer explanations, private visibility controls, incoming interests, shared connection profiles and voluntary relationship milestones. Women propose each next step and control conversation pause/resume; recipients accept or decline. Android also includes referral rewards, notifications, membership allowances/USD quotes and private support requests. See [connection journeys](docs/CONNECTION-JOURNEYS.md). Verification remains provider-gated for new accounts.

Membership adds Free, Plus, Gold and Elite plans, a comparison page, planned add-ons and server-enforced discovery/interest quotas. Free is limited to 3 first interests and 20 unique profile discoveries per UTC day. Paid prices are illustrative; checkout quotes do not charge or activate access. See `docs/MEMBERSHIP.md` for implemented versus planned benefits.

The mobile-first interface now offers 26 language choices with partial core translations and English fallback, RTL support, 249 country/territory mappings, local FX estimates and USD-only checkout quotes. Language/time-zone preferences, bottom navigation and an offline-safe PWA shell are included. See `docs/INTERNATIONAL-AND-MOBILE.md`.

Solace Places adds a hospitality directory, demo availability/reservations, private partner applications/drafts and illustrative subscription quotes. All listed venues are fictional and no real booking or payment is made. See `docs/HOSPITALITY.md`; operational admin/support/emergency/notification gaps are recorded in `docs/OPERATIONS-STATUS.md`.

## Run the web app

Node 24 recommended. On Windows use `npm.cmd` if PowerShell blocks `npm.ps1`.

```sh
npm install
npm run dev
```

Open http://127.0.0.1:4173. All displayed profiles/events are samples. Preferences, likes, blocked profiles, RSVPs and draft messages persist only in your current browser. Profile preferences let you switch demo roles to inspect the women-first behavior.

```sh
npm run build
npm test
npm run start:local
```

The start:local command starts the web server, gateway and seven domain services on loopback. Account databases persist in the ignored .local directory. A fresh signing key is generated on startup unless TOKEN_SECRET is configured; sessions reset on restart. npm start serves the web app alone. Stop the local stack with Ctrl+C.

## Backend pilot

Run each service separately with a shared, randomly generated `TOKEN_SECRET` (minimum 48 characters): `node services/auth.mjs`, `node services/profiles.mjs`, `node services/relationships.mjs`, `node services/gateway.mjs`. The My account navigation item is connected to these APIs through the same-origin web proxy. Sample discovery and demo chat remain separate. New accounts are unverified; the pilot cannot be used to bypass identity verification.

For Docker, generate `.env` with `TOKEN_SECRET` and a separate 64-hex-character `MFA_ENCRYPTION_KEY`, then run `docker compose up --build -d`. The web pilot binds only to localhost:8080. `bash ops/install.sh` automates that pilot startup on a host with Docker installed; it does not install or secure an entire Ubuntu server.

Before enabling external providers, run the [production provider preflight](docs/PROVIDER-PREFLIGHT.md). It checks payment, identity, mail and call relay settings without contacting providers or exposing credentials.

See `docs/ARCHITECTURE.md` for implementation status and launch gaps, `docs/API.md` for routes, and `docs/schema.sql` for the proposed PostgreSQL model. A [native Android pilot](mobile/README.md) is in progress. Full native delivery, the complete Figma library, live payment/ID/relay activation and production infrastructure remain outstanding.

## Safety controls

Sign in and open My account to find Your safety space. Account members can block a connection, record a concern, close a connection, view their own block/report history, and unblock. Pending interest recipients can accept or decline. New pilot accounts remain unverified, so the safety action form correctly remains empty until an account has a connection; no verification bypass is exposed. Reports are persisted but no staffed review service is connected. Sample-profile blocks in the discovery demo remain separate.

Staff operations and support now have a restricted local workspace, report review, member tickets/replies, server-assigned roles and an audit trail. See [operational status](docs/OPERATIONS-STATUS.md) for provisioning and production gaps. No accounts receive staff access automatically.

Account security now includes revocable sessions, a session list, sign out everywhere, authenticated password changes and private security activity. All domain services validate account sessions with auth and fail closed on authority outages. See [account security](docs/ACCOUNT-SECURITY.md) for setup, API details and limits.

Authenticator MFA now supports encrypted enrollment, one-time recovery codes, second-step login challenges and MFA-gated staff APIs. The local launcher preserves an encryption key in the ignored .local/mfa-key file and passes it only to auth. See [MFA setup and limits](docs/MFA.md).

Email confirmation and forgotten-password recovery now work in local preview mode, with encrypted one-time mail links and MFA-preserving password resets. No real emails are sent by the local stack. Live sender configuration and operator commands are documented in [email recovery](docs/EMAIL-RECOVERY.md).

Private account messaging now has an inbox, paged history, safe send retries, unread counts and in-conversation safety controls. The web inbox uses authenticated live synchronization with a visible safety refresh. See [messaging](docs/MESSAGING.md). The separate native Android pilot has explicit [performance, visual and security requirements](docs/ANDROID-APP.md); the responsive web interface remains a separate implementation.

Personal-data exports now run in the background with encrypted per-store snapshots, restart-safe collection, owner-only downloads, expiry and deletion cleanup. The local launcher starts the export worker and preserves an auth-only `.local/export-key`. See [scope, API and limits](docs/PERSONAL-DATA-EXPORTS.md).

Members can preview an approximate location in Account privacy, save it for up to 24 hours, and remove it at any time. See [location consent and privacy](docs/LOCATION-PRIVACY.md).

Profile photos now support private encrypted upload/storage, normalization, manual staff review, owner-controlled sharing, protected member images and export/erasure integration. The local launcher preserves `.local/media-key` for profiles. See [photo scope, API and deployment notes](docs/PRIVATE-PROFILE-PHOTOS.md). Video introductions now support real background compression under the 30-second/480p/2 MB limits, with original-file cleanup after 90 days. See [video delivery](docs/VIDEO-INTRODUCTIONS.md).


Account enforcement now supports report-backed warnings, timed suspensions and bans, private member appeals, fresh-MFA staff decisions and independent appeal review. Restricted members retain private access to their decisions and privacy controls. See [verified scope, API and operational limits](docs/MODERATION-ENFORCEMENT.md). Android remains deferred until major backend/web coding is complete.


Identity verification now has a hosted Stripe adapter, exact-byte signed webhooks, document/selfie/adult-age checks, protected duplicate-document detection, live attestation authority, consent, review/revocation and provider-redaction integration. The preview remains **off** until provider activation; test checks cannot grant live badges. The launcher starts an identity worker and keeps provider keys in auth only. See [implementation, activation requirements, API and limits](docs/IDENTITY-VERIFICATION.md).

Optional notifications now have separate in-app mutes, explicit category email consent, time-zone quiet hours, a durable retry outbox, private local previews and MFA-gated delivery recovery. The launcher runs six background workers and keeps the new `.local/notification-key` in auth only. Local notification emails are previews; nothing is sent externally. See [notification scope, API and activation limits](docs/NOTIFICATION-DELIVERY.md).
