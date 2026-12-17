# Original DexxaDate product requirements

Consolidated faithfully from the user's supplied product brief and 24-screen journey. This is a requirements record, not an implementation or certification claim. The later [phased request](PHASED-PAYMENTS-AND-VERIFICATION.txt) and [amendments](AMENDMENTS.md) record subsequent changes. No credentials are included.

## Mission and product principles

Build a complete, enterprise-grade global relationship platform called **DexxaDate**, in the DexxaByte ecosystem. It should be secure, fast, women-led, identity-verified, relationship-focused, integrity-first, fraud-resistant, clean and trustworthy. Women initiate interest, engagement and relationship progression toward men. Men cannot message first. Women control whom/when to engage, continuation and progression.

The user wants elegant, premium, safe, luxurious, emotionally intelligent, beautiful, clean, modern and highly polished experiences: Apple-level elegance, banking-grade security, Netflix-like smoothness and luxury lifestyle aesthetics. Named visual benchmarks include Tinder, Bumble, Hinge, Raya, Badoo, Match and Coffee Meets Bagel; the later design direction also references Revolut, Stripe and Airbnb. These are design/security aspirations requiring evidence, not achieved comparative or certification claims.

The platform is not intended as a hookup service. Requested rules prohibit nudity, pornography, explicit sexual content, prostitution/escorting, sugar arrangements, scams, impersonation, bots, illegal activity, fake GPS and VPN/proxy/TOR evasion. The user requested strict enforcement with reverification, blocks and shared bans. Actual enforcement needs defined policy, reliable evidence, reviewed false positives and regional/legal decisions; absolute fraud/content-prevention guarantees are not established.

Relationship modes: serious/long-term relationships, marriage, faith-based relationships, friendship/professional networking, elite verified members and private invitation-only circles. Women-priority ranking, female safety/comfort signals, respectful pacing, emotional compatibility, male behavior/conversation quality and women-only visibility controls are requested.

## Profiles and discovery

- Multiple profile photos, video and voice introductions; AI-assisted bios; personality tests; trust/compatibility/profile-quality badges; completion/strength scoring.
- Identity, age, city/country, languages, culture, ethnicity/race, faith/religion, political preferences, lifestyle, personality, work/career, education, profession and social verification.
- Relationship intent, marriage/children/family goals, communication and conflict style, financial expectations, travel/career/family preferences.
- Everyday interests, likes/dislikes, pets, cuisines/food type, diet, allergies/wellbeing, body type, sport/exercise and routines; many selectable options rather than long text forms.
- Per-field privacy/visibility, reviewed sharing, safe photo/media controls, advanced discovery filters and saved members/searches.
- Filter dimensions: age, distance, religion/faith, language, career/education, goals, trust/verification, women-first, online/premium/marriage intent and children preferences.

Later binding media/count/retention and sharing rules are in amendments. The original broad feature list does not override those exact corrections.

## Matching, relationships and AI

Requested: emotional-intelligence, behavior, shared-values, communication-style, lifestyle, faith/culture and family matching; confidence percentages, curated daily recommendations, reduced swiping, quality-over-quantity, compatibility heatmaps and reports.

AI Matchmaker should explain why a person may be suitable, possible challenges and conversation starters. Compatibility reporting spans values, faith, lifestyle, communication, emotional intelligence, family and conflict resolution. Family compatibility includes children, parenting, culture, faith, lifestyle and finances. Relationship timeline/forecasting, coaching and learning are requested future experiences; predictive accuracy must be evaluated rather than asserted.

Women control engagement/progression, acceptance, conversation continuation and visibility. Additional goals include invitation-only elite circles for verified professionals/executives/founders/doctors/lawyers and high-trust members.

## Communication and social

- Real-time messaging, typing, read receipts, unread/favorites/archive/search and respectful smart icebreakers.
- Voice messages/transcription, video/secure calls, video and voice profiles, live translation, sentiment/toxicity/scam/solicitation analysis and respectful coaching.
- Safety/report/block controls within conversations and calls; identity/trust indicators; clear consent and interaction permissions.
- Stories, community rooms, group discussion, verified matchmaking/speed-dating/faith/professional/women-only/VIP events, webinars, coaching and relationship-learning content.
- Travel mode: upcoming city/dates, temporary discovery, travel verification and safety.

The user later requested calls between users to avoid overloading the main server. Peer media and separately hosted relay fallback must be tested; universal direct connectivity is not assumed.

## Security, fraud, device and location

- OWASP-oriented controls: SQL injection/XSS/CSRF prevention, secure authentication/headers/sessions/access control, validation, rate limiting and audit logs.
- Fraud: romance scams, financial solicitation and suspicious language, multiple/duplicate accounts, fraud-ring clustering, behavioral anomalies, image reuse and investigations.
- Anti-impersonation: government ID, selfie/face matching, liveness, deepfake signals, reverse-image/duplicate-identity checks and recovery/review.
- Anti-bot: headless/emulator/automation signals, honeypots and behavioral mouse/typing indicators, subject to proportionate policy and validation.
- Location/device: real GPS, device reputation/fingerprints, IP reputation, SIM/WiFi signals, GPS spoofing, VPN/proxy/TOR, root/jailbreak and emulator checks; reverification and appropriately reviewed enforcement.
- DDoS controls: WAF, rate/burst limits, throttling, geo/traffic controls, caching and edge protection.
- Pre-publication content review: image/video/NSFW/nudity, OCR, audio/text/URL, illegal/violent/explicit material; unsafe content should not be published. Automated moderation is a requested feature with separate validation and operational staffing.

## International and money

Original ambition: 100+ languages, RTL/localized onboarding/moderation, regional modes, multicurrency and country pricing. The later immediate request specifies 20+ languages with English fallback and local-currency display with USD checkout. Country/territory display does not prove payment availability. See amendments for the language examples and the later channel-pricing policy issue.

Original payment providers: Paystack, Flutterwave and Stripe, across web/Android/iOS. Monetization: Free limits, subscriptions, dynamic/country/pilot pricing, pay-per-feature, premium/verified/invite-only tiers, clubs, feature unlocks and eligible trust-score discounts. Referral incentives were added later.

The phased engineering request later adds RevenueCat/App Store/Google Play digital purchases, Paystack-first Nigeria routing, Flutterwave fallback/international routing and optional feature-flagged Paddle/Stripe. Preserve provider/environment separation, integer currency amounts, authenticated callbacks, one entitlement authority, idempotent credits and protection against double billing. Hosted checkout/tokenized flows minimize raw card-data handling.

## Hospitality and revenue expansion

The later requested hospitality marketplace extends relationship experiences with hotels, lounges, holiday/travel providers, bars, eateries and other city meeting places. Partners should apply, verify/list, subscribe to inclusion/featured placement and manage availability. Couples should find suitable venues, check availability and book directly, with confirmations, cancellations/refunds, partner subscriptions, commissions/settlement and analytics. Demo reservations and real supplier-confirmed paid bookings must be clearly distinguished.

## Privacy, governance and operations

Requested: GDPR data rights/consent, deletion/export/minimization/residency, encryption in transit/at rest, audited access, legal holds and NIST/ISO alignment. The later biometric brief explicitly requires Nigerian NDPA/NDPR analysis, consent, retention/deletion, cross-border notes and a DPIA outline. These are implementation/governance obligations requiring review, not compliance certification claims.

Roles/screens: Global Admin, Admin, support, moderation, security/fraud, emergency, notifications, reports/flags, trust, compliance and analytics. Admin tools should support real-time monitoring, risk scores, fraud/geo maps, queues, case decisions/appeals, audit logs, regional scope and operational staffing. Ordinary members must not gain staff menus/permissions automatically.

Emergency/date safety: trusted contacts, emergency location share, silent SOS, safe meeting/check-in, overdue escalation, live monitoring and venue recommendations. Actual response integrations and stated service limits are required before claiming emergency protection.

Dexxa ecosystem: DexxaID, DexxaPay, DexxaNotify, DexxaAI, DexxaAnalytics and DexxaCompliance; shared auth, fraud intelligence, notifications and cross-platform bans.

## Performance and engineering deliverables

The requested initial target is Ubuntu 22.04, 4 GB RAM, 2 CPUs and 10 GB disk, with Redis/CDN/lazy loading, compressed WebP/AVIF, optimized queries/indexes, workers/async processing, caching and light bundles. This is a target to measure, not proof the complete platform fits that production budget. Mobile-first is a priority; the user estimates 97% mobile usage.

Web target: React/Next.js, TypeScript, Tailwind/Framer Motion or equivalent implemented polish. Mobile target: Flutter or React Native, with native animations/GPU performance, push, real-time updates, GPS/camera and biometric login. The later explicit stack is NestJS, Prisma, PostgreSQL, Redis, BullMQ, Docker, Next.js and React Native/Expo source.

Deliver full backend/frontend/mobile source, optimized schema/migrations, REST API (GraphQL optional), RBAC/token auth/private gateway, security architecture, API/design/motion documentation, Docker/DevOps, deployment guides and a one-command Ubuntu installer. The intended installer covers dependencies, services, PostgreSQL/Redis, SSL/firewall, environment, process supervision/caching and startup. Existing scripts' actual prerequisites/limits must be documented honestly.

## Visual system

- Deep elegant black, rose gold, soft/warm gold, warm white, blush pink and premium purple/gradients.
- Background examples: `#09090F`, `#0B1020`, `#10131F`; the earlier Solace direction also used dark purple.
- Modern readable sans-serif, elegant spacing, clear hierarchy and restrained premium aesthetics.
- Frosted glass/layer blur, soft glow, layered/floating shadows, depth, gradients and floating cards.
- Spring transitions, card lift, parallax/depth, soft particles/glow, smooth scrolling/blur/hover/micro-interactions, skeleton loading and a 60 fps performance goal. Respect device limits and accessibility.
- Complete design foundations: color/type/spacing/grid/shadow/radius/motion/timing/icons, reusable components and responsive states.

Figma pages: Cover, Design System, Tokens, Components, Mobile App, Web App, Admin, Compliance, Safety Dashboard and Prototype Flows. The requested target is 250+ mobile screens, 100+ web pages and 5,000+ reusable components with complete flows. These are scope targets; a complete Figma file has not been delivered by the current source code.

## Supplied 24-screen journey

| # | Screen and required hierarchy/actions |
| --- | --- |
| 1 | Splash: DexxaDate logo; animated heart/shield; “Real Relationships Start Here”; women lead/trust/real people; verification/protection/safe-dating badges; logo pulse |
| 2 | Intro: premium couple hero/parallax, welcome, women take the lead, meaningful relationships; Get Started and existing-account sign-in |
| 3 | Women lead: compass/woman illustration, first-move explanation, choice of whom/when/how, respect/safety/quality and Continue |
| 4 | Identity: shield, government ID, selfie/face match, liveness/deepfake steps and Verify Identity |
| 5 | Goals: selectable serious relationship, marriage, long-term, friendship, networking, faith/professional goals and compatibility matching |
| 6 | Profile completion: circular progress/checklist for photos/interests/lifestyle/identity; progressive onboarding toward 100% |
| 7 | Discover: swipe/profile deck; photo, name/age/city, verification, profession, faith, languages, trust/goal/compatibility; pass/like/super match/save/expand |
| 8 | Interest/likes: women who showed interest, grid with image/name/compatibility/trust; view profile; premium access rules |
| 9 | Match: celebration/hearts, woman-initiated interest, compatibility and Start Conversation |
| 10 | Women-first explanation: women open chats; men respond afterward; safer/less-spam/better-conversation rationale |
| 11 | Chat list: search, unread/favorites/archive; profile/trust, last message, presence and unread count |
| 12 | Conversation: messages/voice, translation, video call, safety/trust, suggested questions, report/block |
| 13 | Subscriptions: premium/gold/platinum concepts, likes/filters/priority/video/coach/visibility benefits; Paystack/Flutterwave/Stripe payment |
| 14 | Compatibility report: values, faith, lifestyle, communication, emotional intelligence, family/conflict; score and explanation |
| 15 | Safety center: identity/face/behavior checks, moderation/fraud/scam protection, emergency contact and trusted circle |
| 16 | Video profile: 30-second introduction; play/pause/save/like/comment and authenticity review; later compression limits apply |
| 17 | Voice intro: recording/waveform to convey personality and improve trust |
| 18 | Travel: upcoming city/dates, temporary discovery and safety verification |
| 19 | Events: speed dating, faith, professional singles, luxury networking, women-only and VIP events |
| 20 | Goal engine: marriage timeline, children, faith, lifestyle, travel, career/family; compatibility input |
| 21 | Profile strength: verification/photos/bio/interests/activity/trust/completeness toward 100 |
| 22 | Account menu: profile, verification, subscriptions, notifications, safety, support, settings and logout |
| 23 | Editor: photos/video/voice, interests/faith/languages/career/intent/lifestyle and privacy/visibility |
| 24 | Advanced filters: age/distance/faith/language/career/education/goal/trust/verified/women-first/online/premium/marriage/children |

Additional requested screens: trust-score breakdown; admin fraud intelligence; AI matchmaker explanations/challenges/starters/forecast; relationship timeline; family compatibility; women's safety command center; elite verified circle; administration/moderation/compliance/analytics, video calls, events and premium flows.

The original generated image itself is not available as a canonical editable Figma reference in this repository. The supplied textual UX specification and tracked application/design assets are the source of record for these requests. Screens and scores must reflect real eligibility/results rather than decorative claims.
