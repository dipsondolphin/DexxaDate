# Privacy controls and deletion requests

The web account workspace now has **Privacy & data**. Android integration is deferred until major backend and web coding is complete, as requested. AI remains inactive.

## Implemented

- Optional product-email and product-analytics preferences default off. Changes are recorded with the displayed notice version and date. An optimistic version prevents stale updates. These optional delivery/analytics systems are inactive; recording permission does not activate a provider.
- A password-confirmed personal-data export gathers account-owned records from auth, profiles, relationships, referrals, membership and hospitality. It includes authored contributions, own support requests, preferences/history, quotes and private profile details. Other members' private submissions, staff notes, password hashes, session-token hashes, MFA secrets/recovery codes and email-action payloads are excluded.
- MFA-enabled accounts must provide a fresh authenticator or unused recovery code for each export or deletion request. Codes remain single-use and failed attempts preserve their throttling counters.
- Exports fail without producing a partial file when a service is unavailable, returns the wrong scope or exceeds the pilot limits. A limit of five requests per account per hour applies. Each dataset is limited to 1,000 records, each service to 2 MiB and the combined export to 8 MiB. Larger bounded background exports are implemented separately; see [background exports](PERSONAL-DATA-EXPORTS.md). This scope is not a full legal subject-access determination.
- A confirmed deletion request revokes every session, invalidates pending MFA/email action tokens, clears queued authentication-email payloads, disables login and removes the account from new verified discovery/interest eligibility. Data is retained pending operator review. The response explicitly returns `erasureComplete: false`.
- Before erasure starts, the member can cancel from the sign-in screen using their current password and MFA if enabled. Cancellation preserves profile data, cancels queued work and requires a new sign-in. Old sessions remain revoked. Retention holds survive cancellation and a later request.
- The complete account-owned erasure workflow now includes Global Admin review, retention holds, explicit password/fresh-TOTP approval, durable background processing, service receipts, retries and database resurrection fences. See [ACCOUNT-ERASURE.md](ACCOUNT-ERASURE.md) for its 13 completed implementation checks and exact data-retention scope.

Discovery changes are enforced through live auth authority, including after service restart. A pending request keeps data stored until reviewed. After explicit approval, the worker removes account-owned records from the six active account stores and anonymizes shared references. Other members' authored records and minimal technical denial/receipt records remain as documented in ACCOUNT-ERASURE.md. Open safety cases, active customer reservations and retention holds block removal. A request is not a promise of completed deletion or a response time.

## Routes

| Method | Route | Input / response |
| --- | --- | --- |
| GET | `/api/auth/privacy` | Own version, purposes, recent preference history and deletion-request history |
| PUT | `/api/auth/privacy/consents` | `version`, current `noticeVersion`, and both boolean `choices`: `optional_email_updates`, `optional_product_analytics` |
| POST | `/api/auth/privacy/export` | Current `password`, fresh `code` when MFA is enabled; scoped JSON download |
| POST | `/api/auth/privacy/deletion` | Current `password`, fresh MFA `code` if enabled, `confirmation: "REQUEST ACCOUNT DELETION"` |
| POST | `/api/auth/privacy/deletion/cancel` | Registered `email`, current `password`, fresh MFA `code` if enabled; requires no active session |

Internal service exports require the `privacy-export` scope, the `privacy-service` identity and an account-bound claim. They are never routed through the public gateway. Individual services retain ownership of their databases. Auth checks the member's session again before returning the collected export, so a concurrent revocation does not produce a successful response.

The generated JSON file contains private information deliberately provided by its owner. It is not stored on the server as an export artifact and is not cached by the service worker. Browser downloads remain on the member's device. The browser-local language/demo preferences are outside the server export's scope.

## Remaining before production

Implement durable managed oversized export jobs and large-account snapshots, policy acceptance and notice rollout, preference checks in future optional providers, data-residency controls, backup/restore erasure integration, lawful retention/hold decisions, third-party evidence review, operational staffing and privacy/legal assessment. Future media/payment/identity provider stores must join the erasure workflow when introduced. These controls do not establish GDPR/NIST/ISO compliance.

## Verification

All 43 backend tests pass, including owner isolation, internal scope boundaries, export privacy/outages/quotas, version conflicts, fresh MFA/replay checks, access revocation, reviewed erasure, holds, cancellation, durable restart/retries, idempotency, preservation of other members' records and write fences. Web production build passes. Phone-layout browser QA verified preference saving and a downloaded six-service export; later desktop/phone QA verified the staff queue, approval safeguards and a completed 6/6 receipt. All fixtures were isolated and fictional. No real member account was deactivated or erased during testing.

The web interface uses the new [encrypted background export workflow](PERSONAL-DATA-EXPORTS.md), with six-store progress, cancellation, confirmed retries and password/MFA-confirmed private downloads. The bounded synchronous endpoint remains for existing clients.
