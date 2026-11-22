# Complete platform checklist

All 27 areas from the user-pasted scope are retained. Android is a workstream within the platform. The [original snapshot](BASELINE-PLATFORM-SCOPE.md) is preserved; machine-readable tracking is in [shared/platform-roadmap.json](../shared/platform-roadmap.json). Regenerate this checklist with node scripts/update-roadmap.mjs after updating that file.

The current estimate is approximately 50% complete / 50% remaining, reassessed 2026-11-13. Provisional effort-weighted engineering estimate from inspected code, passing tests and build evidence across all 27 areas. Area scores and weights are engineering judgments; not a count of completed features, a security audit or launch approval. See the [completion audit](COMPLETION-AUDIT.md) for weights, per-area assessments, evidence and limits. No entire area below is marked complete.

| Area | Status | Current note |
| --- | --- | --- |
| 1. Identity verification | partial | Live attestation authority, provider adapter, consent, signed callbacks, worker/review and provider-cleanup code are implemented and tested with fictional data. The normal provider is off; real onboarding/activation and independent validation remain. |
| 2. Profiles and media | partial | Web profiles support private reviewed voice introductions up to 30 seconds and galleries of three to ten approved, owner-shared photos. Production moderation, authenticity checks and delivery remain. |
| 3. Women-led relationships | partial | Phone-width web walkthrough verifies named member discovery, first interest, direct notification handoff, mutual acceptance and the first message. Staging identity and abuse validation remain. |
| 4. Matching and compatibility | partial | A shared-answer report compares four explicitly shared categories on accepted verified connections. Curated matching, deeper assessments and AI remain. |
| 5. Messaging and calls | partial | Private inbox catch-up reconciles uncertain sends without duplication. Temporary call interruption pauses media until fresh authority, and blocking clears connected clients. Staging relay, native parity, translation and production validation remain. |
| 6. Fraud prevention | partial | Member reports, document conflicts and separately consented offline network signals feed staff review. Automated scam and bot detection, provider activation and fraud-ring analysis remain. |
| 7. Device and location controls | partial | Remembered browsers, consented coarse location storage and optional trusted-edge network review work in local fixtures. Live feeds, GPS validation, device attestation and reverification remain. |
| 8. Content moderation | partial | Manual media review plus actual warnings/suspensions/bans, private appeals and independent staff outcomes work locally. Automated/global screening, content takedown operations and production staffing remain. |
| 9. Emergency and date safety | partial | Private date plans and check-ins include published venue search and current open times. Live location, emergency dispatch and production response remain. |
| 10. Advanced administration | partial | Authenticated staff can review partner listings and network flags with scoped queues and recorded outcomes. Regional roles, larger-scale operations and consolidated dashboards remain. |
| 11. Support operations | partial | Private threaded replies, searchable queues, cursor paging and a self-service help center work. Attachments, staffing, external delivery and response targets remain. |
| 12. Notifications | partial | The private notification bell, preferences and local delivery work. Interrupted jobs reconcile recorded receipts and retain provider retry delays. Live email, bounce processing and push remain. |
| 13. Payments and subscriptions | partial | Members have private receipts and confirmed paid-through dates. Staff can find holds by checkout reference and admins can export audited payment records. Merchant sandbox, settlement matching, refunds and plan changes remain. |
| 14. Paid feature fulfilment | partial | Paid plans have private named searches and existing quota/filter entitlements. Boosts, travel mode, incognito discovery and other paid benefits remain. |
| 15. Referral rewards | partial | Attribution and 80% awards are durable. Staff can hold and release rewards and admins can reverse once with fresh MFA. Duplicate-identity validation and redemption remain. |
| 16. Hospitality marketplace | partial | Reviewed partner listings can publish. Partner-controlled inventory and confirmations work behind an activation switch, with private cancellation and no online payment. Partner subscriptions, production operation and supplier integrations remain. |
| 17. Community and events | planned | An opt-in pilot supports free venue-hosted events and verified member registration. Community rooms, group discussion and staffed event operations remain. |
| 18. Additional relationship experiences | planned | Outstanding against the enterprise specification. |
| 19. International readiness | partial | English fallback, right-to-left locale mapping, USD-only pricing and invalid cached-rate fallback are covered. Translation coverage and production currency operations remain. |
| 20. Native mobile applications | in progress | Android 0.3.0 adds inbox organization and partner listing labels. ARM64/x86_64 preview compiled and launched on an API 37 x86_64 emulator. Store signing, wider native parity and physical-device benchmarks remain. |
| 21. Further account security | partial | Revocable sessions, adaptive password throttling, MFA and recovery retries work locally. Live recovery email, passkeys, production keys and independent assessment remain. |
| 22. Privacy and compliance | partial | New private support, discovery and venue records join export and account erasure. Production retention, residency and compliance assurance remain. |
| 23. Production infrastructure | planned | Local worker freshness and service health diagnostics and a fictional SQLite restore drill work. Production alerting, recovery, infrastructure and load testing remain. |
| 24. Installation and release | partial | Web preview release checks and a credential-redacting preflight cover seven provider integrations. Staging deployment, recovery rehearsal, live activation and release testing remain. |
| 25. Design system and documentation | partial | Web/native design foundations and documentation exist; complete Figma, product coverage and accessibility review remain. |
| 26. Dexxa ecosystem integrations | planned | Outstanding against the enterprise specification. |
| 27. Launch operations | planned | Outstanding against the enterprise specification. |

## Retained scope by area

These are the original remaining-scope descriptions, retained even when later increments implement part of an item. Use the status table and linked delivery documents for current evidence.

### 1. Identity verification

Government ID integration, verified age, selfie/face matching, liveness, deepfake detection, duplicate identities, education/profession verification, verification review and recovery.

### 2. Profiles and media

Real photo uploads, video profiles, voice introductions, secure media storage, processing/compression, upload moderation, media authenticity checks and full profile-strength scoring. Detailed text profiles already exist.

### 3. Women-led relationships

Complete production discovery/connection interface, conversation continuation controls, progression stages, interaction pacing, women-only visibility controls and private dating circles. Core initiation rules already exist on the backend.

### 4. Matching and compatibility

Personality assessments, shared-values scoring, emotional and behavioural compatibility, communication styles, family compatibility, curated daily matches, compatibility reports and recommendation explanations.

### 5. Messaging and calls

Production chat interface connected to real accounts, real-time delivery, typing indicators, read receipts, attachments, voice messages, transcription, secure voice/video calls, translation and conversation starters.

### 6. Fraud prevention

Romance-scam and financial-solicitation detection, duplicate accounts, fraud-ring analysis, suspicious behaviour, image reuse, bot detection, risk scoring and investigation workflows.

### 7. Device and location controls

Device reputation, GPS validation, location mismatch checks, VPN/proxy/TOR risk checks, emulator/root/jailbreak detection, reverification and false-positive appeals.

### 8. Content moderation

Pre-publication image/video screening, nudity detection, OCR, voice/text moderation, URL scanning, evidence handling, content removal, sanctions, appeals and moderation staffing.

### 9. Emergency and date safety

Trusted contacts, safe-date check-ins, consent-based location sharing, silent SOS, overdue check-in escalation, verified venue recommendations and actual response integrations.

### 10. Advanced administration

Regional/scoped permissions, member enforcement, suspensions/bans, supervisor workflows, appeals, compliance console, fraud/security dashboards, case search and pagination, analytics, maps and external audit retention. Basic staff queues and assignment already work.

### 11. Support operations

Staff availability, response targets, ticket routing, multi-message support conversations, attachments, escalation policies, knowledge base and live support integrations.

### 12. Notifications

Browser/native push, live email activation, SMS, delivery preferences, retries/monitoring, bounce handling and operational alerts. In-app notifications and local authentication-email previews already work.

### 13. Payments and subscriptions

Live Stripe/Paystack/Flutterwave checkout, signed webhooks, subscription renewals, upgrades/downgrades, cancellation, failed-payment handling, receipts, refunds, reconciliation and mobile-store billing review.

### 14. Paid feature fulfilment

Real boosts, priority placement, premium visibility, paid circles, feature purchases, eligible trust discounts, country/pilot pricing policies and enforcement of every purchased benefit. Existing prices and checkout quotes do not collect money.

### 15. Referral rewards

Credit redemption, eligible rewards, anti-abuse checks, duplicate/self-referral prevention, reward terms, reversals and reporting. The one-time 80%-profile-completion award already works as a noncash pilot ledger.

### 16. Hospitality marketplace

Business verification and approval, published listings, real supplier inventory, live availability, genuine booking confirmation, cancellations/refunds, partner subscriptions, commissions, settlement and partner analytics. Existing venues/reservations are demonstrations.

### 17. Community and events

Real stories, community rooms, discussions, event organizers, verified events, ticketing, speed dating, webinars, coaching and relationship-learning content.

### 18. Additional relationship experiences

Travel mode, invitation-only elite circles, faith/professional experiences, relationship timelines and deeper goal/family assessments.

### 19. International readiness

Complete translations beyond common interface labels, language review, translated moderation/support, comprehensive RTL/accessibility testing, regional policies and production pricing/FX handling. Country/currency display is already present.

### 20. Native mobile applications

Android and iOS apps, native navigation/animations, camera verification, GPS, biometric login, push notifications, deep links, device testing and app-store releases. The current mobile-first web app is not a native app.

### 21. Further account security

Passkeys/security keys, sensitive-action step-up, adaptive password-login throttling, factor-loss recovery, key rotation/KMS, production session policies and independent security assessment. Sessions, authenticator MFA and local recovery flows already work.

### 22. Privacy and compliance

Consent records, data export/deletion, retention policies, data minimization, residency controls, legal holds, privacy/legal review and evidence for GDPR/NIST/ISO alignment.

### 23. Production infrastructure

Production database migration, optimized queries/indexes, Redis, durable queues, CDN/media delivery, WAF/DDoS controls, monitoring, alerts, backups, restore drills, failover, load testing and deployment hardening.

### 24. Installation and release

Complete Ubuntu setup, SSL/firewall automation, service supervision, secrets provisioning, migrations, rollback, CI/CD and a verified one-command deployment. The existing installer only starts the Docker pilot.

### 25. Design system and documentation

Complete Figma library, tokens, reusable components, remaining mobile/web/admin screens, prototype flows, motion specifications, full API/operational documentation and accessibility review.

### 26. Dexxa ecosystem integrations

Actual DexxaID, DexxaPay, DexxaNotify, DexxaAI, DexxaAnalytics and DexxaCompliance connections, shared contracts, authentication, fraud intelligence and cross-platform enforcement.

### 27. Launch operations

Staff onboarding/training, moderation coverage, incident response, customer support, provider agreements, release testing and a controlled launch.

AI matching, moderation, coaching, translation and forecasting remain later-phase work and inactive for launch. Providers, operational staffing, security validation and actual release evidence are tracked separately from local code.
