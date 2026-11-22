# Solace engineering foundation

Brand: Solace, informed by the DexxaDate requirements. AI remains disabled. This checkout is a working visual prototype plus an independent backend pilot, not a completed enterprise release.

## Implemented

- Responsive React 19 / TypeScript client, Vite build, design tokens, reduced-motion support, keyboard focus handling, accessible control labels.
- Sample discovery, city/age/intention filters, online and saved views, shared-value explanations, local profile editor, likes, local draft conversations, local RSVPs, block/unblock and data reset.
- No paid checkout, real RSVP, live message delivery or identity verification claims.
- Independent Node 24 identity, profile, relationship and referral processes with separate SQLite databases. Gateway applies authentication and 3.5-second downstream deadlines. Health endpoints do not depend on other services.
- Server-side women-first interest, mutual acceptance, woman-first message authorization, participant authorization, adult age validation, parameterized database statements, bounded JSON and message sizes, scrypt passwords and short-lived signed access tokens.
- Persistent server-side blocks, private report history, final connection closure/decline, transactional safety audit records, and blocked-pair discovery filtering. Report submission can atomically block a member. Unblocking never restores a connection. Pending or closed connections cannot exchange messages. Message authorization is checked after request-body parsing inside the database transaction.
- Paged, membership-limited account discovery; live identity-status checks; explicit field sharing; reversible hidden suggestions; versioned profile visibility; exact shared-answer explanations without AI scoring. Connection participants can view only shared profile details.
- Versioned, sequential milestone proposals with recipient agreement, women-controlled pause/resume, persistent journey events and generic private notifications. Both participants retain safety controls during a pause.
- Docker pilot topology, per-process memory limits and private backend networks.

## Deployment boundaries

Sample discovery remains browser-local. The My account workspace now calls the local gateway for explicit registration, login, profile editing, member discovery (verified accounts only), and connection requests/acceptance. Real account records never become sample profiles. Session tokens stay in React memory and expire after 15 minutes; refresh signs out. Passwords and tokens are never placed in browser storage. SQLite stores local account/profile data; disk encryption is not configured by this application. Browser-local sample conversations are not suitable for sensitive data.

SQLite is for a low-resource pilot. No shared service database is used. Before multi-instance deployment, migrate each service's store to its own PostgreSQL database/role, add versioned migrations and transactional outbox workers. Never let one service write another service's tables. Proposed production schema is in `schema.sql`; it is not an applied migration.

Failure isolation: profile creation failures do not stop existing relationship reads or identity login. Relationship writes that require profile lookup fail closed with a short timeout. Gateway and the host remain shared failure domains. Redundant gateways, multi-zone hosts and independent databases are required for high availability. This is not a claim that a single 4 GB host is enterprise-resilient.

## Required before public launch

1. Verified identity provider with signed callbacks, age assurance and manual review. There is deliberately no public verification bypass. New backend accounts remain unverified and cannot initiate real relationships.
2. Secure refresh/renewal, live recovery-mail delivery, passkeys, dedicated step-up and key rotation. Server-side session revocation is now implemented. Development tokens use one shared HMAC key; replace with asymmetric issuer keys and independently rotated service identities.
3. Staffed human moderation queues, retention policies, appeals and approved non-AI upload scanning. Server-side blocks and reports are implemented; they must be extended with operational review and retention controls before launch. Do not expose media uploads before scanning is implemented.
4. Payment adapters for Paystack, Flutterwave and Stripe, signature-verified webhooks, idempotency and reconciliation. Mobile billing rules require review before mobile purchases.
5. Transport security, managed keys, encrypted disks/backups, restore drills, WAF, external rate limiting, request concurrency limits, audit redaction, secret management, security testing and independent review. Pilot in-memory rate limits are per process, not distributed abuse protection.
6. Complete policy/consent rollout, managed oversized export handling, backup/restore erasure integration, residency and lawful retention decisions. Account-owned live-store erasure now has reviewed holds, durable jobs, retries and resurrection fences; see ACCOUNT-ERASURE.md. Compliance requires operational controls and legal assessment; this repository does not claim GDPR/ISO certification.
7. Full native Android/iOS feature coverage and release validation, provider-backed calls, push notifications, real communities, event inventory and advanced administration/operations dashboards. A native Android pilot and basic MFA-gated staff roles already exist.
8. Complete translation, language review and RTL/accessibility QA beyond the partial 26-locale interface and 249 country/territory catalogue already implemented.
9. Contract/integration/load tests and failure-injection drills. Node tests cover women-first business rules and a real multi-process API journey, including authentication, owner-only profile reads, verification restrictions, participant access, first-message authorization and profile-service failure isolation. Docker runtime remains unverified until run on a Docker host.

## Profiles and referrals

The profile editor supports 47 additional details and field-level sharing. Canonical completion uses 20 non-sensitive core fields. Registered invite attribution and a separate credit ledger award 100 non-cash pilot credits once per invited account at 80% completion. Rewards reconcile after outages without blocking profile saves. See `PROFILES-AND-REFERRALS.md` for exact fields, API behavior, abuse limitations and remaining production work.

## Membership pilot

A separate membership service owns tier records, daily usage counters and blocked checkout quote records. The Free plan allows 3 first interests and 20 unique profile discoveries per UTC day; paid tier limits and advanced filters are enforced on the server. Safety remains independent. All paid checkout and add-on fulfillment is inactive. See `MEMBERSHIP.md` for exact entitlements, research references, implemented/planned status and production gaps.

## Safety pilot limits

Safety records live in the relationship service database and remain available when profiles are down. Discovery asks that service for exclusions and fails closed when safety cannot be checked. Report history is visible only to its reporter; block history only to the blocker. Internal exclusions are not routed publicly. Reports enter with status received. Authorized staff can now review, assign and internally escalate them; status changes create private in-app notices. No external emergency notification is sent. A per-account limit permits up to ten reports per hour. Safety audit records omit message text and report details. Audit storage is local and is not a tamper-proof compliance log. Reviewer roles and internal escalation are implemented. Retention, appeals, external event delivery and encrypted evidence storage remain outstanding.

## Future intelligence

Independent default-off feature flags exist for matchmaking, moderation and assistance. There are no AI model calls, API keys, prompts or inference dependencies. Future intelligence should consume explicit contracts through a separately deployed service, with independent flags, privacy review and bounded fallbacks. Core matching must continue through deterministic criteria.

## Design specification

Background #100E16; sidebar #15121B; panel #19161F; rose #EAB3AC; gold #E2C6A5; body #EEE9F0; secondary #97909F. Spacing: 4, 8, 12, 16, 24, 32, 44. Corners: controls 7px, cards 11–14px, dialogs 18px. Manrope headings and DM Sans body with system fallbacks. Body 12–14px at default zoom, editorial display 38–49px. Responsive navigation changes to a drawer below 760px; discovery grid goes from four to two columns. Hover lift 4px/250ms; dialogs fade/translate 7px/200ms; all nonessential motion disabled for reduced-motion users. Portraits use third-party Unsplash URLs; procure licensed originals and self-host production assets. These portraits depict illustrative sample accounts, not actual members.

Planned Figma pages: Cover, Foundations, Components, Mobile, Web, Safety, Operations, Prototype flows. This is a source design specification; a Figma library has not been created.

## International, mobile and hospitality additions

Global reference-rate/country metadata and hospitality run as separate services with independent stores. UI localisation uses bundled partial dictionaries with English fallback, RTL and device-level regional preferences. Phone layouts are the primary design surface. The offline worker caches only static assets. Hospitality supports demo inventory and private partner onboarding, not real supplier fulfilment. See INTERNATIONAL-AND-MOBILE.md, HOSPITALITY.md and OPERATIONS-STATUS.md for exact scope and unimplemented operational modules.

The auth service now owns persistent revocable sessions and private authentication audit events. The gateway and domain services check account sessions with the auth authority on every authenticated request, with no positive cache; unavailable validation returns 503. Internal service credentials keep their explicit scope. See ACCOUNT-SECURITY.md for operational boundaries and API contracts.

Auth also owns encrypted authenticator factors, one-time recovery-code hashes and short-lived password-verified challenges. Mandatory authenticator-confirmed staff sessions are enforced by the operations service using current auth-authority metadata, not client claims. See MFA.md.

Auth now owns purpose-bound account-action tokens and an encrypted transactional email outbox. A separately activated sender can deliver messages; default local operation uses previews and sends nothing externally. See EMAIL-RECOVERY.md.

Account messaging now uses private conversation summaries, persistent sequence cursors, idempotent sends and participant-scoped unread markers. Active web/native inboxes poll; they are separate from the browser-local sample rehearsal. See MESSAGING.md. The native Android pilot and its remaining performance, integration and release requirements are documented in ANDROID-APP.md.

Background personal-data exports use per-store immutable encrypted snapshots, leased page collection and private streaming through auth, gateway and web/nginx. See [export architecture and limits](PERSONAL-DATA-EXPORTS.md).

Private profile photos live in encrypted chunks in the profile database, with bounded Sharp normalization and manual moderation gates before owner sharing. Content access checks live sessions, identities and relationship exclusions. Uploads and WebP content have explicit proxy handling. See [media architecture and limits](PRIVATE-PROFILE-PHOTOS.md). Video introductions and original cleanup are now implemented; see [video delivery](VIDEO-INTRODUCTIONS.md).


## Foreground live-call transport

Foreground call code and direct-browser fictional QA are implemented; normal calling remains off pending separate TURN and deployment validation. See [call implementation and activation limits](CONSENT-BASED-CALLS.md). The user requested user-to-user calls to avoid loading the small application server. One-to-one calls use WebRTC direct media where network and privacy settings allow, with the app service handling authentication, consent, signaling and bounded audit metadata. TURN relaying remains necessary on some networks and for a relay-only privacy mode; relay infrastructure must be separate from the 4 GB / 2 CPU app server. Do not promise every call can avoid all servers. No default call recording is planned. Call providers, relay cost/capacity, abuse controls and real-device connectivity/load tests remain outstanding. See [WebRTC peer connections](https://webrtc.org/getting-started/peer-connections) and [TURN](https://webrtc.org/getting-started/turn-server).


## Optional notification delivery

Relationships owns versioned category choices and a transactional content-free outbox. A stateless worker leases one job at a time; auth checks a current private permit, resolves the confirmed destination and stores a separate-key encrypted, immutable generic email. Normal local mode creates owner-only previews without contacting a provider. Only explicitly activated auth can reach the fixed email provider endpoint. Consent, read state, live restrictions and social connection boundaries are rechecked before handoff; accepted sends cannot be recalled. Exports, erasure fences, expiry, bounded retries and role/MFA recovery are integrated. See [notification architecture and verification](NOTIFICATION-DELIVERY.md).
