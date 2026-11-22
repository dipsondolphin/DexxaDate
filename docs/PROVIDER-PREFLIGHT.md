# Production provider preflight

Run this check from the Solace project directory. It covers Stripe, Paystack, Flutterwave, Stripe Identity, Resend account recovery, Resend optional notifications and the separate TURN relay. It makes no provider requests, starts no services and prints only statuses, check names and environment variable names.

```bash
# Check the current process environment.
node scripts/provider-preflight.mjs --json

# Check the settings that Compose will actually pass to each service.
# Include the mail profile here and at deployment when enabling account email.
export COMPOSE_PROFILES=mail
node scripts/provider-preflight.mjs --compose --env-file /secure/path/solace.env --json
```

Without `--compose`, `--env-file` loads a Node dotenv file and existing process values take precedence. With `--compose`, the command uses [Docker Compose's resolved model](https://docs.docker.com/reference/cli/docker/compose/config/) and [interpolation rules](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/). Use the same working directory, file, environment and profiles as the deployment. The Compose check flags known provider credentials passed to an unrelated service or build argument and checks that the account email worker shares auth's database volume and mail configuration. Resend account email and optional notifications require separate API keys and separate encryption keys when both are enabled.

All seven integrations are required by default. For a staged rollout, `--require account-email,notification-email` selects which integrations must pass. The report still lists all seven. Keep any unapproved integration explicitly disabled in the deployment configuration. The preflight does not change those switches.

For the [first release](FIRST-RELEASE.md), use `--core sandbox` to require sandbox billing and identity plus configured account email. Use `--core production` to require live configurations for those integrations. Both commands check the shared app origin and, with `--compose`, the core web build and account mail worker.

| Status | Meaning |
| --- | --- |
| `configured` | Settings meet the local production checks. Provider accounts, DNS, certificates, credentials and network paths still need verification. |
| `test_only` | An enabled test configuration passed local checks. It cannot satisfy a production requirement. |
| `off` | The settings disable the feature or select local preview. |
| `incomplete` | The report lists the missing or invalid settings. |

Exit `0` means the required configuration passed. Exit `1` means a required integration or Compose wiring check needs attention. Exit `2` means the arguments or configuration could not be read. If Compose cannot resolve the model, check Docker Compose availability, profile selection and mandatory variables such as `TOKEN_SECRET` on the deployment host. Avoid putting raw resolved Compose output in logs because it can contain credentials.

## Activation evidence to collect on staging

| Integration | End-to-end check |
| --- | --- |
| Stripe billing | Confirm the approved USD price and countries. On the staging HTTPS edge, deliver signed sandbox events to `/api/membership/billing/webhooks/stripe`. Verify that the sandbox payment is recorded once and the member stays on Free. Exercise an opt-in renewal, failed payment and cancellation if recurring Stripe billing will be enabled. [Stripe webhooks](https://docs.stripe.com/webhooks) |
| Paystack billing | Confirm USD merchant eligibility and test the signed sandbox callback at `/api/membership/billing/webhooks/paystack`. Verify the transaction amount, currency, reference, idempotency and Free status. Confirm the endpoint receives the timestamped `Paystack-Signature` expected by Solace. [Paystack webhooks](https://paystack.com/docs/payments/webhooks/) |
| Flutterwave billing | Confirm USD merchant eligibility and verify the v3 `verif-hash` callback at `/api/membership/billing/webhooks/flutterwave`. Reconcile the verified sandbox transaction to the original quote and replay the callback. The payment record should appear once and the member should stay on Free. [Flutterwave v3 webhooks](https://developer.flutterwave.com/docs/webhooks) |
| Stripe Identity | Test success, failure and replay at `/api/auth/identity/webhook`. Confirm the test result cannot grant a live badge, verification details stay private and provider redaction works. [Stripe Verification Sessions](https://docs.stripe.com/identity/verification-sessions) |
| Resend account email | Verify the sending domain and sending-only key. With the mail worker running, deliver confirmation and password-reset links to controlled staging inboxes. Confirm single use, expiry and that a reset preserves MFA. [Resend verified domains](https://resend.com/docs/dashboard/domains/introduction) |
| Resend notification email | Verify the separate sending key and approved sender. Check delivery, quiet hours, opt-out and failure retries with controlled staging accounts. [Resend key permissions](https://resend.com/changelog/new-api-key-permissions) |
| TURN relay | Validate relay-only calls across separate networks and physical phones. Exercise UDP, TCP/TLS fallback, credential expiry, call teardown and bandwidth monitoring. Confirm the separate relay carries media and the app server only handles signaling. Set the TURN confirmation flags after collecting that evidence. [TURN specification](https://www.rfc-editor.org/rfc/rfc8656) |

Record the environment, date, result and any redacted provider event identifiers. Keep real personal records, card details and credentials out of the evidence. Validate signed callbacks through the same public reverse proxy and TLS configuration planned for release. See [release checks](WEB-RELEASE-CHECKS.md), [hosted billing](PAYMENTS-AND-BILLING.md), [identity verification](IDENTITY-VERIFICATION.md) and [consent-based calls](CONSENT-BASED-CALLS.md) for the individual workflows.
