# Email confirmation and forgotten-password recovery

## Current delivery status

Both account flows work in the local pilot. No external email provider has been connected or used. The local launcher enables an encrypted local preview outbox and preserves its key in the ignored .local/mail-key file. UI confirmations explicitly say that no email was sent. Local confirmation is recorded as local provenance and does not prove real mailbox ownership.

A Resend HTTP adapter and optional sender worker are implemented, but real delivery requires operator configuration, a verified sending domain and an explicitly started worker. Provider acceptance is not an inbox-delivery receipt. No automatic sender starts with the local preview or default Compose stack. Delivery/webhook monitoring, bounce handling and security alert emails remain outstanding.

## Account flows

Account security shows the registered email and a separate email-confirmation status. Request a link, then explicitly confirm it on the linked page. Merely opening the link does not change the account, which also prevents an email scanner's page load from consuming it. Confirming email never grants government identity verification or a discovery badge.

Forgot your password is available from Sign in. Known, unknown and throttled valid email addresses receive the same generic response. Requests use a best-effort minimum response time; this is not a formal timing side-channel guarantee. Recovery requires the emailed token and a new password. If MFA is enabled, an unused authenticator code or recovery code is also required. An email link cannot disable or bypass MFA. Successful reset revokes all sessions, invalidates outstanding auth challenges/action links, and asks the member to sign in normally; it never automatically creates a session.

Links have 256 bits of random entropy, expire after 15 minutes, are stored hashed in the action registry and work once. Verification and reset purposes cannot be interchanged. A newer allowed request supersedes earlier links of that purpose. Password changes, global logout and factor changes invalidate outstanding links through the account auth version. There is a 60-second request cooldown and maximum three allowed requests per email/purpose per hour; unknown addresses use the same request limiter and generic recovery response. Reset MFA attempts also have per-link and account-wide limits.

Action tokens use URL fragments, are captured in component memory and removed from the address bar. They are not saved to browser storage, sent as server URL parameters or consumed by a GET. The web proxy now sends Referrer-Policy: no-referrer. The app handles both initial-page links and same-tab fragment navigation. Registered addresses and action tokens are never exposed by public recovery responses.

The reset form keeps a random request ID in memory. If the response is lost, submitting the same password again can confirm the completed reset until the original link expires. The server requires the same link and request ID, the new password and the expected account version. A receipt creates zero sessions and consumes zero additional MFA codes. Older API clients can omit the ID and keep single-use behavior.

## Local preview

Start the pilot normally, request a link through the interface, then use the operator-only command:

```sh
node scripts/preview-auth-mail.mjs
node scripts/preview-auth-mail.mjs MESSAGE_ID
```

The first command lists local message metadata; the second decrypts one unexpired local message and prints its private action link. Do not post this output or put it in shared logs. There is deliberately no public preview-email API. The operator controls the local database/key and can read local preview links; this mode is only for testing, not real mailbox verification. Expired, consumed and superseded links cannot be previewed.

## Live delivery configuration

Set these on auth and the mail worker using a private environment/secret manager:

- AUTH_EMAIL_MODE=resend
- AUTH_EMAIL_KEY: a separate random 32-byte key encoded as 64 hexadecimal characters
- AUTH_PUBLIC_URL: the application's HTTPS origin, with no path, credentials, query or fragment
- AUTH_EMAIL_FROM: an approved address on the provider's verified sending domain
- RESEND_API_KEY: a restricted send-capable credential

Do not paste credentials into source code or command history. Configure a genuine domain/origin; links never use the request Host header. Disabled or incomplete configuration fails closed for requests without revealing whether an account exists. Only explicit local mode permits an HTTP loopback origin. The installer generates AUTH_EMAIL_KEY only if its .env entry is absent and keeps the file private; it does not configure a provider or send mail.

After preparing the configuration and starting the auth database, the operator can run one sender pass or start the optional Compose profile:

```sh
node scripts/send-auth-mail.mjs --once
docker compose --profile mail up -d auth-mail-worker
```

The continuous command is node scripts/send-auth-mail.mjs --watch. AUTH_DB_PATH selects the auth database for a standalone worker. No worker was activated during implementation. The optional Compose worker has its own outbound network and reads the auth volume; it does not receive the MFA encryption key or signing key.

## Outbox behavior and remaining limits

Recipients and action-link content are encrypted with AES-256-GCM, a random nonce and message ID as associated data. The email encryption key is separate from both the token signing and MFA keys. Local Unix file creation requests mode 0600; Windows access depends on filesystem ACLs and is not audited here. Back up keys privately and plan key rotation; there is no managed KMS.

The worker claims messages with a transaction and expiring lease. Each message has a stable provider idempotency key. Transient failures retry with backoff, up to five attempts. Expired, consumed or superseded links are cancelled before a queued send. Payloads are cleared after provider acceptance or terminal failure, and obsolete payloads are cleared during account email activity/worker sweeps. In-flight email can still arrive after a link becomes obsolete, but the link cannot be used. Metadata retention cleanup and failed-delivery operations remain future work. Provider error bodies, links and recipient addresses are excluded from worker logs.

## Validation

Regression coverage includes generic responses, private encrypted payloads, purpose separation, single use, concurrent reset races, expiry, supersession, session invalidation, MFA preservation, incomplete configuration, worker leases, retries and expired-message cancellation. Provider sends were mocked. Mobile browser QA verifies request confirmations and initial/same-tab link routing without changing the existing preview account's password or email status.

References: [OWASP Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html), [Resend API](https://resend.com/docs/api-reference/emails/send-email), [Resend idempotency](https://resend.com/changelog/idempotency-keys).
