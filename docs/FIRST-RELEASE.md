# DexxaDate first release

The [next update roadmap](NEXT-UPDATE.md) orders launch work, daily member improvements and later features by dependency.

Ship the mobile-first web app with the complete daily member journey. It uses the Solace name in the member interface.

| Member journey | First-release scope |
| --- | --- |
| Account and identity | Adult registration, sign-in, email confirmation and recovery, authenticator MFA, identity verification and account privacy controls |
| Profile and discovery | Detailed profiles, sharing preferences, reviewed media, verified-member discovery, women-led interest and mutual acceptance |
| Messaging | The initiating woman sends the first message. The recipient can reply after that first message. Include inbox updates, private photo and voice messaging, reporting and blocking. |
| Paid access | Free and paid plan limits, local currency estimates, USD checkout, confirmed entitlements, payment records and cancellation for recurring Stripe subscriptions |
| Referrals and alerts | Invite links, non-cash credits after qualifying invitees reach 80% profile completion, and in-app notices |
| Staff essentials | Restricted report, identity, billing and media review for authorized staff |

Later releases cover member support ticketing, emergency and date planning, community and events, hospitality bookings, and foreground calls once separate relay and physical-phone checks are complete. Native Android follows the major web and backend work.

## Build and configure

`npm run build:core` builds the member app into `dist-core/`. `npm run build` builds the sample experience into `dist/`. Docker Compose uses the core build by default, and `SOLACE_RELEASE=preview` explicitly selects the sample build.

```bash
npm ci
npm run build:core
npm test
```

The configuration check requires Stripe, Paystack, Flutterwave, Stripe Identity, and account email. Identity, checkout and recovery must use the same public HTTPS app origin. Sandbox identities leave live discovery locked and sandbox payments leave accounts on Free. Use isolated test accounts and data for an end-to-end journey.

## Deploy the core app to staging

On an Ubuntu host with Docker Engine, the Docker Compose plugin (2.24.4 or later), OpenSSL, and Node.js 22 or later, copy the application source into its deployment directory. Point the staging hostname’s DNS records to that host and open TCP ports 80 and 443 in its network firewall. Caddy obtains and renews certificates for the hostname. The containers keep their HTTP and database ports private. [Automatic HTTPS requirements](https://caddyserver.com/docs/automatic-https#hostname-requirements)

```bash
bash ops/install.sh --init-core-env /secure/path/staging.env
# Fill in the hostname, sandbox provider settings and verified email sender in this private file.
bash ops/install.sh --core sandbox /secure/path/staging.env
```

The first command creates a private file with fresh signing and encryption keys. Keep those keys with the environment across installs. Set `SOLACE_HOST` to the hostname and all three public URLs to its HTTPS origin. Run the install command again to deploy an update with that same setup. The installer checks the settings and TLS configuration, starts the application and mail worker, then checks the public endpoint. The smoke check can also run independently.

```bash
node scripts/check-core-release.mjs https://staging.your-domain.example --stage sandbox
```

The command checks HTTPS, redirection, the core build, public account and checkout endpoints, private route protection, and rejection of unsigned callback probes. Signed provider delivery, payment settlement, identity results and email receipt require the separate end-to-end checks below. For public release, use `--core production` with a separate host and environment file configured for live providers. Staging and production use separate Compose project names and volumes.

## Deploy a LAN preview

The LAN preview uses a separate Compose project and publishes HTTPS on port 8443 of the server's private IPv4 address. For the LAN smoke test, the installer uses the public CA certificate exported from the proxy. Test devices need to trust that CA before opening the browser preview. The LAN configuration disables checkout, identity verification and external email. [Caddy local HTTPS](https://caddyserver.com/docs/running#local-https-with-docker)

```bash
bash ops/install.sh --lan 192.168.100.68 /secure/path/lan.env
```

## Public release checks

- Deploy to a controlled public HTTPS staging host. Check recovery mail from the verified sending domain, provider callbacks, and checkout and verification return links through that host. Record successful callback processing and duplicate delivery results. See [provider activation checks](PROVIDER-PREFLIGHT.md).
- Run a two-account journey at phone width. Confirm profile creation and media review, women-led interest, recipient acceptance, the first message and reply, in-app alerts, and a report or block. Verify that a newly registered member cannot access the staff review workspace.
- Verify a paid entitlement on a controlled live checkout before broad rollout. Confirm the USD total, eligibility, provider-backed entitlement and receipt. Establish a staffed process for refunds and disputes, publish the applicable terms and privacy notices, and confirm operating ownership for media and abuse review.
- On the chosen host, verify persistent storage, backup restoration, monitoring, TLS, secret handling and capacity. Keep calls disabled in the first-release environment.

The initial workspace configuration leaves payments, identity and external recovery email disabled. The build and automated checks can be run locally. Public deployment remains pending live activation and acceptance.
