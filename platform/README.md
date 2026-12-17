# Solace payments and verification · Phase 1

This file begins with historical schema-foundation notes. For current architecture, deployment status and activation limits, read [the project handoff](../docs/PROJECT-HANDOFF.md), [Phase 11](PHASE-11.md) and [the dated evidence](../docs/evidence/2026-12-06/README.md).

Current payment and store delivery details are in [PHASES-3-5.md](PHASES-3-5.md).

Phases 6–10 implementation, activation limits and provider settings are documented in [PHASES-6-10.md](PHASES-6-10.md).

## Files
```text
platform/
  .env.example
  .gitignore
  package.json
  package-lock.json
  README.md
  prisma/
    schema.prisma
    billing.prisma
    trust.prisma
    seed.sql
    verify.sql
    migrations/
      migration_lock.toml
      202612050001_platform/migration.sql
```

## Run and verify

Use a new UTF-8 PostgreSQL 17 database. The migration uses the standard btree_gist extension for non-overlapping prices. Its deployment role needs permission to install the extension, or the DBA can preinstall it. Inject DATABASE_URL through the deployment secret manager. This is the only environment variable consumed in Phase 1. For local development, copy .env.example to .env and supply the test database URL privately.

From platform, run the following commands. Windows PowerShell users can substitute npm.cmd for npm.

```sh
npm ci
npm run db:validate
npm run db:deploy
npm run db:seed
npm run db:check
```

Run db:deploy and db:seed again to verify repeatability. The verification script wraps its synthetic records in a rolled-back transaction. Use a dedicated test database for the rehearsal. Prisma deploy installs the versioned SQL, including the checks, indexes, exclusion constraint, triggers and reporting view. Use migrations for future updates so these SQL invariants survive.

## Dataset and decisions

Member UUIDs belong to the existing account service. Cross-service identity validation belongs at the authenticated service boundary. The PostgreSQL database is additive. Cutover from existing services and import of members, credits, subscriptions and provider references require a separate reconciled migration before switching real traffic.

The seed installs all nine product definitions, five proposed Nigerian payment routes, two Nigerian ID routes, verification trigger definitions, and disabled flags for future Paddle and Stripe billing in this platform. Routes and triggers start disabled. Re-running the seed preserves operator edits. No provider requests or charges occur. Store steering starts empty. Quote amounts, fees, store price points, country coverage, biometrics thresholds and billed verification costs require approved values. Keep test and live credentials in different environments. Separate trust databases per environment as well.

Reserve an entitlement before creating a subscription. The open-subscription index serializes competing reservations across stores and web within one environment. Purchases initiated outside DexxaDate still need downstream reconciliation. Keep an ambiguous payment attempt open while verifying the original reference before trying another provider. Use an immutable ledger effect key per credit movement. Apply webhook state, ledger entries and the outbox in one transaction. Phase 1 establishes these database constraints. Subsequent phases implement the service transactions, reconciliation and worker retries.

The cost view groups spend by UTC day and currency. Populate verification_reporting_days with the distinct active-user count for the same day. A missing or zero denominator produces NULL. Biometric artifacts belong in encrypted private object storage. The schema tracks opaque resource keys for deletion and stores verification outcomes separately. Risk, consent and cost references can constitute personal data even after obvious identifiers are removed.

## Provider dashboard settings

Phase 1 uses PostgreSQL only. Paystack, Flutterwave, RevenueCat, Apple, Google, Termii, Meta, AWS, Dojah, Smile ID, Sumsub, Paddle and Stripe have no required dashboard changes for this migration. Actual provider endpoints, callback credentials, store product identifiers, S3 resources and routing activation belong to their integration phases. No provider keys belong in the schema or seed.

## Before enabling features

For the additive LAN deployment, production-image builds, private configuration, encrypted backup/restore rehearsal and public release gates, see [Phase 11 deployment preparation](PHASE-11.md). The original schema notes below describe the database foundation; later integrations and their acceptance status are documented in [Phases 6–10](PHASES-6-10.md).

Confirm merchant and country eligibility, currencies, payment methods, provider event semantics, store price points, fee program and storefront steering eligibility for each market. Obtain approved pricing and verify provider contracts before entering fees or cost data. Confirm lawful basis, biometric consent and withdrawal, alternatives, age-review and appeal procedures, retention periods, data residency and cross-border safeguards with the privacy lead before activating verification. An estimated facial age requires a corroboration and review policy. Test duplicate face signals for false matches before using them in decisions.

Grant application roles only the required table privileges. Use a separate migration owner. Audit triggers reject ordinary updates, deletes and truncation. Database owners can modify triggers, so privileged access needs separate controls and independently retained audit evidence. Application-level encryption, logging sensitive reads, Redis limits and policy enforcement are later integrations.

[Prisma schema organization](https://www.prisma.io/docs/orm/prisma-schema/overview/location) · [RevenueCat event definitions](https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields)
