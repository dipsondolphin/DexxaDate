# Account session security

## Implemented

Registration and login create a server-side session record in the auth service. Tokens contain a random 256-bit session secret; the registry stores its SHA-256 hash, a separate display/reference ID, account owner, label, creation time, expiry and revocation state. Member sessions expire after one hour. The decisions portal has a separate ten-minute session. No raw tokens or passwords are returned in session lists or security activity.

The API gateway and domain services check session authority on authenticated requests. Sign-out checks the token signature, expiry and registered session ownership so a revoked session can acknowledge a retry. There is no positive validation cache. Revoked, expired, unknown and legacy unregistered sessions are rejected with 401; authority outages return 503. Service credentials retain their explicit internal scope and cannot use the public gateway. User gender, verification and referral attribution are loaded from current auth records rather than trusting stale token metadata.

Logout revokes the current session on the server. Repeating the request with the same signed, unexpired token returns the same confirmation and writes one revocation event. Members can list sessions, revoke a selected session, or confirm their password to sign out everywhere. Password changes require the current password, use a fresh salt and scrypt hash, and revoke all sessions atomically with the password update. Reauthentication checks protect against a concurrent password change. Session creation, revocation and password changes are recorded in a private account security log.

The interface clears the matching in-memory session when an API reports 401. Sign-out clears the browser immediately, retries once after an ambiguous failure when online, and reports whether the server confirmed revocation. The browser checks server-issued session and MFA deadlines when the window regains focus or becomes visible. Refreshing clears browser memory; it does not revoke another copy of the session token. Session labels are user-provided hints, not device attestation. Removing a staff role immediately denies that account's staff requests through roster checks; it does not delete the member's ordinary account session.

Password sign-in starts a two-second cooldown after five failed attempts. Further failures increase the cooldown up to 30 seconds, and 15 minutes of inactivity resets the failure count. SQLite stores a keyed hash of the normalized address and applies the same limit and error messages to known and unknown addresses. Existing IP limits still apply. Successful sign-in, password change, recovery and account erasure clear the matching counter.

## Routes

- GET `/api/auth/sessions`: own live sessions, latest 100; marks the current one.
- DELETE `/api/auth/sessions/:id`: revoke an owned session; another owner's ID returns 404.
- POST `/api/auth/logout`: revoke the current session.
- POST `/api/auth/logout-all`: `password`; revoke every account session, including the caller.
- POST `/api/auth/password`: `currentPassword`, `newPassword` (12–128 characters); revoke all sessions on success.
- GET `/api/auth/security-events`: own latest 50 events.
- Internal POST `/internal/session`: restricted to a signed session-check service identity; inaccessible through the public gateway.

Optional login/register `deviceLabel` accepts 1–80 characters and defaults to Web session. Wrong current passwords on sensitive actions return 403; an invalid session returns 401.

## Deployment and boundaries

Every domain service needs AUTH_URL pointing to the auth service; Compose and the local launcher provide the appropriate configuration. Preserve both the auth database and signing key for service restarts. The local launcher generates a new signing key on a full restart unless TOKEN_SECRET is supplied, so old tokens then fail signature validation. No runtime fixture identity bypass exists; tests seed identities and genuine session records only in temporary databases.

Revocation rejects subsequent authenticated requests. Work already admitted before a revocation may finish; this does not implement distributed cancellation or global atomicity across services. Internal service credentials still use a shared HMAC key and need separate trust boundaries/key rotation before production.

Live email-provider activation, passkeys/security keys, dedicated sensitive-action step-up, retained-event cleanup, encrypted storage and a security assessment remain outstanding. Existing request rate limits are basic pilot controls. This increment does not establish banking-grade security or production readiness.

## Verification

Integration tests cover individual/global logout, copied-token replay at each domain service, cross-account ownership, password rotation, old-password rejection, expiry, auth-service failure, restart persistence, legacy token rejection and private audit metadata. Integration tests also verify restart persistence of password cooldowns, matching responses for known and unknown addresses, and one audit record for repeated sign-out. Browser QA checks the failed-sign-in form, server-confirmed sign-out and the generic recovery message with a fictional account.

Reference: [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

Authenticator MFA is now implemented, including encrypted secrets, recovery codes, second-step login and staff session enforcement. See [MFA.md](MFA.md) for enrollment, configuration, key handling and limitations.

Email confirmation and forgotten-password recovery now have working local flows with encrypted mail previews. Live delivery is inactive. Reset requires an additional code when MFA is enabled and revokes every existing session. See EMAIL-RECOVERY.md.


## Restricted accounts

Report-backed suspension/ban decisions revoke all current sessions and increment the account credential version. Every service denies the restricted account on subsequent requests; profile/media and interaction-recipient checks also hide or block the target. Independent lifting or automatic deadline expiry requires a fresh sign-in and never revives revoked tokens. Separate ten-minute portal/privacy-only credentials retain appeal and personal-data access. The gateway still validates these live, permitting privacy-only sessions on an explicit privacy route list; they never become ordinary member sessions. See [moderation acceptance and limits](MODERATION-ENFORCEMENT.md).


## Identity authority

An account flag or old token claim no longer suffices for verified-member privileges. Auth validates a current live adult attestation; test outcomes and expired evidence cannot grant access. Approval and withdrawal revoke affected sessions, and new messages/progression require current verification on both participants. Live underage results create an appealable system restriction. See [identity proof, privacy and activation boundaries](IDENTITY-VERIFICATION.md).
