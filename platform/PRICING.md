# Phase 2 · Channel pricing

## Source tree
```text
platform/
  .env.example, .gitignore
  package.json, package-lock.json, tsconfig.json
  README.md, PRICING.md
  prisma/                  Phase 1 database, seed and verification SQL
  src/
    main.ts                NestJS module, middleware and server entry
    auth.ts                Existing session authority and PostgreSQL staff roles
    database.ts            Prisma connection lifecycle
    store-price.ts         Integer pricing calculation
    pricing.service.ts     Catalog, fee schedules, store points and audit
    pricing.controller.ts  Admin HTTP endpoints
  tests/
    store-price.test.cjs
    pricing.integration.cjs
```

## Run

Inject the values listed in .env.example into the service environment. Set PRICING_SESSION_URL to the full internal/session endpoint on the existing account service and TOKEN_SECRET to its session signing secret. Use HTTPS between hosts. Run this service on a private interface behind the TLS ingress. An existing member UUID with an active FINANCE_ADMIN or GLOBAL_ADMIN assignment in staff_role_assignments and a TOTP-authenticated session can use the API. Use the approved staff provisioning process for elevated roles.

```sh
npm ci
npm run db:deploy
npm run db:seed
npm run build
npm test
npm start
```

For HTTP integration tests, apply db:deploy and db:seed to a separate disposable PostgreSQL database, set PRICING_TEST_DATABASE_URL to that same database, then run:

```sh
npm run test:integration
```

The suite creates fictional roles and immutable audit entries. It uses a local test session authority. Rate limiting is per service instance. Keep the admin listener single-instance or apply a shared limit at the ingress when scaling.

## Admin API

Supply the member session as a Bearer token. All paths begin with /admin/pricing. Integer money amounts and decimal rates are JSON strings. Use ISO 8601 timestamps with an offset. Effective periods include their start and exclude their end.

| Method and suffix | Inputs | Result |
| --- | --- | --- |
| GET /prices | Query country, currency, channel, at, optional sku | Effective prices |
| POST /prices | sku, channel, country, currency, amountMinor, effectiveFrom, optional effectiveTo, storeProductId for mobile, optional replacePriceId | Created price ID. Replacement closes the selected earlier price in the same transaction. |
| POST /fees | channel, country, program, feeRate, effectiveFrom | Fee schedule ID |
| POST /points | IOS or ANDROID channel, country, currency, amountMinor, effectiveFrom, optional effectiveTo | Store price point ID |
| POST /quote | sku, country, currency, channel, webProgram, storeProgram, at | Suggested store amount in minor units |

A quote selects the smallest effective store price point that preserves the web proceeds under the supplied proportional fee schedules. Calculations support up to nine decimal places in a rate and PostgreSQL signed bigint amounts. A quote is read-only. Publish an approved price separately. A missing effective price, fee or point produces HTTP 404 for a quote. An insufficient highest point produces HTTP 422. Conflicting writes produce HTTP 409.

## Provider settings and assumptions

Phase 2 calls no payment or store provider. No dashboard changes are required to test it. Before publishing actual mobile prices, verify the SKU and allowed price points in App Store Connect or Play Console for the target storefront, and enter your approved web and store fee programs. Confirm merchant-specific fees and taxes. The formula covers proportional fees in one currency. Fixed fees, taxes, FX, region-specific store rules and changes to merchant programs require separate business inputs. Store steering remains governed by the Phase 1 allowlist.

The runtime starts from exported environment variables. On Node 22+, a local operator can also run node --env-file=.env dist/main.js. Do not commit that file.
