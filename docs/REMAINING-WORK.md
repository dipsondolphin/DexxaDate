# Remaining work · updated 17 December 2026

All 27 original areas remain tracked below. Implemented source, activated providers, external acceptance and public-launch approval are separate milestones. No new percentage is inferred from test counts.

The optional core/platform bridge now has explicit private Docker wiring, current/legacy Paystack callback support and actual HTTP regression coverage. The [17 December update](CORE-INTEGRATION-2026-12-17.md) passed local core/backend/build checks. Broader member/staff integration, privacy participation and single-authority financial/verification cutover remain open; no deployed provider or launch scenario was closed by these fixture tests.

Baseline [public GitHub CI passed all four jobs](https://github.com/dipsondolphin/DexxaDate/actions/runs/50034533179) at code commit `879c397`. Preserve that tested baseline while completing the remaining cutover, provider, device and deployment release gates.

## Completed deployment checkpoint

Release `ffdf8e1e22cb` runs at `https://192.168.100.68:8444/`. All 11 LAN HTTPS checks passed. The encrypted PostgreSQL backup restored in isolation with matching row counts and SHA-256 fingerprints for 52 tables. SSH independently verified the completion receipt and certificate-verified health endpoint. The original member site remains available on 8443. New paid/identity integrations remain disabled. See [Phase 11](../platform/PHASE-11.md).

## Original core launch acceptance

The [financial cutover and provider cleanup guide](FINANCIAL-CUTOVER.md) covers the implemented activation and rollback paths, current member reads, live checkout handoff, referral deliveries and provider confirmation. The deployment and operator reconciliation still need the configured target, frozen source snapshots and real provider access.

PostgreSQL export/erasure participation, database resurrection guards, recovery-overlay tooling and staged membership/referral import are now implemented and locally tested. See [the new module guide](PLATFORM-PRIVACY-AND-MIGRATION.md). Deployment activation, actual vendor cleanup, a real restored-database overlay and single-authority financial cutover remain open. Staged records do not activate member benefits.

The [12-scenario core acceptance ledger](FINAL-ACCEPTANCE.md) still has **10 open scenarios**. Export check 1 and reporting/decision check 10 passed. The separate 11-check deployment batch does not renumber that ledger.

| Existing check | Still required |
| --- | --- |
| 2 · Account deletion | Authorized QA deletion review, completed erasure receipts and denied account/media access. |
| 3 · Recovery after deletion | Apply completed deletions to an isolated older backup; prove erased accounts/media remain inaccessible. The 52-table restore does not establish this. |
| 4 · Public HTTPS | Controlled public staging hostname, trusted certificate, external reachability, redirects and actual callback/return routes. |
| 5 · Recovery email | Actual inbox receipt, password reset preserving MFA and rejected link reuse. |
| 6 · Identity | Selected provider sandbox decision/callback; separately approved live verified-member acceptance. |
| 7 · Sandbox payments | Completed checkouts, signed callback replay and reconciliation for enabled Stripe/Paystack/Flutterwave routes. |
| 8 · Subscription lifecycle | Genuine renewal, failure, cancellation and correct paid-through/access/replay behavior. |
| 9 · Two-phone journey | Discovery, woman-initiated interest, acceptance, first message, reply, notification and block on physical phones. |
| 11 · Operational alert | Provider acceptance and actual operator mailbox receipt. |
| 12 · Live paid access | After sandbox acceptance, one explicitly authorized live purchase with correct amount, receipt and paid entitlement. |

## Full remaining scope

Launch-critical work comes first. Deferred features must be disabled and excluded from first-release promises and paid benefits. Android packaging stays last after major backend/web work; iOS remains part of the original scope.

| Original area | Remaining work |
| --- | --- |
| 1 · Identity | Activate the selected ID/liveness/age providers, approved country/document routes, actual callbacks, physical-device capture, recovery, manual review and vendor cleanup. Validate duplicate signals. Education/career/social verification remain later features. |
| 2 · Profiles/media | Authenticated verified-member publication/viewing and physical-device acceptance; production storage/key/CDN operations, authenticity checks and staffed review. The 3–10-photo rule, 30-second/2 MB video pipeline and 90-day original retention are implemented foundations. |
| 3 · Women-led relationships | Deployed cross-account/device acceptance of initiation, continuation, pause/resume, visibility and blocking. Advanced pacing, comfort controls and private circles remain. |
| 4 · Matching | Curated recommendations, personality/value/family/communication assessments, deeper compatibility reports, preference semantics and evaluated explainable AI suggestions. |
| 5 · Messaging/calls | Physical-device/background and scaled delivery; TURN/relay media proof, privacy/reconnection tests, native parity, translation, transcription and advanced conversation assistance. Calls remain disabled until accepted. |
| 6 · Fraud prevention | Provider-backed scam/solicitation detection, duplicate identities/accounts, suspicious behavior, image reuse, fraud rings, investigations and false-positive handling. |
| 7 · Device/location | Reliable device attestation/reputation, consented GPS and geo mismatch, VPN/proxy/TOR risk feeds, root/emulator checks, reverification and appeals. Current advisory IDs are rotatable. |
| 8 · Moderation | Staffed review, takedown/appeal operations and quality controls; validated automated image/video/text/OCR/audio/URL screening and multilingual moderation. |
| 9 · Emergency/date safety | Production trusted contacts/check-ins, live location, SOS, local response integrations, escalation ownership and clear service limits. |
| 10 · Administration | Explicit staff-role migration, scoped MFA access, consolidated trust/fraud/billing/compliance dashboards, regional permissions, audit review and larger queues. |
| 11 · Support | Staffed help/financial contacts, response targets, attachments, escalation and external delivery. Expanded ticketing can follow core launch. |
| 12 · Notifications | Verified sending domain, delivered recovery/operational emails, enabled SMS/WhatsApp fallback, bounce/failure monitoring and consented browser/native push on real devices. |
| 13 · Payments/subscriptions | Approved merchants, country/currency/pricing policies and actual payment/callback/replay/renewal/cancellation/refund/dispute/reconciliation acceptance. One authorized live purchase before rollout. Optional Paddle can stay disabled. |
| 14 · Paid fulfillment | Deliver every advertised benefit through one entitlement/credit authority. Finish or omit boosts, super likes, incognito/travel and other incomplete experiences; catalogue and credit records alone do not deliver them. |
| 15 · Referrals | Approved redeemable benefits, pilot/new-ledger reconciliation, redemption, self-referral/duplicate-identity abuse checks and published terms. The 80% qualification and single-award behavior exist. |
| 16 · Hospitality | Real business verification, supplier integrations, dependable availability, actual booking/payment confirmation, cancellation/refunds, partner subscriptions, featured placement, commissions and settlement. |
| 17 · Community/events | Production verified events, community rooms, discussions, stories, ticketing, coaching/learning content, moderation and event staffing. Free venue events exist as a pilot. |
| 18 · Relationship experiences | Elite/private circles, deeper faith/cultural/family compatibility, coaching, progression/timeline experiences and remaining relationship modes. |
| 19 · International | Full requested 20+ languages with English fallback, native-speaker/RTL/accessibility QA, localized legal/support text, synchronized preferences, regional launch/payment controls, fresh FX monitoring and clear local-display/USD settlement. |
| 20 · Native apps | After major web/backend completion: Android/iOS parity, physical-device camera/biometrics/push/GPS and purchase/restore/account-switch acceptance, measured speed/motion/memory/battery, security/accessibility review, production signing and store releases. Existing builds are previews. |
| 21 · Account security | Real recovery delivery, hardened secrets/rotation, least privilege, independent security review/remediation and sensitive-action/recovery abuse testing; later passkeys/security keys. |
| 22 · Privacy/compliance | Add new PostgreSQL data and enabled vendors to export/erasure; prove withdrawal/deletion propagation, manage oversized exports and holds, apply erasures after recovery, approve retention/residency/age/biometric/cross-border policies and obtain legal review. |
| 23 · Infrastructure | Public hosting, WAF/rate controls, CDN/storage, least-privilege DB application/migration roles, pinned images, external monitoring, delivered alerts, scheduled off-host encrypted backups and protected key recovery. Test authenticated load, failure behavior and storage growth. |
| 24 · Installation/release | Integrate the main journey with new services; reconcile/migrate memberships, credits, badges and roles to one authority. Rehearse cutover, version-to-version application rollback and deletion-aware recovery; complete CI/release gates and public deployment. LAN deployment/restore passed. |
| 25 · Design/docs | Complete Figma tokens/components, remaining web/mobile/admin screens, prototypes/motion, consistent member copy/branding, accessibility and current API/operator runbooks. |
| 26 · Dexxa integrations | Actual DexxaID/Pay/Notify/AI/Analytics/Compliance contracts, authentication, notifications, fraud intelligence, ban synchronization and acceptance. |
| 27 · Launch operations | Approved terms/privacy/refunds/pricing/tax policies, merchant eligibility, staffed moderation/safety/financial contacts, incident procedures, pilot rollout/rollback ownership, store disclosures and agreed capacity/support targets. |

## Delivery order

1. Integrate and test authenticated core flows and scoped staff access; reconcile legacy state before switching member traffic.
2. Provision public HTTPS staging and activate only approved identity, payment and communication routes.
3. Close original core acceptance plus new-platform privacy/cutover/security and authenticated load/device gaps.
4. Release the limited mobile-first web product with deferred features disabled and unadvertised.
5. Complete native parity, physical-device acceptance, signing and Android/iOS store releases after major web/backend work.
6. Continue the remaining full-platform features in later updates.

Historical percentage estimates in older documents have not been recalculated by this backlog review. No production certification or universal fraud/security guarantee is claimed.
