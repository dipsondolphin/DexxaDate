# Native Android delivery requirements

Android follows the major backend and web work. The 20-build batch finishes with a local Android candidate. See [development priorities](DEVELOPMENT-PRIORITIES.md) and the [build queue](NEXT-20-BUILDS.md).

Android is a primary deliverable. The user explicitly wants a lightning-fast native Android experience with polished effects, transitions, shadows, advanced features and strong security. The current mobile-first web app and phone screenshots do not constitute a completed Android app.

## Product and visual acceptance

- Preserve the premium black/plum, rose-gold and warm-white visual system across native screens.
- Implement smooth navigation, spring/card interactions, deliberate depth/shadows, button feedback, skeletons, image transitions and profile/match micro-interactions.
- Keep text readable, tap targets comfortable, keyboards/composers usable and layouts correct for phone sizes, display scaling and RTL languages.
- Support reduced motion and accessibility. Use effects within a measured frame budget rather than adding unbounded blur or expensive layered overdraw.
- Build full native onboarding, account security, profiles, discovery, consent, messaging, events, memberships, hospitality and safety journeys against the shared authenticated APIs.

## Performance targets to validate

These are proposed engineering targets, not achieved measurements or guarantees:

- Sustain 60 fps for ordinary navigation and scrolling on the defined baseline phone; support higher-refresh displays where practical. At 60 Hz, a frame budget is approximately 16.7 ms.
- Target visible feedback within 100 ms for local interactions and a cold start near two seconds on a defined mid-range release-build device, excluding first-install setup. Establish baseline devices before signing off these targets.
- Virtualize long lists; resize/compress images; cache appropriate assets; lazy-load expensive features; avoid blocking the UI thread with network, parsing or media work.
- Profile startup, memory, dropped frames, overdraw, battery and slow-network behavior using release builds on physical low/mid/high-range Android phones.
- Use background-safe notifications and an appropriate active-conversation real-time channel. The current web pilot's 10-second polling is not the final native delivery architecture.

## Security acceptance

- Store session credentials with platform secure storage/Keystore protections; enforce server-side expiry, revocation and MFA.
- Integrate biometric local unlock, while keeping server authentication and authorization independent of a local unlock screen.
- Use TLS, protect secrets and sensitive cached data, design key rotation and validate certificate-handling choices before release.
- Add platform device-attestation/risk checks with reviewed failure handling. Implement camera/GPS/notification permissions at the relevant user action.
- Protect sensitive verification/authentication screens and app-switcher previews; keep tokens, identity documents and private conversations out of diagnostic logs.
- Implement verified app links for recovery/verification, safe logout, account/device controls and tested recovery flows.
- Complete mobile security assessment, abuse testing, privacy review and remediation before production claims.

## Delivery and status

The native project is implemented in `mobile/` using React Native, Expo and TypeScript. Version 0.2.0 uses native views, stack/bottom-tab navigation, Reanimated interactions, haptics, gradients, image caching, a 47-field account profile editor, sign-in/MFA, account sessions, private text inbox, verified-member discovery, connection profiles/consent, milestone journeys, visibility controls, invitation rewards, notifications, plan allowances/USD quotes, support requests and demo Places availability. See [native setup](../mobile/README.md) and [connection journeys](CONNECTION-JOURNEYS.md). Full product parity remains outstanding.

The 0.2.0 native TypeScript check, Android JavaScript bundling, three endpoint/session policy tests and Expo dependency compatibility check passed. All 39 platform tests and the web production build also pass. The standalone ARM64/x86_64 APK compiles with release lint enabled and installs on the Android API 37 emulator. Physical-device benchmarks, enrolled-biometric validation, production signing, AAB/store release and security assessment are not complete.

Validated on 5 November 2026 with fictional local accounts:

- Native sign-in, MFA challenge/recovery-code login and logout work against the real pilot APIs.
- A native profile edit persists on the server, updates canonical completion and remains private when its sharing switch is off.
- The private inbox loads conversation history and successfully sends a fictional message. Conversation safety controls are present; no real report, block or emergency action was dispatched during UI QA.
- Server-side session revocation clears native private access. Switching accounts does not retain the previous account's profile data.
- An unenrolled emulator correctly refuses biometric session saving. This does not validate real biometric hardware or enrolled-device key invalidation.
- Authentication and conversation screens set Android's `SECURE` window flag. Final button/tab accessibility labels were checked after reinstalling the polished APK.
- Fictional Places and demonstration availability load from the hospitality API. No real booking or charge occurs.
- Shared connection profiles exclude private allergy/race answers. The incoming-interest recipient can inspect the shared profile before accepting.
- Cross-platform women-first messaging, native replies, recipient agreement to a milestone, paused sending with readable history, and resumed replies work. Compact discovery filters keep the primary city search accessible on a phone.
- Country search, a noncharging USD quote with a dated euro display estimate, and a private fictional support ticket/history work through the native interface.
- The native reward wallet shows 100 noncash credits after a fictional invitee reaches exactly 80% core completion. Private notification read acknowledgement updates the unread count.

The previous universal local preview APK, version 0.3.0 code 3, supports ARM64 and x86_64. It adds Inbox, Unread, Favorites and Archive using the shared account API and distinguishes demo venues from approved partner listings. The build passed native TypeScript, three endpoint and session policy tests, and release lint. An API 37 x86_64 emulator cold launch took 1.01 seconds.

On 18 December 2026, an ARM64 build installed and launched on a physical Redmi 15C running Android 15 (API 35) through USB. Android reported cold launches of 2.62 s for the first install and 2.30 s after the sharing-default update. The native preview opened a sample profile and loaded demo venue availability. Signed-out Messages prompted for sign-in. A fictional adult registered and signed in, and the app kept unverified discovery locked. The new-profile City sharing switch was on by default and could be turned off independently. A save from the phone persisted the private City setting and 15% completion in the local API. Profile save feedback was moved next to its button so it can be seen without returning to the top of the form. This is one-device smoke coverage. Frame-rate, biometric, live-provider and two-phone checks require separate runs.

The preview uses a local debug key and a distinct package, `com.dexxabyte.solace.preview`. It connects to the existing local API over `adb reverse tcp:4173 tcp:4173`. Earlier emulator [build metadata](../mobile/artifacts/build-info.json) records the universal APK checksum. Production signing, Play Store submission, biometric testing on enrolled devices and full native feature parity remain outstanding.

The native pilot connects to the existing account/profile/messaging/session/safety APIs. SecureStore-backed biometric session saving is explicit and optional; sessions stay in memory otherwise. Server-side MFA, expiry and revocation remain authoritative. Private screens restrict capture, and the app displays a privacy cover while inactive. These implementations still require physical-device and independent security validation. Provider-dependent features remain inactive until genuinely connected.

All 27 enterprise areas remain tracked in the [complete platform checklist](PLATFORM-CHECKLIST.md). The [current completion assessment](COMPLETION-AUDIT.md) includes the native increment and the full enterprise scope; it does not establish production readiness.

AI remains inactive for launch unless explicitly enabled in a later phase. No claim of banking-grade security, universal fraud prevention or measured Android performance is made by the current pilot.
