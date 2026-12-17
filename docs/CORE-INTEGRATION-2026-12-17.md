# Core integration update · 17 December 2026

This update repairs the existing member gateway's opt-in connection to the additive platform and the new Paystack webhook receiver. It does not switch deployed account, billing or verification authorities.

## Changes and reasons

- **Private Docker connectivity:** the core Compose gateway now receives the documented platform/trust settings. HTTP upstreams remain limited to loopback or exact, explicitly allowed single-label service names; arbitrary HTTP IPs, credentials and URL paths are rejected. The additive API has a distinct `platform-core-api` alias on the existing core network. The portal retains `platform-api` on its private network, avoiding ambiguous cross-network DNS. No API/database host port was added.
- **Current Paystack signatures:** the gateway preserves both `Paystack-Signature` and legacy `x-paystack-signature`, together with the original request bytes. The Nest receiver supports timestamped HMAC-SHA512 deliveries when a dashboard `PAYSTACK_WEBHOOK_SECRET` is configured, checks the five-minute timestamp window and rotating `v1` signatures, and rejects downgrade to the older format. Without that setting, existing API-key-signed legacy deliveries remain supported. A present invalid modern header never falls back to a legacy header. See [Paystack's webhook documentation](https://paystack.com/docs/payments/webhooks/).
- **Safety failures:** unavailable, non-JSON or malformed safety decisions return a controlled temporary-unavailability response. An explicit restriction blocks the existing relationship routes. Neither an outage nor a malformed result silently grants access.
- **Actual gateway regression coverage:** the executable gateway now also exports its handler. HTTP tests exercise that handler and the real runtime/session middleware against fictional account and platform services. They cover current session revocation, service-token rejection, closed internal routes, cross-service restrictions and byte-preserving callbacks. Separate HTTP tests exercise the actual Nest Paystack controller and adapter. These are fixture integrations, not a live provider payment or a deployed full-stack acceptance test.
- **Test dependency preflight:** the full backend runner checks both disposable Redis databases before migrations. Missing Redis now stops promptly with a field-name-only error, rather than causing cascading timeouts and hanging test clients.
- **Fresh-clone core runner:** `npm run test:core` requires the member production build and explicitly passes its `dist-core/` location to test services. The first public CI run exposed an existing workflow mismatch: it built that directory but tests served the absent demo `dist/`, causing 52 startup failures. The runner and fresh-clone instructions now consistently select the member build. The earlier Windows run had a pre-existing demo build and did not expose that mismatch.

## Configuration for a controlled integration environment

The example below is configuration guidance, not an instruction to activate the current member deployment. Complete the privacy/cutover work first. Preserve existing signing/encryption keys and provider flags.

```dotenv
PLATFORM_ENABLED=true
PLATFORM_API_URL=http://platform-core-api:4202
PLATFORM_HTTP_SERVICE_HOSTS=platform-core-api
TRUST_ENFORCEMENT_ENABLED=false
```

Use these entries in the private **core Compose environment**, with the additive API attached to that deployment's existing services network. Leave `TRUST_ENFORCEMENT_ENABLED=false` until member/staff state, provider decisions and restriction behavior are accepted. Both core integration flags still default to false in source. A cloud upstream outside the private Docker network must use verified HTTPS. Proxy IP trust must contain only actual controlled edge/gateway addresses; never trust client-supplied forwarding headers globally.

Configure `PAYSTACK_WEBHOOK_SECRET` only in private platform configuration when the merchant dashboard uses the timestamped scheme. It is separate from `PAYSTACK_SECRET_KEY`. The public callback URL must reach `/billing/webhooks/paystack` directly or the core's `/api/platform/billing/webhooks/paystack` bridge. Provider activation and actual callback delivery remain separate checks.

## Fresh local evidence

Windows/Node 24 source checks on 17 December, using disposable PostgreSQL and loopback Redis, fictional accounts and fixture provider responses:

| Check | Result |
| --- | --- |
| Full core regression, including the new gateway cases | 176 passed, zero failures/skips |
| Full Nest/Prisma backend | 125 passed across 18 suites |
| Backup crypto/SQL checks | 5 passed |
| Member production build | Passed TypeScript, Vite core build and offline-shell generation |
| Database initialization | All 10 migrations applied; second deployment clean; seed repeated and SQL invariants verified |
| Redis-unavailable preflight | Failed safely before migrations in 0.22 seconds |
| Nonresponsive Redis preflight | Failed safely before migrations in 5.13 seconds; private URL omitted |
| Private configuration checks | 5 passed |
| Compose source configuration | Parsed; optional gateway fields and distinct private service alias verified; no API host port |

The initial backend run found the local disposable Redis service stopped. That run was unsuccessful; its stalled Jest child was stopped, the isolated test dependency restored, and the complete suite rerun successfully. No member database or production service was used. Docker startup, LAN acceptance, real provider calls, device tests and fresh dependency audits were not performed in this local batch. See the [sanitized machine-readable receipt](evidence/2026-12-17/core-integration.json).

## Public GitHub verification

[All four jobs passed](https://github.com/dipsondolphin/DexxaDate/actions/runs/50034533179) on the public repository at code commit `879c397`: core, disposable Docker backend, Next.js portal and native source. The clean Linux core run passed all 176 tests, seven-store fictional restore, handoff verification and manifest-verified additive source packaging. Backend Compose startup/tests/cleanup/configuration, portal build/request-body/smoke and native TypeScript/policy checks passed. The corrected runner also passed all 176 tests again on Windows. This clears the earlier GitHub execution blocker and build-directory mismatch; the unsuccessful attempts remain recorded.

The [CI receipt](evidence/2026-12-17/github-core-integration.json) identifies the tested commit and jobs. Documentation-only follow-up commits record that result without claiming another full workflow run. CI used fictional data and fixture providers; it did not deploy code, activate providers, test physical phones or close public-launch acceptance.

## Next core work

1. Add new PostgreSQL records and enabled vendor data to account export/erasure and deletion-aware recovery.
2. Reconcile legacy memberships, referral credits, identity badges and staff roles; rehearse a single-authority cutover and rollback.
3. Accept the selected provider routes over public HTTPS, delivered recovery/notification email and the two-phone member journey.

The [original launch ledger](FINAL-ACCEPTANCE.md) retains its existing IDs and ten open scenarios. These local regressions do not close external acceptance gates. Android release packaging remains after major web/backend completion.
