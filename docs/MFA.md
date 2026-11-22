# Authenticator MFA

## Member flow

Open My account → Account security. Enter the current password to generate a manual authenticator setup key. Add a time-based entry in an authenticator app using the displayed account, issuer Solace, six digits and a 30-second interval. Setup expires after 10 minutes and is bound to the session that started it. Confirm the current password and a valid authenticator code to enable MFA.

Enrollment replaces the current session with a new authenticator-confirmed session and revokes all earlier sessions. Eight 128-bit recovery codes are shown once. Keep them outside the app in a private password manager or another secure location. Plaintext setup keys and recovery codes remain only in the enrollment response and current component memory; they are not saved to browser storage. No remote QR service or analytics endpoint receives the secret. Enrollment currently uses a manual key rather than a QR code.

Subsequent sign-in first verifies the password, then returns a five-minute challenge rather than an account session. Complete it with an authenticator code or unused recovery code. Codes are single-use. The accepted TOTP counter is persisted, so a code already used for enrollment, login or management cannot be reused. Wait for the next code if needed.

Replacing recovery codes or disabling MFA requires the current password plus a new authenticator code or unused recovery code. Replacement invalidates the entire prior recovery-code set. Disabling MFA revokes all account sessions and outstanding challenges. Forgotten-password recovery is separate and requires the email link plus a valid MFA/recovery code when MFA is enabled; local preview is available and live email delivery is inactive. There is no staff override for bypassing a missing authenticator and exhausted recovery codes.

## Staff policy

Staff APIs require both a current server-assigned role and a live session authenticated with TOTP. Password-only and recovery-code sessions cannot access staff tools. Recovery-code login can reach account security so the member can safely re-enroll. Existing staff roles are retained but their tools remain locked until these requirements are met. The offline staff grant tool checks that the account has enabled MFA before allowing a grant.

## Cryptography and failure handling

TOTP uses RFC 6238 / RFC 4226 HMAC-SHA1 with a 160-bit random secret, six digits, 30-second steps and ±1 step clock tolerance. Reuse is prevented by a monotonically increasing stored counter. Recovery codes are cryptographically random and stored as SHA-256 hashes with one-use consumption state. Code consumption, challenge completion and session issuance run inside a transaction, including concurrent attempts.

Factor secrets are encrypted using AES-256-GCM with a random 96-bit nonce and account ID as authenticated associated data. Configure MFA_ENCRYPTION_KEY as exactly 64 hexadecimal characters, separate from TOKEN_SECRET. Auth is the only local launcher service receiving this key. The local launcher generates and preserves .local/mfa-key when an environment key is absent; keep the ignored key file private and back it up securely with the auth database. Unix file creation requests mode 0600; Windows protection depends on filesystem ACLs and is not audited by this application.

Compose accepts the key through .env; ops/install.sh generates it only when its entry is absent and restricts .env to mode 0600. Never replace a live key without a migration plan. Changing/loss of the key prevents existing TOTP secrets from being opened. Recovery codes remain independent secrets, but the service still requires a configured encryption key. This is not a managed KMS or an automated key-rotation system.

Each challenge expires in five minutes and permits five failures. A persistent account-wide limit blocks verification after 10 failed attempts in 15 minutes; creating more challenges does not reset it. Password changes, global logout and factor changes increment an auth version so outstanding password-verified challenges cannot create new sessions. Missing key configuration fails closed for factor setup and MFA-protected login. No codes, setup keys, challenge tokens or passwords are included in audit events.

## API

- GET /api/auth/mfa: configuration, enabled status, session factor method and unused recovery-code count.
- POST /api/auth/mfa/setup: password; returns a one-time manual setup secret.
- DELETE /api/auth/mfa/setup: cancel pending setup from its owning session.
- POST /api/auth/mfa/enable: password and code; returns recoveryCodes and a replacement session.
- POST /api/auth/mfa/recovery: password and code; replace recovery codes.
- POST /api/auth/mfa/disable: password and code; disable and sign out everywhere.
- POST /api/auth/login: when MFA is enabled, returns mfaRequired, challenge and expiresIn instead of a token.
- POST /api/auth/login/mfa: challenge and code; returns a normal account session after successful verification.

## Validation and remaining limits

Tests verify the published HOTP/TOTP reference vectors, encryption integrity and account binding, enrollment session rotation, staff enforcement, code replay, concurrent recovery consumption, expired setups, challenge invalidation, throttling and persistence after restart. Browser QA verifies the mobile challenge, rejection of invalid codes and setup availability. Enrollment and management are exercised through fictional API test accounts; the existing preview account is left unenrolled.

TOTP is not phishing-resistant. Passkeys/security keys, factor-loss identity review, dedicated sensitive-action step-up, live email delivery, hardware-backed key storage, key rotation, retained-record cleanup and an independent security assessment remain outstanding. This is a local pilot implementation.

References: [RFC 6238](https://www.rfc-editor.org/info/rfc6238/) and [OWASP MFA Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html).
