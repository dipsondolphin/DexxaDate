# DexxaDate combined acceptance session

Checks 1 (privacy export) and 10 (member report to reviewer decision) passed on LAN staging. The ten rows below remain open. Use the same candidate revision throughout the session and record its revision, environment, date and outcome for each row.

| Check | Acceptance exercise | Evidence to retain |
| --- | --- | --- |
| 2 · Account deletion | A Global Admin reviews the existing fictional deletion, confirms the account and approves it with a fresh authenticator code. Wait for the worker to finish. | Completed job, six store receipts and denied access for the erased account |
| 3 · Backup recovery | Restore the pre-deletion backup in isolation. Reconcile the completed deletion before exposing the restored services. Compare receipts against a separate current snapshot and check the erased member and media are inaccessible. | Named QA job found, zero missing receipts across six stores and an application access check |
| 4 · Public HTTPS | Open the public sandbox from outside the LAN. Exercise HTTP redirection, certificate validation, member page, API and callback routes. | Public origin, certificate result and sandbox release check output |
| 5 · Recovery email | Request a reset for a controlled mailbox. Use its delivered link, verify the new password and MFA, and retry the used link. | Inbox delivery, successful reset and rejected second use |
| 6 · Identity provider | Use the provider-hosted sandbox with fictional documents. Complete its callback and check the recorded status. Sandbox results keep live discovery locked. Validate real verified access separately using an approved participant and the provider's live flow. | Provider and application references, resulting status and environment |
| 7 · Sandbox payments | Complete one USD test checkout per enabled provider: Stripe, Paystack and Flutterwave. Replay each signed callback. | Three reconciled references, one payment per checkout and Free entitlement |
| 8 · Subscription lifecycle | Exercise the recurring Stripe flow with provider test events for renewal, failed payment and cancellation. Verify period, access and replay handling after each change. | Provider event references and matching membership history |
| 9 · Two-phone journey | On two physical phones with eligible accounts, complete discovery, woman-initiated interest, acceptance, first message, reply, notification and block. | Phone/browser versions and results from both participants |
| 11 · Operational alert | Use the existing staging email rehearsal and confirm receipt at the designated operator mailbox. Rollback and the 450-request capacity rehearsal already passed. | Provider acceptance and inbox confirmation |
| 12 · Live paid access | After sandbox payment acceptance, confirm the displayed USD amount and obtain the payer's authorization for one live Plus purchase. Verify receipt and paid access. | Provider reference, amount, receipt and entitlement |

## Run the automated portion once

From the candidate checkout with its dependencies installed, run:

```sh
node scripts/test-release-batch.mjs
```

Set the following inputs before the session. Missing inputs are listed at the end and produce exit code 2. Failed checks produce exit code 1. Exit code 0 means the configured automated portion passed. Human and provider receipts still require review against the table.

- `FFMPEG_PATH` and `FFPROBE_PATH` when the media tools are outside the system path.
- `DEXXADATE_LAN_ORIGIN` for the LAN preview and `NODE_EXTRA_CA_CERTS` for its trusted CA. Run the public certificate check independently from an external device using its standard public trust store.
- `DEXXADATE_SANDBOX_ORIGIN` for the public sandbox and `DEXXADATE_SANDBOX_ENV` for its private provider settings file.
- For the PostgreSQL billing cutover, set `DEXXADATE_SANDBOX_BILLING_PORTAL` to the separate HTTPS portal origin. Supply `DEXXADATE_PRODUCTION_ORIGIN` and `DEXXADATE_PRODUCTION_BILLING_PORTAL` after production is ready for its public checks. The legacy sandbox configuration check applies to legacy billing. Record signed provider delivery evidence for PostgreSQL billing in the operator session.
- `DEXXADATE_RESTORED_DIR`, `DEXXADATE_CURRENT_AUTH` and `DEXXADATE_ERASURE_JOB` for the isolated restore, separate authoritative post-deletion snapshot and completed QA job ID.

Keep secrets, authenticator codes, reset links, identity documents and payment card details out of the evidence log.
