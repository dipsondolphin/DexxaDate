# Solace native Android pilot

The local Android candidate follows the backend and web milestones in the [20-build queue](../docs/NEXT-20-BUILDS.md).

React Native + Expo + TypeScript, rendered with native views. This is a first native workstream within the full [platform checklist](../docs/PLATFORM-CHECKLIST.md), not the complete platform or a production release. AI remains inactive.

## Implemented

- Dark plum, rose and warm-white native UI, gradient cards, shadows, cached image transitions, spring buttons, haptic feedback and reduced-motion handling for custom effects.
- Native bottom tabs and stack navigation; fictional profile preview and profile detail screens.
- Real API sign-in, adult registration with invitation attribution, authenticator/recovery-code login and local forgotten-password requests.
- Native editor for the shared 47-field schema, all profile sections, individual sharing choices and canonical 20-core-field completion. New profiles share filled details with verified members by default and members can turn sharing off field by field. Existing profiles retain saved choices. Saving uses the existing referral reconciliation; qualifying awards remain noncash pilot credits.
- Real private inbox/conversations with unread counts, paged history, idempotent send retries and backend-enforced women-first consent. Report, block and close actions have explicit confirmations.
- Signed-in paged member discovery with exact shared-answer explanations, city/paid filters, passed suggestions, visibility settings and shared member details. New accounts remain gated until actual identity verification is connected.
- Incoming/outgoing connections, accept/decline, voluntary next-step proposals, recipient agreement, persistent journey history and women-controlled conversation pause/resume.
- Invitation wallet and qualification progress, private in-app notifications/read acknowledgements, membership allowances/plan comparison/USD-only quotes with local estimates, and member support requests/status/replies.
- Fictional Places directory and API-backed demonstration availability.
- Account sessions, remote session revocation, MFA status, current-device logout and optional strong biometric local unlock.
- Sessions stay in memory unless the user explicitly saves one with biometric-protected SecureStore. Server expiry/revocation and MFA remain authoritative; no refresh extension. Background privacy cover and private-screen capture prevention are implemented.
- HTTPS-only API policy. Explicit local previews allow HTTP only for localhost, 127.0.0.1 and Android emulator 10.0.2.2; native network configuration restricts this exception. Backups and unused media permissions are disabled.

## Run locally

Node 24, an Android SDK and compatible JDK are required. The first Gradle run downloads official build tools and the NDK, so it can take several minutes. Install this directory's dependencies with `npm.cmd ci` on Windows.

The Windows preview script copies native source and the shared profile schema to the short physical folder `C:\SDD` before compiling. Choose another short folder with `-BuildRoot`. It checks an ownership marker before reusing a folder and copies no account data, environment files or credentials. This follows the [documented short-path workaround](https://docs.swmansion.com/react-native-reanimated/docs/guides/building-on-windows/); drive aliases can produce inconsistent roots with Expo autolinking. Machine registry changes are unnecessary. Stop other builds before regenerating the generated Android project. The isolated folder retains dependencies/build caches for later work.

From the parent `solace` directory run `npm.cmd run build` and `npm.cmd run start:local` for the existing API stack. All services bind to computer loopback.

For development, in this directory:

```powershell
$env:EXPO_PUBLIC_API_URL = 'http://10.0.2.2:4173'
$env:EXPO_PUBLIC_LOCAL_PREVIEW = '1'
npm.cmd start
```

For a standalone local preview, from this directory:

```powershell
.\scripts\build-preview.ps1
```

The script defaults to `http://127.0.0.1:4173`. Connect the emulator or a USB test phone, run `adb reverse tcp:4173 tcp:4173`, then `adb install -r artifacts/solace-preview.apk`. Alternatively, use `-ApiUrl 'http://10.0.2.2:4173'` for an emulator-only API address. No LAN-facing API listener is enabled. The APK uses the generated public debug signing key, the distinct `com.dexxabyte.solace.preview` package and the name **Solace Preview**. It is not suitable for store distribution.

`android/` is generated and ignored. Put native changes in `plugins/withSolaceAndroid.js`, then regenerate. Do not run prebuild concurrently with Gradle. Production configuration requires your actual HTTPS API origin and `EXPO_PUBLIC_LOCAL_PREVIEW` unset; production signing, CI and distribution remain outstanding. Expo public variables are build configuration, never secrets.

## Browser membership checkout

Set `EXPO_PUBLIC_BILLING_WEB_ORIGIN` to the bare HTTPS origin of the billing portal in builds that can offer web billing. For a direct Android production build this is `https://billing.dexxabyte.com` after activation. The native membership screen opens the portal in the system browser. Members can sign in with the same account there. The link carries no native session token or payment details, and the app reads confirmed membership from the server on return.

Keep this variable empty in store builds that must use store billing. Enable links in store builds only where the applicable program and storefront permit them. [Google Play payments policy](https://support.google.com/googleplay/android-developer/answer/10281818) · [Apple App Store Review Guidelines](https://developer.apple.com/app-store/review/guidelines/#payments)

## Verification and remaining work

Run `npm.cmd run typecheck`, `npm.cmd test`, and `npx.cmd expo install --check` with the API environment configured. The native source compiles and the endpoint/session policy tests pass. Android bundle export, ARM64/x86_64 APK compilation and release lint pass. The APK installs and the account, MFA, profile, messaging, revocation and demo Places flows have been checked on the API 37 emulator. Detailed outcomes and remaining physical-device checks are recorded in [Android delivery status](../docs/ANDROID-APP.md).

The fixed build-tool overrides for minimatch and glob address [pattern amplification](https://github.com/advisories/GHSA-g3hv-75wg-m249) and [cancelled filesystem traversal](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4). They are validated through Expo generation/bundling, dependency checks and native compilation; remove them when compatible Expo dependencies include the fixes. A zero-advisory npm audit is not a security assessment.

Still required: full native feature parity, provider-backed identity verification, media upload/moderation, live transport and push, calls, membership/payment fulfilment, reward redemption/abuse handling, full localization/RTL QA, native reservations/partners, events, safety operations, native MFA enrollment/account recovery links, camera/GPS flows, app links, device attestation, offline/reconnect hardening, physical-device performance/accessibility/biometric testing and mobile security assessment. Unavailable provider features have no simulated success state.

Public sample screens can be captured for visual review. Private account, authentication, profile, security and conversation screens prevent capture, including for QA; do not disable that control to obtain screenshots. An emulator does not establish physical-phone speed, biometric strength or production readiness.
