# Public HTTPS and payment activation

The public member site and billing portal use separate hostnames and one Caddy edge. The core account service remains the session authority. PostgreSQL, Redis, the platform API and the standalone portal listen on private application networks.

## Cloudflare Tunnel ingress

For the DexxaDate launch, use a dedicated Cloudflare Tunnel connector on the DexxaDate host. All four DNS records stay proxied and point to the tunnel CNAME. Existing enterprise connectors stay on their own origins. The connector makes the outbound Cloudflare connection, and the Caddy origin listens on a private Docker address with no published ports. [Published applications](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/)

Use `compose.tunnel.yaml` once the sandbox core and portal are running under the project names below. Set `DEXXA_TUNNEL_TOKEN_FILE` to the path of the private connector token file, and set `DEXXA_TUNNEL_UID` and `DEXXA_TUNNEL_GID` to its owner. The file should have mode 600. The connector reads it from a mounted file. [Cloudflare token-file documentation](https://developers.cloudflare.com/tunnel/reference/run-parameters/#token-file)

```sh
docker compose -p dexxa-tunnel -f compose.tunnel.yaml up -d origin
docker compose -p dexxa-tunnel -f compose.tunnel.yaml --profile connector up -d
```

Add published application routes for `staging-date.dexxabyte.com`, `staging-billing.dexxabyte.com`, `date.dexxabyte.com` and `billing.dexxabyte.com`. Use HTTP service `http://origin:8080` and preserve the original host. The two staging names reach the member and portal services. The two production names serve an uncached maintenance response until production activation.

After verifying the tunnel over public TLS, stop the older public-facing Caddy container and confirm the VM no longer accepts direct web traffic on ports 80 and 443. In the public core overlay, the old listener requires the explicit `direct-edge` profile or a command targeting `https-edge`. The provider callback routes use the same tunnel and continue to require their provider signatures. Preserve current Zero Trust policies for staff and other apps.

## Inputs

- Linux deployment host and administrative access, with two public DNS names per environment. Cloudflare Tunnel needs outbound port 7844 and closes inbound web ports. A deployment using the direct edge needs incoming TCP 80 and 443. Use separate Compose projects, volumes, external network names and credentials for sandbox and production.
- Existing private core and platform configuration, or approval to start a fresh production estate. A migration uses the original account IDs and signing/encryption keys with the verified frozen snapshots. See [financial cutover](FINANCIAL-CUTOVER.md).
- Approved USD prices, subscription SKU-to-tier mapping, and country, method and priority for each approved merchant route. The platform's base seed contains NGN payment routes. Create the approved USD prices and routes and review their catalogue before activating checkout.
- Verified Resend sender and sending key, a live identity account for enabled countries, and environment-specific payment and webhook keys. Keep the existing key file private and preserve its permissions.

## Fresh Ubuntu host

Use `ops/bootstrap-public-ubuntu.sh` from the VM console with the deployment SSH public key and the full release commit. It installs the Ubuntu and Docker dependencies, authorizes that key for `dipsondolphin`, verifies the pinned source checkout, and creates private core and provider files under `~dipsondolphin/.config/dexxadate/sandbox` and `~dipsondolphin/.config/dexxadate/production`. The console prints the SSH host fingerprint for independent verification. The script preserves existing configuration files when retried.

The sandbox and production use separate credentials and databases. Finish the sandbox rehearsal before replacing the production maintenance response with the production app and portal. Keep the sandbox data and test receipts available for review.

For a Paystack and Flutterwave rollout, render the private launch files from the selected stage's core and provider inputs. This preserves generated keys, enables only the configured provider pair, and reports missing fields by name. Checkout stays frozen while the production catalogue, identity and email are being accepted.

```sh
revision=$(git rev-parse HEAD)
python3 ops/platform/prepare-public.py \
  --config-dir "$HOME/.config/dexxadate/sandbox" \
  --stage sandbox --app staging-date.dexxabyte.com --portal staging-billing.dexxabyte.com \
  --release "$revision"
```

Use `core-public.env` and `platform/compose.env` for the generated Compose settings. Use separate `dexxa-sandbox-core` and `dexxa-sandbox-platform` project names for the sandbox, and `dexxa-production-core` and `dexxa-production-platform` for production. Select the mail profile once the matching Resend credentials are configured.

## Private provider settings

The operator can create a separate private intake file from this checkout. Open it on the deployment host and fill the fields for the selected providers.

```sh
umask 077
install -d -m 700 "$HOME/.config/dexxadate"
provider_file="$HOME/.config/dexxadate/live-providers.env"
if [ ! -e "$provider_file" ]; then
    install -m 600 ops/live-providers.env.example "$provider_file"
fi
chmod 600 "$provider_file"
nano "$provider_file"
```

Keep sandbox values in a different file. In the final environment files set the approved return URLs to the billing portal and the account/identity public URLs to the member app. Use the pinned Stripe API version for standard Checkout. Set provider switches deliberately and keep `CUTOVER_REQUIRE_ACTIVE=true` in the platform configuration. The core stays in `frozen` mode during reconciliation, then switches to `platform` with `CORE_BILLING_PORTAL_URL` set to the approved billing origin.

Use a signing secret issued for the matching mode in the Paystack dashboard. The public setup leaves a payment provider disabled if its signing value matches the other environment's value in the bootstrap directories. [Paystack webhook documentation](https://paystack.com/docs/payments/webhooks/)

For Flutterwave V3, choose the dashboard's **Secret hash** value yourself. The fresh Ubuntu bootstrap uses `openssl rand -hex 32` to generate separate test and live values in the corresponding `providers.env` files. Copy the test value into **Test webhooks** and the production value into **Live webhooks**. The `FLUTTERWAVE_SECRET_KEY` field uses the selected environment's V3 API secret key. [Flutterwave webhook documentation](https://developer.flutterwave.com/docs/webhooks)

## Routing

Use the member origin when registering these provider endpoints. The portal origin serves interactive checkout and its return page.

| Dashboard | Path | Signing setting |
| --- | --- | --- |
| Stripe Checkout | `/api/platform/billing/webhooks/stripe` | `STRIPE_WEBHOOK_SECRET` |
| Paystack | `/api/platform/billing/webhooks/paystack` | `PAYSTACK_WEBHOOK_SECRET` for timestamped signatures |
| Flutterwave v3 | `/api/platform/billing/webhooks/flutterwave` | `FLUTTERWAVE_WEBHOOK_HASH` for the dashboard secret hash |
| Stripe Identity | `/api/auth/identity/webhook` | `STRIPE_IDENTITY_WEBHOOK_SECRET` |

Keep any existing legacy callback destinations registered during reconciliation. Enable the core gateway's platform bridge with `PLATFORM_ENABLED=true`, `PLATFORM_API_URL=http://platform-core-api:4202` and `PLATFORM_HTTP_SERVICE_HOSTS=platform-core-api`. When the platform is ready to participate in privacy jobs, use `PLATFORM_PRIVACY_ENABLED=true`.

## Compose topology

Build and validate this topology first in the isolated public sandbox. Use one named internal ingress network dedicated to that environment. The variables below refer to the operator's reviewed configuration and project names.

```bash
# Define CORE_PROJECT, PLATFORM_PROJECT, CORE_ENV and PLATFORM_COMPOSE_ENV first.
# Set this same network name in both private Compose environment files.
docker network create --internal "$DEXXA_PORTAL_NETWORK"

core=(docker compose --project-name "$CORE_PROJECT" --profile mail --env-file "$CORE_ENV" -f compose.yaml -f compose.core.yaml -f compose.core.public.yaml)
platform=(docker compose --project-name "$PLATFORM_PROJECT" --env-file "$PLATFORM_COMPOSE_ENV" -f compose.platform.yaml -f compose.platform.public.yaml)
"${core[@]}" config --quiet
"${platform[@]}" config --quiet
# Direct-edge deployments only:
"${core[@]}" run --rm --no-deps -T https-edge caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
```

The core environment file sets `SOLACE_HOST` and `DEXXA_BILLING_HOST` to bare hostnames. The platform Compose environment sets `CORE_SERVICES_NETWORK` to the actual core services network, and `PLATFORM_LAN_HOST=127.0.0.1` supplies the inactive LAN service's base interpolation value. The portal environment uses the public billing `APP_PUBLIC_ORIGIN`, `APP_CLIENT_IP_HEADER=x-real-ip` and its existing private API origins. Choose a private platform subnet that is free on the target. The public overlay keeps the LAN edge out of the default profile.

Once the target configuration is approved, start the core and platform together. Initialize and verify the PostgreSQL schema, then rehearse or apply the coordinated migration with the verified inputs. Public DNS and trusted TLS issuance must succeed on the chosen host before vendor deliveries are accepted. Take and rehearse the deployment's encrypted backup before moving real member data.

The production backup command reads the selected PostgreSQL database and verifies the encrypted copy in a temporary container with no network access.

```sh
node ops/platform/backup.mjs --public-production --rehearse \
  --config-dir "$HOME/.config/dexxadate/production/platform"
```

## Acceptance

Run the public boundary check from outside the private LAN with the system public trust store. It checks both hosts, the member catalogue's billing link, closed legacy checkout, anonymous access controls and rejection of unsigned callbacks.

```sh
node scripts/check-core-release.mjs "$APP_ORIGIN" --stage sandbox --billing-portal "$BILLING_ORIGIN"
node scripts/check-core-release.mjs "$APP_ORIGIN" --stage production --billing-portal "$BILLING_ORIGIN"
```

Use the corresponding environment's origins for each invocation. The [combined acceptance session](FINAL-ACCEPTANCE.md) covers actual signed sandbox deliveries, idempotency, paid entitlement, recovery and operator email, identity verification, deletion and deletion-aware restore, and the two-phone member journey. Confirm the displayed amount with the payer before they complete the authorized live checkout.
