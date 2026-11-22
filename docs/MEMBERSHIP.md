# Membership and monetisation pilot

Solace has a shared, versioned catalogue, a membership service on port 4105, a public comparison page and an authenticated account membership workspace. The normal preview keeps provider charging off. See [hosted billing](PAYMENTS-AND-BILLING.md) for the provider integrations and activation conditions.

| Plan | New first interests / UTC day | Unique profiles / UTC day | Search |
| --- | ---: | ---: | --- |
| Free | 3 | 20 | City |
| Plus | 25 | 200 | Advanced shared-profile filters |
| Gold | 100 | 500 | Advanced shared-profile filters |
| Elite | 500 | 2,000 | Advanced shared-profile filters |

Daily profile allowances count unique member IDs; reviewing a previously returned profile on the same UTC day does not consume another slot. Sample profiles in the visual demo are separate from account discovery and do not consume real account allowance. Retrying an existing interest does not consume a second slot. Quotas are checked server-side with service-scoped tokens, transactional counters and unique account/feature/day/reference keys. New interest attempts are charged after role, verification, target and duplicate validation, just before the relationship write; a process failure between these operations can leave an allowance consumed until reset. Production reservations/outbox reconciliation should close that gap. Safety controls and existing conversations never depend on a quota check.

Paid plans do not override women-led initiation, mutual consent, blocking, identity requirements or field-level sharing. Private profile fields cannot be queried through premium filters. Membership expiry is checked on every entitlement lookup and falls back to Free. Unknown, inactive or invalid membership records also fall back to Free. Quotas reset at 00:00 UTC, not the local device clock. There is no public API for assigning a paid plan.

The catalogue separates implemented entitlements from planned benefits. It contains 24 comparison rows and eight planned optional products: spotlight boosts, priority interests, travel passes, human profile reviews, event tickets, concierge introductions, date-planning sessions and gift memberships. Travel mode, incognito discovery, boosts, performance insights, read receipts, media upgrades, professional circles, community access, concierge work and premium event fulfillment are roadmap features, not implemented products. AI remains inactive and no AI credits are sold.

## Checkout quotes

`POST /api/membership/checkout-intents` accepts `{plan,currency:"USD",cycle,provider,country}`. USD is the sole checkout currency; local display estimates follow country settings; providers are Paystack, Flutterwave and Stripe. The server computes the integer minor-unit amount from its own catalogue, ignoring client-supplied prices or paid flags. Annual quotes equal nine monthly prices (25% below twelve monthly payments).

The quote reports `quote_ready`, `country_unavailable` or `provider_not_connected`. A quote alone never charges, creates a subscription, deducts credits or grants access. When checkout is available, the next step asks the owner to confirm the amount and terms. Membership shows the end date for verified paid access. Referral credits and the planned add-ons are separate from hosted plan purchases.

Before accepting real payments, finish merchant sandbox validation, confirm USD eligibility, refund terms and tax requirements, and validate the production release gates. Provider-confirmed payments are the authority for paid access.

## Service isolation

Membership has its own database, health endpoint and container. If it is unavailable, new discovery and new interest writes fail closed rather than bypass limits. Profile editing, existing connection reads, messages and blocking/reporting remain independent. The local launcher includes the service; paid fixture records exist only inside automated tests. No trial or hidden upgrade bypass is exposed in the application.

## Research scope

The feature mix draws on official [Tinder subscription tiers](https://tinder.com/feature/subscription-tiers), [Tinder subscription help](https://www.help.tinder.com/hc/en-us/articles/115004487406-Tinder-subscriptions), [Bumble Premium+](https://bumble.com/en-us/help/what-is-bumble-premium-plus) and [Hinge discovery preferences](https://hinge.co/how-we-connect-daters), checked during this work. These support categories such as higher allowances, advanced filters, visibility options, travel and optional boosts. Solace's own rules, prices and quotas are product choices. No claim is made that twenty dating apps each have fifty million users, or that Solace implements every feature of those apps.

Tests exercise Free limits, idempotent quota references, premium filters, expiry, invalid plan records, server-computed quotes, attempts to self-upgrade, internal endpoint protection and safety availability during billing outages. Production load, payment processing and mobile billing have not been validated.

International update: fixed NGN prices have been removed. USD prices are authoritative; local estimates use dated reference rates. Quotes persist their display-country/rate snapshot and 15-minute expiry. See INTERNATIONAL-AND-MOBILE.md.
