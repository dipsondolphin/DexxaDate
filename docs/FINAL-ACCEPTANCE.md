# DexxaDate combined acceptance session

Checks 1 (privacy export) and 10 (member report to reviewer decision) passed on LAN staging. Of the ten checks carried into cloud acceptance, two have passed and eight remain open. Record the revision, environment, date and outcome for every remaining check.

| Check | Cloud status | Acceptance evidence |
| --- | --- | --- |
| 2 · Account deletion | Passed in the cloud sandbox. A reviewer approved a fictional account with a fresh authenticator code. | The worker completed with seven store receipts, including PostgreSQL. Sign-in and profile access failed for the erased account. |
| 3 · Backup recovery | Partial. The guard rejected a pre-deletion SQLite restore. An isolated post-deletion recovery had all six SQLite receipts and preserved the PostgreSQL erasure record. | Replay the approved deletion against the older backup in isolation. Verify current receipts and confirm that the member and media are inaccessible before exposing a recovered service. |
| 4 · Public HTTPS | Passed on 18 December 2026. All four hostnames use proxied Cloudflare Tunnel routes. Both staging sites passed trusted TLS, HTTP redirects, and access checks. Production hosts serve maintenance. | Unsigned payment callbacks reached the app and were rejected. Both public web ports were inaccessible on the VM after the old edge was stopped. |
| 5 · Recovery email | Pending Resend setup and inbox delivery. | Use a delivered reset link, confirm the new password and MFA, and verify that the used link is rejected. |
| 6 · Identity provider | Pending provider setup. | Record a provider-hosted sandbox result and callback. Separately verify live member access with an approved participant. Sandbox results must keep live discovery locked. |
| 7 · Sandbox payments | Partial. Both callback handlers rejected invalid signatures and deduplicated signed fictional events. Flutterwave initialized a USD hosted sandbox checkout from Ubuntu and displayed it in a browser. The published test Visa switched the payment display to NGN, so the USD payment was left unsubmitted. Paystack returned HTTP 403 for sandbox reads and checkout initialization. | Complete a USD test checkout with Paystack and one with Flutterwave. Verify genuine provider deliveries, one payment per checkout and sandbox entitlement behavior. |
| 8 · Subscription lifecycle | Pending approved recurring routes for Paystack and Flutterwave. | Verify renewal, failed payment and cancellation against provider events, period dates, paid access and replay handling. |
| 9 · Two-phone journey | One Redmi 15C passed a [native smoke test](ANDROID-APP.md) against the local API. An isolated test with five women and five men passed discovery, women-first text, call signaling and blocking. The two-phone acceptance check remains open. | Verify discovery, woman-initiated interest, acceptance, first message, reply, notification and block. Record both device and app or browser versions. |
| 11 · Operational alert | Pending Resend setup and inbox confirmation. | Verify provider acceptance and delivery to the designated operator mailbox. Rollback and the 450-request capacity rehearsal passed separately. |
| 12 · Live paid access | Pending sandbox payment acceptance, live configuration and the payer's approval of the displayed USD amount. | Verify a single authorized Plus purchase, its provider reference, receipt and paid access. |

Cloud rehearsal on 17 December 2026 used app revision `37f7d51`. Both the sandbox and fresh production encrypted PostgreSQL backups restored with matching row counts and SHA-256 fingerprints across 59 tables. Fresh production has a separate private database with zero payment orders and zero imported legacy membership or referral records. Checkout is frozen.

The same session passed 181 automated core tests and the seven-store SQLite fixture restore. The combined runner reported missing deployment inputs. Live delivery and device results remain open in the table above.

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
