# Remaining work against the full enterprise brief

The authoritative [27-area checklist](PLATFORM-CHECKLIST.md) preserves every area in the user-confirmed [original snapshot](BASELINE-PLATFORM-SCOPE.md). Native Android is part of that platform scope.

The [current completion assessment](COMPLETION-AUDIT.md) records a recalculated planning estimate and per-area evidence. It is not a measured engineering-hours score or delivery commitment. The scope includes production web, native mobile, global operations and design deliverables; the working local pilots represent only part of that scope. Use verified acceptance criteria and remaining-work estimates as the backlog is prioritized.

| Area | Remaining deliverables |
| --- | --- |
| Identity | Approved ID provider, face match, liveness, verified age, deepfake/duplicate identity controls, verification recovery and retention |
| Account security | Live email delivery/monitoring, passkeys/security keys, dedicated sensitive-action step-up, adaptive password-login throttling, encrypted storage/keys and security assessment; revocable sessions and authenticated password changes now work |
| Fraud / device controls | Scam and solicitation detection, anomaly review, duplicate accounts, IP/device reputation, tested VPN/proxy/location controls and false-positive handling |
| Core relationship experience | Production recommendation engine, compatibility assessments, preference semantics, private circles and scalable discovery; pilot sequential milestones and pause/resume now work |
| Media and communication | Video/voice storage and processing, automated content scanning, production photo storage/review operations, WebSocket/native-push delivery and advanced chat features, calls, translation, receipts and voice transcription |
| Moderation and governance | Sanctions, content removal, appeals, regional scope, case detail/search/pagination, response targets, supervisor escalation, notification delivery and staffing |
| Emergency features | Consent-based trusted contacts, safe-date check-ins, SOS, local response integrations and staffed operational protocols |
| Payments / paid features | Provider credentials and live checkout, signed webhooks, subscription lifecycle, country pricing policy, receipts/refunds, entitlement fulfilment and store billing policy review |
| Referral rewards | Credit redemption, eligible-benefit catalogue, fraud prevention, reward terms and abuse handling; the existing 80% profile award remains a noncash pilot ledger |
| Notifications | Browser/native push, email/SMS providers, delivery preferences, retries and delivery monitoring; private polled in-app notifications now work |
| Hospitality | Business verification/review, published inventory, supplier integrations, live availability, real booking confirmation/cancellation/refunds, partner subscriptions and commission settlement |
| Social and events | Real community rooms, discussions, stories, verified events, ticketing, coaching and learning content |
| International | Full language coverage beyond core translated labels, translation QA, RTL/accessibility review, regional policies and production pricing/FX handling |
| Native mobile | Complete native parity, provider integrations, camera/GPS, push, app links, performance/accessibility/security QA and store releases; a React Native Android pilot is in progress |
| Compliance | Full policy/consent rollout, managed oversized export handling, backup/restore erasure integration, lawful retention/hold decisions, residency and privacy/legal review; scoped export, optional preferences and the complete active-store owned-account erasure workflow now work |
| Infrastructure | Hardened deployment, production database strategy, queue workers/Redis/CDN, WAF, logs/metrics/alerts, backups/restore, load/failover testing and operational runbooks |
| Design / integration | Complete Figma tokens/components/prototype flows, remaining product screens, DexxaID/Pay/Notify/AI/Analytics/Compliance contracts and integrations |

AI remains inactive at launch unless separately enabled with approved providers and validated workflows. Existing account/profile editing, women-first backend rules, blocking/report storage, referral ledger, membership limits/quotes, regional display, demo hospitality inventory and restricted staff tools are pilot implementations; they do not establish enterprise readiness.

Server-controlled case assignment, priority/internal escalation and private in-app notifications are implemented. All remaining production services need realistic acceptance criteria and actual connected providers before launch claims can be made. The current assessment includes these working increments.

The account-security increment adds active-session controls, server-backed logout, global logout, authenticated password changes and private security activity. Production identity, payments, moderation, full native delivery and operations remain substantial.

Authenticator MFA, recovery codes and mandatory TOTP-confirmed staff sessions are now implemented. Live email delivery, production identity and broader launch requirements remain.

Email confirmation and forgotten-password recovery now work through local encrypted previews. Real delivery awaits provider/domain configuration and sender activation; MFA is preserved during resets.

The web account inbox, paged text history, safe retries, own unread markers and conversation safety controls are now implemented. Remaining chat work includes real-time transport, typing, media, calls, moderation and production encryption. Native Android is explicitly a primary deliverable; performance/effect/security acceptance criteria are in ANDROID-APP.md.

Android 0.2.0 and the web pilot now add paged discovery, shared-answer explanations, connection-profile privacy, agreed milestones, women-controlled conversation pause/resume, a native referral wallet, notifications, plan quotes and support tickets. See [connection journeys](CONNECTION-JOURNEYS.md). These are implemented pilot increments within the unchanged enterprise scope; provider-backed identity, payments, moderation and physical-device acceptance remain open.

Further Android work is deferred until major backend/web coding is complete. Account-owned active-store erasure and bounded background personal-data exports are completed modules. Broader privacy/production obligations and managed oversized requests remain outstanding. See [delivery order](DEVELOPMENT-PRIORITIES.md), [account erasure](ACCOUNT-ERASURE.md) and [privacy controls](PRIVACY-CONTROLS.md).

The bounded [background personal-data export module](PERSONAL-DATA-EXPORTS.md) is now implementation-complete (12/12 acceptance checks). Private profile photos are complete. Video introductions and 90-day original cleanup are complete; moderation enforcement and appeals are next. Android stays last.

The [private profile-photo module](PRIVATE-PROFILE-PHOTOS.md) is implementation-complete (12/12 checks). The video pipeline now enforces 30 seconds, 480p and 2 MB after actual compression; original media cleanup is automatic after 90 days. See [video delivery](VIDEO-INTRODUCTIONS.md).
