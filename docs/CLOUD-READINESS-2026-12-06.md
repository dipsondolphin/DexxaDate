# Cloud readiness · 6 December 2026

The available automated checks passed. A cloud staging deployment can be prepared from this candidate. **Public live launch remains blocked** by provider configuration, external acceptance and the operational/privacy items below. This report does not mark the full platform production-ready.

## Results obtained in this batch

| Check | Result |
| --- | --- |
| Core regression suite | **169 passed**, zero failures/skips |
| PostgreSQL backend | **120 passed / 17 suites**, migrations and seed each repeated, SQL checks passed |
| Backup authenticated encryption and SQL fingerprints | **5 passed** |
| Private configuration/key-preservation checks | **5 passed** |
| Web chunked/UTF-8 request-size checks | **2 passed** |
| Core production build/type check | Passed |
| Standalone portal smoke | Passed: assets, cookies, CSRF, restricted scope, internal routes and logout |
| Production dependency audits | **0 reported vulnerabilities** in core, backend and portal |
| Isolated legacy fixture restore | **7 stores verified** |
| Existing LAN member application | **7 checks passed** |
| New deployed LAN preview | **11 checks passed**, including the 48-request/8-client health burst |
| Authenticated checks across both LAN applications | **26 passed**, using the existing fictional QA account |
| Bounded authenticated read burst | **32/32 passed**, four concurrent clients; median 38.71 ms, p95 64.32 ms |

The authenticated batch covered profile/gallery, connections/inbox, membership/referrals, notification preferences, sessions/MFA/email status, staff rejection, portal sign-in through the existing account authority, private cookie flags, profile/contact/verification/billing bridges, internal-route rejection, logout and actual upstream revocation. Only its own test sessions were signed out. No account verification was forged, payment made or member profile changed.

The authenticated burst is a light LAN smoke baseline, not a production user-capacity guarantee. UI/physical-device acceptance and complete verified-member interaction remain separate. The earlier same-day Ubuntu deployment also passed an encrypted backup/isolated restore matching all **52 tables**; that destructive-isolation drill was not repeated unnecessarily in this batch.

The core release runner returned **2**, meaning missing acceptance inputs. It reported **no failed checks**. The unavailable inputs were restored QA erasure evidence, public staging and sandbox provider configuration. The separately executed provider preflight confirmed that configuration is incomplete.

## Exact provider configuration gaps

These are field names only; no private values are stored here.

- Shared payment setup: `BILLING_PUBLIC_URL`, `BILLING_COUNTRIES`.
- Stripe payments: `STRIPE_BILLING_WEBHOOK_SECRET`.
- Paystack: `PAYSTACK_BILLING_SECRET_KEY`, `PAYSTACK_BILLING_WEBHOOK_SECRET`.
- Flutterwave: `FLUTTERWAVE_BILLING_WEBHOOK_HASH`.
- Existing core identity route: `IDENTITY_PUBLIC_URL`, `IDENTITY_COUNTRIES`, `STRIPE_IDENTITY_SECRET_KEY`, `STRIPE_IDENTITY_WEBHOOK_SECRET`.
- Recovery/account email: `AUTH_PUBLIC_URL`, `AUTH_EMAIL_FROM`, `RESEND_API_KEY`.
- Optional notification email and calls remain off. Calls require separate TURN and device acceptance before activation.

This describes the current legacy core configuration. The new preview's Dojah/Smile/Sumsub/AWS and optional payment adapters remain disabled. Enable only the selected, approved verification route; available adapter source is not evidence of merchant/provider approval. Test keys do not authorize live transactions. Public callback URLs must be registered with each enabled provider.

## Still required before public live launch

1. Cloud server IP/SSH identity and public domain/DNS; trusted public HTTPS, private services, persistent storage and protected secrets.
2. Complete configured provider sandbox checkouts/identity results and signed callbacks, renewal/failure/cancellation/refund/dispute/replay acceptance, delivered recovery email and operator alert.
3. Authorized completion of the staged fictional account deletion, and deletion-aware recovery from an older backup. Fixture deletion tests and the 52-table restore do not complete that operator exercise.
4. Finish explicit legacy/new-service membership, credit, badge and role cutover before enabling the new platform for members. Otherwise keep it an isolated preview. Add new PostgreSQL/vendor data to export/erasure before public member processing.
5. Two physical phones completing the verified women-led journey; device/camera/network QA and an agreed authenticated load/capacity target.
6. Least-privilege production database roles, off-host scheduled backups and key recovery, monitoring/alert receipt, version-to-version rollback, staffed moderation/financial contacts and approved legal/privacy/refund/pricing policies.
7. After sandbox acceptance, an explicitly authorized live purchase proving the receipt and paid entitlement.

The [original core acceptance ledger](FINAL-ACCEPTANCE.md) remains open for checks 2–9, 11 and 12. Android production packaging remains last after the major web/backend work. See the [full remaining-work ledger](REMAINING-WORK.md) for deferred features.

## Deployment path

For the existing core, `ops/install.sh --core sandbox PRIVATE_ENV_FILE` performs provider and public-edge preflight, starts the isolated sandbox project and checks its public origin. It requires Docker Compose, OpenSSL and Node on the target host. Keep test and production settings/data separate. Preserve current encryption keys when migrating existing data.

The new `compose.platform.yaml` is a LAN-only preview configuration; its private-IP binding and existing network dependency must be deliberately adapted before cloud exposure. Do not publish it unchanged. Keep disabled, deferred and incomplete paid features out of the first-release offering.
