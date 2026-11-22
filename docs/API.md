# Pilot REST API

All routes use JSON, bounded to 64 KiB. Gateway listens on 4100. Auth, relationships, profiles, referrals, membership, global and hospitality listen on 4101, 4102, 4103, 4104, 4105, 4106 and 4107. Each service exposes `GET /health`. Configure a random `TOKEN_SECRET` of at least 48 characters for every service. Keep backend ports private. There is no browser CORS bypass.

| Method | Gateway route | Body / behavior |
| --- | --- | --- |
| POST | /api/auth/register | `{email,password,gender,age}`; 12–128 character password; adult ages only; returns 15-minute token; unverified account |
| POST | /api/auth/login | `{email,password}`; token returned on valid credentials |
| GET | /api/profiles/me | own profile or null; token required |
| PUT | /api/profiles/me | `{name,bio,details?,sharedFields?}`; owner-only update; returns canonical completion |
| GET | /api/profiles | verified callers only; verified-profile listing; up to 100 before plan allowance and filters; `after` cursor supported |
| GET | /api/relationships/connections | actor's interests and connections |
| POST | /api/relationships/connections | `{recipient}`; verified woman to verified man only; duplicate pair returns existing record |
| POST | /api/relationships/connections/:id/accept | recipient accepts a pending interest |
| POST | /api/relationships/connections/:id/decline | recipient only; permanently declines pending interest |
| POST | /api/relationships/connections/:id/close | participant closes a connection permanently |
| POST | /api/relationships/connections/:id/block | participant blocks the other person and closes the connection |
| POST | /api/relationships/connections/:id/report | `{reason,details,block?}`; participant-only concern record; optional atomic block |
| GET | /api/relationships/blocks | own block list, up to 100 |
| DELETE | /api/relationships/blocks/:subject | removes only caller-owned block; does not reopen connection |
| GET | /api/relationships/reports | own report summaries, up to 100; no third-party details |
| GET | /api/relationships/connections/:id/messages | accepted, unblocked participants only; first 100 messages |
| POST | /api/relationships/connections/:id/messages | `{text}`; accepted connections only; woman starts; both participants may then respond |
| GET | /api/referrals/me | own invite code, credit balance, progress and ledger; reconciles pending rewards |
| GET | /api/relationships/connections?view=member | private connection cards, with an optional `before` cursor |
| GET | /api/relationships/connections/:id/overview | participant-only connection card for direct navigation |
| POST | /api/relationships/connections/interest-status | `{members}`; verified woman's own outgoing interest statuses, up to 40 references |
| POST | /api/referrals/sync | `{}`; syncs signed-in account's registered referral and actual profile completion |
| GET | /api/membership/catalog | public plan and add-on catalogue, readiness labels and illustrative pricing |
| GET | /api/membership/me | own effective plan, confirmed paid-through date, daily allowances and usage |
| POST | /api/membership/checkout-intents | `{plan,currency,cycle,provider,country}`; server-computed USD quote; checkout availability reflects the provider and country |
| GET | /api/membership/billing/receipts | own payment history, 20 per page, optional `before` cursor |
| GET | /api/membership/billing/receipts/:id | one current owner-only payment record for download |

Authenticated calls require `Authorization: Bearer <token>`. Tokens are for pilot testing; do not store them in browser localStorage for a production deployment. Errors have `{error: string}`; expected statuses include 400, 401, 403, 404, 409, 413, 429 and 503. A timeout returns a service-specific 503. There is no automatic retry of message or payment writes.

Internal service lookups are not routed by the gateway. Password recovery, scoped staff authorization, conversation cursors and idempotent message sends now exist as documented below. Verification callbacks, refresh tokens, live payment APIs/webhooks and OpenAPI contract validation remain outstanding.

Safety report reasons: harassment, impersonation, financial-solicitation, inappropriate-content, other. Details may be empty or up to 2000 characters. The optional block flag must be boolean. Reports persist locally but human review is not connected. Closed and declined connections cannot reopen, even after unblocking. Message permissions are rechecked after the entire request is received to prevent sends racing with a block.

Global display: GET /api/global/regions; GET /api/global/rates?currency=NGN.
Hospitality: see docs/HOSPITALITY.md for public directory and authenticated booking/partner routes.

## Staff operations and support (local pilot)

All routes require an account bearer session.

- GET/POST `/api/relationships/support/tickets`: own requests; create with category, subject (3–120 characters), body (10–2000). Maximum five per hour.
- GET `/api/relationships/staff/me`: server-assigned role, or 403.
- GET `/api/relationships/staff/reports`: Global Admin, Admin and Security reviewers.
- GET `/api/relationships/staff/tickets`: Global Admin, Admin and Support.
- PATCH `/api/relationships/staff/reports/:id`: status (`received`, `reviewing`, `resolved`, `dismissed`), current version and internal note (5–1000).
- PATCH `/api/relationships/staff/tickets/:id`: status (`open`, `in_progress`, `resolved`), current version, internal note, and member-visible reply (up to 2000 characters).
- GET `/api/relationships/staff/audit`: Global Admin only, latest 100 events.

PATCH returns 409 on stale versions. No public staff assignment endpoint. These routes do not dispatch emergency services, send notifications, ban accounts or change verification. See OPERATIONS-STATUS.md for provisioning and limits.

## Case workflow and in-app notifications

- GET `/api/relationships/staff/reviewers?kind=reports|tickets`: eligible reviewer account IDs and roles for the caller's authorized case type.
- PATCH `/api/relationships/staff/reports/:id/workflow` or `/staff/tickets/:id/workflow`: `version`, `assignedTo` (empty string to release), `priority` (`normal`, `high`, `urgent`), `escalated` boolean, and internal `note`. Admins can reassign; frontline reviewers can claim/release their own cases. Returns a new version; conflicts return 409.
- GET `/api/relationships/notifications?before=ID&unread=1`: own inbox, 30 items, nextCursor, total unread count.
- GET `/api/relationships/notifications/summary`: own alert, total and category unread counts, without notification text.
- PATCH `/api/relationships/notifications/:id/read`: acknowledge own update, idempotent; non-owner returns 404.
- POST `/api/relationships/notifications/read-all`: body `through` is the greatest displayed notification ID; newer updates remain unread.

Notification payloads are generic and do not expose internal case notes. In-app delivery only. No push, email, SMS or emergency dispatch.

## Revocable account sessions

See [ACCOUNT-SECURITY.md](ACCOUNT-SECURITY.md) for active-session lists, individual/global logout, password changes and security-event endpoints. All account bearer tokens now require a live auth-service session; unregistered legacy tokens are rejected. AUTH_URL must be reachable from every domain service.

## Authenticator MFA

Login may now return a password-verified MFA challenge instead of a session token. Complete it with POST /api/auth/login/mfa. MFA enrollment/management routes, recovery-code handling, replacement-session responses and configuration are documented in [MFA.md](MFA.md). Staff APIs reject password-only and recovery-code sessions.

## Email confirmation and forgotten-password recovery

- GET /api/auth/email/capabilities: public delivery mode/readiness only.
- GET /api/auth/email/status: registered address and confirmation provenance for the authenticated owner.
- POST /api/auth/email/request: authenticated request for a confirmation link.
- POST /api/auth/email/confirm: token; explicit single-use confirmation, no automatic identity verification.
- POST /api/auth/password/forgot: email; generic response for known/unknown/throttled addresses.
- POST /api/auth/password/reset accepts `token`, `newPassword`, `code` when MFA is enabled, and an optional UUIDv4 `requestId`. A successful reset revokes all sessions and preserves MFA. Repeating the same request ID, link and password within the original expiry can confirm the completed reset. The response contains no session token.

Links expire after 15 minutes. Reset/verification purposes are distinct. Local preview mode never sends email. See [EMAIL-RECOVERY.md](EMAIL-RECOVERY.md) for delivery configuration, privacy controls and remaining limitations.

## Account conversation inbox

Private conversation summaries, 50-message history pages, incremental cursors, idempotent sends and own read markers are implemented. See [MESSAGING.md](MESSAGING.md) for the exact routes and safety rules. Signed-in web navigation now opens the account inbox; the sample rehearsal stays separate.

## Discovery and relationship progression

Paged member discovery, visibility/version controls, passed suggestions, connection-scoped shared profiles and mutually agreed milestones are documented in [CONNECTION-JOURNEYS.md](CONNECTION-JOURNEYS.md). The progression endpoint requires the current version for every write and enforces women-led pacing. Paused conversations keep history readable and reject both participants' message sends with 409. Generic connection and milestone notices appear in the existing private notification inbox.

## Privacy and personal data

`GET /api/auth/privacy`, `PUT /api/auth/privacy/consents`, `POST /api/auth/privacy/export`, `POST /api/auth/privacy/deletion` and `POST /api/auth/privacy/deletion/cancel` are documented in [PRIVACY-CONTROLS.md](PRIVACY-CONTROLS.md). Export/deletion requests require current-password confirmation plus fresh MFA when enabled. Deletion requests disable access but do not erase data; cancellation is password/MFA-confirmed and requires a fresh sign-in.

The complete reviewed-erasure workflow adds `GET /api/auth/privacy/staff/requests`, `GET /api/auth/privacy/staff/requests/:id` and `POST /api/auth/privacy/staff/requests/:id` for holds, release, permanent approval and authorized retry. Global Admin, an authenticator-confirmed session, current password, fresh TOTP and a current version are required. Approved work is processed by the internal worker; auth is removed last after all participant receipts. See [ACCOUNT-ERASURE.md](ACCOUNT-ERASURE.md).


### Background personal-data exports

- `GET /api/auth/privacy/exports`: own latest 10 jobs, state/counts/expiry and worker heartbeat; no keys or payloads.
- `POST /api/auth/privacy/exports`: current `password`, fresh `code` if MFA enabled; one current job and five requests/hour.
- `POST /api/auth/privacy/exports/:id/cancel`: `{}`; removes download authority and auth artifacts.
- `POST /api/auth/privacy/exports/:id/retry`: password/fresh MFA; resumes an unexpired failed job.
- `POST /api/auth/privacy/exports/:id/download`: password/fresh MFA; only a fully verified ready job returns `application/gzip`, attachment `.jsonl.gz`, `Cache-Control: no-store`. Errors remain JSON. No public download token or URL is issued.

Internal `POST /internal/exports/run` is restricted to `export-worker` identities. Internal `POST /internal/exports/permit` validates participant identity and the current account/job/store/lease. Domain `POST /internal/privacy-export/snapshot` requires that live permit. Scoped service identities and internal paths are rejected by the public gateway. See [format, expiry, recovery and limits](PERSONAL-DATA-EXPORTS.md).

### Private profile photos

Profiles can store up to 10 photos. Sharing the gallery requires a verified owner to select at least three approved photos. The input limit is 4 MiB per photo and the normalized output limit is 1 MiB. [Private profile photos](PRIVATE-PROFILE-PHOTOS.md)

### Video introductions and original cleanup

`GET/POST /api/profiles/me/video` manages private video submissions. `POST /api/profiles/me/video/jobs/:id/cancel` and `/retry` control owned jobs. Existing media sharing/removal/content/review endpoints support video and private single-byte ranges. `kind=video` selects the review queue. New photo/video originals expire 90 days after first sharing; visibility toggles never extend the deadline. See [exact limits, privacy, retention and deployment](VIDEO-INTRODUCTIONS.md).

`GET/POST /api/profiles/me/voice-introduction` manages one private profile audio clip up to 30 seconds. Shared-media routes handle playback and owner visibility. Staff use `kind=voice` for review. [Profile voice introductions](PROFILE-VOICE-INTRODUCTIONS.md)


## Account enforcement and appeals

Report-backed warnings, temporary suspensions, bans, an owner-only restricted-access portal, separate privacy-only sessions, paged staff decisions/audit and independent versioned appeal review are implemented. See [routes, proof requirements and limits](MODERATION-ENFORCEMENT.md). Portal authentication uses `X-Moderation-Access`; staff authentication uses an ordinary authenticator-confirmed session plus fresh password/TOTP for mutations. All gateway account requests still receive live validation.


## Identity verification

Private `/api/auth/identity` status, session creation/continuation/refresh/withdrawal, MFA-protected staff review and the signed public `/api/auth/identity/webhook` are documented in [Identity verification](IDENTITY-VERIFICATION.md). Webhook bytes and `Stripe-Signature` are preserved unchanged through web and gateway. Identity is off by default; test responses do not unlock accounts. Verified-member access now requires a current live adult attestation in addition to the account flag.


## Payments and billing

Owner billing/order/receipt/subscription controls, the narrowly scoped privacy-session cancellation routes, staff reconciliation and the three raw signed webhook paths are documented in [Payments and billing](PAYMENTS-AND-BILLING.md). Live checkout remains off. Test payments never grant paid membership, and the return URL never confirms payment. Only Stripe automatic renewal is implemented; Paystack and Flutterwave currently support one-time paid periods.


## Real-time web messaging

`GET /api/relationships/events` streams authenticated, content-free synchronization hints. Own `GET/PUT /api/relationships/live-settings`, participant `GET /connections/:id/live` and `POST /connections/:id/typing` add mutual opt-in activity sharing. Session tokens stay in headers; privacy-only sessions are excluded. See [real-time messaging](REALTIME-MESSAGING.md) for exact expiry, consent, cleanup and proxy limits.


## Consent-based foreground calls

Authenticated participant routes cover GET /api/relationships/calls, POST /connections/:id/calls and GET /calls/:id plus POST accept/decline/end/heartbeat, GET ice, and GET/POST signals. Women invite after the conversation begins; both consent, device binding and current authority are enforced server-side. Signaling is ephemeral and the application does not relay live media. Normal calls remain off pending separate TURN validation. See [bodies, bounds, privacy and deployment](CONSENT-BASED-CALLS.md).


## Private voice messages

Authenticated /api/relationships routes add GET/PUT /connections/:id/voice-settings, GET/POST /connections/:id/voice-notes, GET /voice-notes/:id[/content], POST /voice-notes/:id/send and /withdraw, plus MFA-protected /staff/voice-notes review routes. Binary uploads use supported Content-Type, UUID X-Upload-Id and X-Voice-Consent. See [full voice contract and limits](PRIVATE-VOICE-MESSAGES.md). No public audio URLs or query-string tokens are supported.


## Private conversation photos

Under /api/relationships: GET/PUT /connections/:id/photo-settings, GET/POST /connections/:id/photos, GET /conversation-photos/:id[/content], POST /conversation-photos/:id/send and /withdraw, plus MFA-protected /staff/conversation-photos review routes. Binary uploads require supported Content-Type, UUID X-Upload-Id and X-Photo-Consent. Viewing returns optimized WebP only; retained originals are limited to own private exports. See [full photo contract and retention](PRIVATE-CONVERSATION-PHOTOS.md).


## Notification choices and optional delivery

Under `/api/relationships`: GET/PUT `/notification-preferences`, GET `/notification-deliveries`, POST `/notification-deliveries/:id/cancel|retry`, GET `/staff/notification-delivery`, and POST `/staff/notification-deliveries/:id/cancel|retry`. Under `/api/auth`: GET `/notification-delivery` and GET `/notification-delivery/:id/preview`. Notification history accepts category filtering and scoped read-all. Member ownership, current sessions and MFA operator roles are enforced. Local previews send no email. See [complete contracts, status meanings and bounds](NOTIFICATION-DELIVERY.md).

## Date plans and trusted contacts

The date safety API supports private plans, consensual trusted-contact pairing, shared-plan expiry and in-app check-in notices. See [the date safety API and data lifecycle](DATE-SAFETY.md).

## Fraud risk review

Staff can review financial solicitation, impersonation and romance scam reports, open report evidence, and triage live duplicate-document conflicts. See [fraud review routes and access rules](FRAUD-REVIEW.md).
