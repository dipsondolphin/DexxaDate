# Location mismatch and network risk review

In **My account → Privacy & data → Location privacy**, members can separately opt in to a network comparison when they save an approximate area. The comparison runs once if network data is available. Prior notice versions and saves without the new opt-in remain private and generate no signals.

A known VPN, proxy or Tor range produces a corresponding flag. If a network has no flag and its location estimate has an uncertainty radius of at most 500 km, DexxaDate compares the estimate with the center of the member’s area. A mismatch must exceed the estimate’s radius plus 40 km for the area and a further 500 km margin. Travel, shared networks and routing changes can affect the result. [IP geolocation accuracy](https://support.maxmind.com/knowledge-base/articles/maxmind-geolocation-accuracy)

Global Admin, Admin and Security staff with a current authenticator-confirmed session can open **Staff workspace → Fraud review → Network signals**. Reviewers see the category, account reference, observation date and disposition. Escalating requests further review. The signal itself does not restrict an account or establish identity. The queue never receives addresses, coordinates or network estimates. Signals and their review notes disappear when the area is replaced, removed, expires or the account is erased. The account’s audit history records when the member allowed comparison and the notice version.

## Deployment

Local preview leaves classification off. To enable it, mount a reviewed, licensed offline data file read-only in the gateway container and set `NETWORK_RISK_DATA_FILE` to that path. Set `NETWORK_RISK_EDGE_IP` to the exact, fixed private IP of the nginx web container on the isolated edge network. If a separate TLS reverse proxy fronts nginx, configure nginx Real IP handling to trust only that proxy and confirm the origin cannot be reached around it. The exact location API route replaces incoming address headers and disables its nginx access log. Any outer proxy has its own logging configuration. The Node preview web server uses its actual socket peer and requires a shared `NETWORK_RISK_EDGE_SECRET` for loopback gateway trust. [nginx Real IP module](https://nginx.org/en/docs/http/ngx_http_realip_module.html)

The same trusted gateway can suggest the country during onboarding when a feed range includes a `country` code from `shared/regions.json`. The public HTTPS Caddy configuration replaces the incoming `X-Solace-Client-IP` value with its TCP peer address. Keep the nginx origin inaccessible outside that proxy. If a CDN fronts Caddy, configure trusted-proxy address handling before using country suggestions. The endpoint returns only the country. Members confirm or correct the suggestion. Private IPs, missing data and the LAN preview leave the field for manual selection.

The JSON feed has an ISO 8601 UTC `expiresAt` and a `ranges` array. A range has a canonical IPv4 or IPv6 `cidr`, an array of `flags` from `vpn`, `proxy` and `tor`, and an optional `estimate` with `latitude`, `longitude` and `radiusKm`. The most specific matching record wins. The gateway loads at startup and ignores the feed after its expiry. Limits are 2 MiB and 20,000 ranges. Private, loopback, documentation and reserved network addresses are excluded. [IPv4 special-purpose registry](https://www.iana.org/assignments/iana-ipv4-special-registry) · [IPv6 special-purpose registry](https://www.iana.org/assignments/iana-ipv6-special-registry)

The gateway signs only the classification and optional estimate, bound to the authenticated account, session and exact request body for 15 seconds. Auth persists only a positive signal category. An unavailable, expired or untrusted observation leaves the ordinary location save available.

## Verification

Focused tests exercised a fictional feed across the trusted edge and gateway, rejected injected headers and forged or replayed observations, and verified consent, mismatch thresholds, role enforcement, review conflicts and cleanup. Production feed licensing, real-edge verification, device attestation and enforcement policy remain separate work.
