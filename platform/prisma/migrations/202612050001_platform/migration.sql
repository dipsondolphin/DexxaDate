BEGIN;
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "PurchaseSource" AS ENUM ('WEB_PAYSTACK', 'WEB_FLUTTERWAVE', 'APPLE', 'GOOGLE', 'PADDLE', 'STRIPE');

-- CreateEnum
CREATE TYPE "SaleChannel" AS ENUM ('WEB', 'IOS', 'ANDROID');

-- CreateEnum
CREATE TYPE "BillingEnvironment" AS ENUM ('SANDBOX', 'LIVE');

-- CreateEnum
CREATE TYPE "ProductKind" AS ENUM ('SUBSCRIPTION', 'CONSUMABLE');

-- CreateEnum
CREATE TYPE "CreditKind" AS ENUM ('BOOST', 'SUPER_LIKE', 'GIFT_ROSE', 'GIFT_DIAMOND');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('CREATED', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED');

-- CreateEnum
CREATE TYPE "AttemptState" AS ENUM ('STARTED', 'READY', 'UNKNOWN', 'FAILED', 'SUCCEEDED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "EntitlementState" AS ENUM ('PENDING', 'ACTIVE', 'GRACE', 'SUSPENDED', 'EXPIRED', 'REVOKED');

-- CreateEnum
CREATE TYPE "BillingEventProvider" AS ENUM ('PAYSTACK', 'FLUTTERWAVE', 'REVENUECAT', 'PADDLE', 'STRIPE');

-- CreateEnum
CREATE TYPE "BillingJobState" AS ENUM ('PENDING', 'RUNNING', 'RETRY', 'DONE', 'DEAD');

-- CreateEnum
CREATE TYPE "AdjustmentKind" AS ENUM ('REFUND', 'DISPUTE', 'CHARGEBACK');

-- CreateEnum
CREATE TYPE "VerificationTier" AS ENUM ('CONTACT', 'PHOTO', 'AGE', 'IDENTITY');

-- CreateEnum
CREATE TYPE "VerificationCheckType" AS ENUM ('EMAIL_LINK', 'PHONE_OTP', 'PHOTO_LIVENESS', 'PHOTO_MATCH', 'AGE_ESTIMATE', 'ID_DOCUMENT');

-- CreateEnum
CREATE TYPE "VerificationVendor" AS ENUM ('EMAIL', 'TERMII', 'WHATSAPP_CLOUD', 'REKOGNITION', 'DOJAH', 'SMILE_ID', 'SUMSUB');

-- CreateEnum
CREATE TYPE "VerificationTrigger" AS ENUM ('SIGNUP', 'PROFILE_COMPLETE', 'MATCH_COUNT', 'MESSAGE_COUNT', 'BADGE_REQUEST', 'PAYOUT_REQUEST', 'RISK_FLAG');

-- CreateEnum
CREATE TYPE "TrustOutcome" AS ENUM ('PENDING', 'IN_PROGRESS', 'PASSED', 'FAILED', 'NEEDS_REVIEW', 'EXPIRED', 'REVOKED');

-- CreateEnum
CREATE TYPE "TrustScoreBand" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "ContactChannel" AS ENUM ('EMAIL', 'WHATSAPP', 'SMS', 'VOICE');

-- CreateEnum
CREATE TYPE "ConsentPurpose" AS ENUM ('BIOMETRIC_VERIFICATION', 'ID_VERIFICATION', 'RETAIN_LIVENESS', 'FACE_DEDUPLICATION');

-- CreateEnum
CREATE TYPE "RiskSignalKind" AS ENUM ('DEVICE_REUSE', 'VELOCITY', 'OTP_FAILURE', 'DUPLICATE_FACE', 'PAYMENT_NAME_MISMATCH', 'CHARGEBACK');

-- CreateEnum
CREATE TYPE "TrustCaseKind" AS ENUM ('MEMBER_REPORT', 'VERIFICATION_REVIEW', 'RISK_REVIEW');

-- CreateEnum
CREATE TYPE "TrustCaseStatus" AS ENUM ('OPEN', 'ASSIGNED', 'CLOSED');

-- CreateEnum
CREATE TYPE "TrustStaffRole" AS ENUM ('SUPPORT', 'TRUST_REVIEWER', 'FINANCE_ADMIN', 'PRIVACY_ADMIN', 'GLOBAL_ADMIN');

-- CreateEnum
CREATE TYPE "TrustResourceKind" AS ENUM ('LIVENESS_OBJECT', 'FACE_COLLECTION_ENTRY');

-- CreateEnum
CREATE TYPE "TrustErasureState" AS ENUM ('REQUESTED', 'REVIEWED', 'IN_PROGRESS', 'COMPLETED', 'DENIED');

-- CreateTable
CREATE TABLE "products" (
    "sku" VARCHAR(64) NOT NULL,
    "kind" "ProductKind" NOT NULL,
    "units" INTEGER NOT NULL DEFAULT 1,
    "credit_kind" "CreditKind",
    "interval_months" INTEGER,

    CONSTRAINT "products_pkey" PRIMARY KEY ("sku")
);

-- CreateTable
CREATE TABLE "price_catalog" (
    "id" UUID NOT NULL,
    "sku" VARCHAR(64) NOT NULL,
    "channel" "SaleChannel" NOT NULL,
    "country" CHAR(2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "store_product_id" TEXT,
    "effective_from" TIMESTAMPTZ(3) NOT NULL,
    "effective_to" TIMESTAMPTZ(3),

    CONSTRAINT "price_catalog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "channel_fee_config" (
    "id" UUID NOT NULL,
    "channel" "SaleChannel" NOT NULL,
    "country" CHAR(2) NOT NULL,
    "program" TEXT NOT NULL,
    "fee_rate" DECIMAL(10,9) NOT NULL,
    "effective_from" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "channel_fee_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_price_points" (
    "id" UUID NOT NULL,
    "channel" "SaleChannel" NOT NULL,
    "country" CHAR(2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "effective_from" TIMESTAMPTZ(3) NOT NULL,
    "effective_to" TIMESTAMPTZ(3),

    CONSTRAINT "store_price_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "steering_allowed_countries" (
    "country" CHAR(2) NOT NULL,
    "channel" "SaleChannel" NOT NULL,
    "approved_at" TIMESTAMPTZ(3) NOT NULL,
    "policy_reference" TEXT NOT NULL,

    CONSTRAINT "steering_allowed_countries_pkey" PRIMARY KEY ("country","channel")
);

-- CreateTable
CREATE TABLE "payment_routes" (
    "id" UUID NOT NULL,
    "country" CHAR(2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "method" TEXT NOT NULL,
    "source" "PurchaseSource" NOT NULL,
    "priority" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "payment_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_orders" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "request_key" TEXT NOT NULL,
    "price_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'CREATED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_attempts" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "source" "PurchaseSource" NOT NULL,
    "provider_reference" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "state" "AttemptState" NOT NULL DEFAULT 'STARTED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entitlements" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "sku" VARCHAR(64) NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "source" "PurchaseSource" NOT NULL,
    "subscription_reference" TEXT,
    "state" "EntitlementState" NOT NULL DEFAULT 'PENDING',
    "period_start" TIMESTAMPTZ(3),
    "period_end" TIMESTAMPTZ(3),
    "grace_until" TIMESTAMPTZ(3),
    "auto_renews" BOOLEAN NOT NULL DEFAULT false,
    "last_provider_event_at" TIMESTAMPTZ(3),

    CONSTRAINT "entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_authorizations" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "source" "PurchaseSource" NOT NULL,
    "encrypted_token" BYTEA NOT NULL,
    "key_version" TEXT NOT NULL,
    "consented_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "billing_authorizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "virtual_accounts" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "source" "PurchaseSource" NOT NULL,
    "provider_reference" TEXT NOT NULL,
    "encrypted_detail" BYTEA NOT NULL,
    "key_version" TEXT NOT NULL,
    "disabled_at" TIMESTAMPTZ(3),

    CONSTRAINT "virtual_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_adjustments" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "source" "PurchaseSource" NOT NULL,
    "kind" "AdjustmentKind" NOT NULL,
    "provider_reference" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "status" TEXT NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_ledger" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "source" "PurchaseSource",
    "credit_kind" "CreditKind" NOT NULL,
    "delta" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "effect_key" TEXT NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "provider" "BillingEventProvider" NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload_cipher" BYTEA NOT NULL,
    "key_version" TEXT NOT NULL,
    "verified_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_replays" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "request_key" TEXT NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_replays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_outbox" (
    "id" UUID NOT NULL,
    "job_key" TEXT NOT NULL,
    "job_type" TEXT NOT NULL,
    "event_id" UUID,
    "state" "BillingJobState" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "due_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_until" TIMESTAMPTZ(3),
    "lease_token" UUID,

    CONSTRAINT "billing_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_cursors" (
    "environment" "BillingEnvironment" NOT NULL,
    "provider" "BillingEventProvider" NOT NULL,
    "partition" TEXT NOT NULL,
    "cursor" TEXT,
    "checked_at" TIMESTAMPTZ(3),
    "next_check_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reconciliation_cursors_pkey" PRIMARY KEY ("environment","provider","partition")
);

-- CreateTable
CREATE TABLE "dunning_attempts" (
    "id" UUID NOT NULL,
    "entitlement_id" UUID NOT NULL,
    "cycle" TIMESTAMPTZ(3) NOT NULL,
    "attempt" INTEGER NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "state" "BillingJobState" NOT NULL DEFAULT 'PENDING',
    "reminder_email_at" TIMESTAMPTZ(3),
    "reminder_push_at" TIMESTAMPTZ(3),

    CONSTRAINT "dunning_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_features" (
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "platform_features_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "member_verification" (
    "member_id" UUID NOT NULL,
    "tier" "VerificationTier" NOT NULL,
    "outcome" "TrustOutcome" NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 0,
    "decided_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_verification_pkey" PRIMARY KEY ("member_id","tier")
);

-- CreateTable
CREATE TABLE "verification_routing_rules" (
    "id" UUID NOT NULL,
    "country" CHAR(2) NOT NULL,
    "check_type" "VerificationCheckType" NOT NULL,
    "priority" INTEGER NOT NULL,
    "provider" "VerificationVendor" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "verification_routing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_trigger_rules" (
    "id" UUID NOT NULL,
    "trigger" "VerificationTrigger" NOT NULL,
    "tier" "VerificationTier" NOT NULL,
    "threshold" INTEGER,
    "required" BOOLEAN NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "verification_trigger_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_thresholds" (
    "policy_key" VARCHAR(64) NOT NULL,
    "threshold_bps" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "verification_thresholds_pkey" PRIMARY KEY ("policy_key")
);

-- CreateTable
CREATE TABLE "verification_checks" (
    "id" UUID NOT NULL,
    "request_key" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "tier" "VerificationTier" NOT NULL,
    "check_type" "VerificationCheckType" NOT NULL,
    "provider" "VerificationVendor" NOT NULL,
    "provider_reference" VARCHAR(255),
    "country" CHAR(2),
    "document_type" VARCHAR(40),
    "score_band" "TrustScoreBand",
    "outcome" "TrustOutcome" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),

    CONSTRAINT "verification_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_resources" (
    "id" UUID NOT NULL,
    "check_id" UUID NOT NULL,
    "kind" "TrustResourceKind" NOT NULL,
    "resource_key" VARCHAR(512) NOT NULL,
    "purge_after" TIMESTAMPTZ(3) NOT NULL,
    "lease_until" TIMESTAMPTZ(3),
    "lease_token" UUID,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "verification_resources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_challenges" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "channel" "ContactChannel" NOT NULL,
    "provider" "VerificationVendor" NOT NULL,
    "target_digest" BYTEA NOT NULL,
    "proof_digest" BYTEA NOT NULL,
    "key_version" VARCHAR(64) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "invalidated_at" TIMESTAMPTZ(3),

    CONSTRAINT "contact_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consent_receipts" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "purpose" "ConsentPurpose" NOT NULL,
    "notice_version" VARCHAR(64) NOT NULL,
    "granted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawn_at" TIMESTAMPTZ(3),

    CONSTRAINT "consent_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retention_policies" (
    "data_class" VARCHAR(64) NOT NULL,
    "ttl_seconds" INTEGER NOT NULL,
    "basis" VARCHAR(120) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "retention_policies_pkey" PRIMARY KEY ("data_class")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" BIGSERIAL NOT NULL,
    "actor_id" UUID,
    "service" VARCHAR(64),
    "action" VARCHAR(64) NOT NULL,
    "target_type" VARCHAR(64) NOT NULL,
    "target_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_role_assignments" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "role" "TrustStaffRole" NOT NULL,
    "granted_by" UUID NOT NULL,
    "granted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "staff_role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_erasures" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "state" "TrustErasureState" NOT NULL DEFAULT 'REQUESTED',
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_by" UUID,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "verification_erasures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_erasure_receipts" (
    "erasure_id" UUID NOT NULL,
    "scope" VARCHAR(64) NOT NULL,
    "completed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_erasure_receipts_pkey" PRIMARY KEY ("erasure_id","scope")
);

-- CreateTable
CREATE TABLE "trust_risk_signals" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "kind" "RiskSignalKind" NOT NULL,
    "device_digest" BYTEA,
    "source_event_id" UUID NOT NULL,
    "score" INTEGER NOT NULL,
    "policy_version" VARCHAR(64) NOT NULL,
    "observed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "trust_risk_signals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trust_review_cases" (
    "id" UUID NOT NULL,
    "kind" "TrustCaseKind" NOT NULL,
    "member_id" UUID NOT NULL,
    "reporter_id" UUID,
    "check_id" UUID,
    "reason_code" VARCHAR(64) NOT NULL,
    "status" "TrustCaseStatus" NOT NULL DEFAULT 'OPEN',
    "assigned_to" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "trust_review_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_blocks" (
    "blocker_id" UUID NOT NULL,
    "blocked_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_blocks_pkey" PRIMARY KEY ("blocker_id","blocked_id")
);

-- CreateTable
CREATE TABLE "visibility_restrictions" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "created_by" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ends_at" TIMESTAMPTZ(3),
    "lifted_at" TIMESTAMPTZ(3),

    CONSTRAINT "visibility_restrictions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_cost_ledger" (
    "id" UUID NOT NULL,
    "check_id" UUID NOT NULL,
    "provider" "VerificationVendor" NOT NULL,
    "check_type" "VerificationCheckType" NOT NULL,
    "cost_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "billing_line_key" VARCHAR(128) NOT NULL,
    "incurred_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "verification_cost_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_reporting_days" (
    "day" DATE NOT NULL,
    "active_users" INTEGER NOT NULL,

    CONSTRAINT "verification_reporting_days_pkey" PRIMARY KEY ("day")
);

-- CreateIndex
CREATE UNIQUE INDEX "price_catalog_sku_channel_country_currency_effective_from_key" ON "price_catalog"("sku", "channel", "country", "currency", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "channel_fee_config_channel_country_program_effective_from_key" ON "channel_fee_config"("channel", "country", "program", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "store_price_points_channel_country_currency_amount_minor_ef_key" ON "store_price_points"("channel", "country", "currency", "amount_minor", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "payment_routes_country_currency_method_source_key" ON "payment_routes"("country", "currency", "method", "source");

-- CreateIndex
CREATE UNIQUE INDEX "payment_routes_country_currency_method_priority_key" ON "payment_routes"("country", "currency", "method", "priority");

-- CreateIndex
CREATE INDEX "payment_orders_member_id_environment_created_at_idx" ON "payment_orders"("member_id", "environment", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_orders_environment_member_id_request_key_key" ON "payment_orders"("environment", "member_id", "request_key");

-- CreateIndex
CREATE INDEX "payment_attempts_order_id_idx" ON "payment_attempts"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_attempts_environment_source_provider_reference_key" ON "payment_attempts"("environment", "source", "provider_reference");

-- CreateIndex
CREATE UNIQUE INDEX "payment_attempts_environment_source_idempotency_key_key" ON "payment_attempts"("environment", "source", "idempotency_key");

-- CreateIndex
CREATE INDEX "entitlements_member_id_environment_state_idx" ON "entitlements"("member_id", "environment", "state");

-- CreateIndex
CREATE UNIQUE INDEX "entitlements_environment_source_subscription_reference_key" ON "entitlements"("environment", "source", "subscription_reference");

-- CreateIndex
CREATE INDEX "billing_authorizations_member_id_environment_source_idx" ON "billing_authorizations"("member_id", "environment", "source");

-- CreateIndex
CREATE INDEX "virtual_accounts_member_id_environment_idx" ON "virtual_accounts"("member_id", "environment");

-- CreateIndex
CREATE UNIQUE INDEX "virtual_accounts_environment_source_provider_reference_key" ON "virtual_accounts"("environment", "source", "provider_reference");

-- CreateIndex
CREATE INDEX "billing_adjustments_order_id_idx" ON "billing_adjustments"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_adjustments_environment_source_kind_provider_refere_key" ON "billing_adjustments"("environment", "source", "kind", "provider_reference");

-- CreateIndex
CREATE INDEX "credit_ledger_member_id_environment_credit_kind_recorded_at_idx" ON "credit_ledger"("member_id", "environment", "credit_kind", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "credit_ledger_environment_member_id_credit_kind_effect_key_key" ON "credit_ledger"("environment", "member_id", "credit_kind", "effect_key");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_environment_provider_event_id_key" ON "webhook_events"("environment", "provider", "event_id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_replays_request_key_key" ON "webhook_replays"("request_key");

-- CreateIndex
CREATE INDEX "webhook_replays_event_id_idx" ON "webhook_replays"("event_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_outbox_job_key_key" ON "billing_outbox"("job_key");

-- CreateIndex
CREATE INDEX "billing_outbox_state_due_at_idx" ON "billing_outbox"("state", "due_at");

-- CreateIndex
CREATE INDEX "billing_outbox_event_id_idx" ON "billing_outbox"("event_id");

-- CreateIndex
CREATE INDEX "dunning_attempts_state_due_at_idx" ON "dunning_attempts"("state", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "dunning_attempts_entitlement_id_cycle_attempt_key" ON "dunning_attempts"("entitlement_id", "cycle", "attempt");

-- CreateIndex
CREATE UNIQUE INDEX "verification_routing_rules_country_check_type_priority_key" ON "verification_routing_rules"("country", "check_type", "priority");

-- CreateIndex
CREATE UNIQUE INDEX "verification_routing_rules_country_check_type_provider_key" ON "verification_routing_rules"("country", "check_type", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "verification_trigger_rules_trigger_tier_key" ON "verification_trigger_rules"("trigger", "tier");

-- CreateIndex
CREATE UNIQUE INDEX "verification_checks_request_key_key" ON "verification_checks"("request_key");

-- CreateIndex
CREATE INDEX "verification_checks_member_id_tier_created_at_idx" ON "verification_checks"("member_id", "tier", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "verification_checks_provider_provider_reference_key" ON "verification_checks"("provider", "provider_reference");

-- CreateIndex
CREATE INDEX "verification_resources_deleted_at_purge_after_idx" ON "verification_resources"("deleted_at", "purge_after");

-- CreateIndex
CREATE UNIQUE INDEX "verification_resources_kind_resource_key_key" ON "verification_resources"("kind", "resource_key");

-- CreateIndex
CREATE INDEX "contact_challenges_member_id_issued_at_idx" ON "contact_challenges"("member_id", "issued_at");

-- CreateIndex
CREATE INDEX "contact_challenges_expires_at_idx" ON "contact_challenges"("expires_at");

-- CreateIndex
CREATE INDEX "consent_receipts_member_id_purpose_idx" ON "consent_receipts"("member_id", "purpose");

-- CreateIndex
CREATE INDEX "audit_log_target_type_target_id_occurred_at_idx" ON "audit_log"("target_type", "target_id", "occurred_at");

-- CreateIndex
CREATE INDEX "audit_log_request_id_idx" ON "audit_log"("request_id");

-- CreateIndex
CREATE INDEX "staff_role_assignments_member_id_role_idx" ON "staff_role_assignments"("member_id", "role");

-- CreateIndex
CREATE INDEX "verification_erasures_state_requested_at_idx" ON "verification_erasures"("state", "requested_at");

-- CreateIndex
CREATE INDEX "trust_risk_signals_member_id_expires_at_idx" ON "trust_risk_signals"("member_id", "expires_at");

-- CreateIndex
CREATE INDEX "trust_risk_signals_device_digest_observed_at_idx" ON "trust_risk_signals"("device_digest", "observed_at");

-- CreateIndex
CREATE UNIQUE INDEX "trust_risk_signals_member_id_kind_source_event_id_key" ON "trust_risk_signals"("member_id", "kind", "source_event_id");

-- CreateIndex
CREATE INDEX "trust_review_cases_status_created_at_idx" ON "trust_review_cases"("status", "created_at");

-- CreateIndex
CREATE INDEX "visibility_restrictions_member_id_starts_at_idx" ON "visibility_restrictions"("member_id", "starts_at");

-- CreateIndex
CREATE INDEX "verification_cost_ledger_incurred_at_currency_idx" ON "verification_cost_ledger"("incurred_at", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "verification_cost_ledger_provider_billing_line_key_key" ON "verification_cost_ledger"("provider", "billing_line_key");

-- AddForeignKey
ALTER TABLE "price_catalog" ADD CONSTRAINT "price_catalog_sku_fkey" FOREIGN KEY ("sku") REFERENCES "products"("sku") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_price_id_fkey" FOREIGN KEY ("price_id") REFERENCES "price_catalog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "payment_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entitlements" ADD CONSTRAINT "entitlements_sku_fkey" FOREIGN KEY ("sku") REFERENCES "products"("sku") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_adjustments" ADD CONSTRAINT "billing_adjustments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "payment_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_replays" ADD CONSTRAINT "webhook_replays_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "webhook_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_outbox" ADD CONSTRAINT "billing_outbox_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "webhook_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dunning_attempts" ADD CONSTRAINT "dunning_attempts_entitlement_id_fkey" FOREIGN KEY ("entitlement_id") REFERENCES "entitlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_resources" ADD CONSTRAINT "verification_resources_check_id_fkey" FOREIGN KEY ("check_id") REFERENCES "verification_checks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_erasure_receipts" ADD CONSTRAINT "verification_erasure_receipts_erasure_id_fkey" FOREIGN KEY ("erasure_id") REFERENCES "verification_erasures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trust_review_cases" ADD CONSTRAINT "trust_review_cases_check_id_fkey" FOREIGN KEY ("check_id") REFERENCES "verification_checks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Database invariants shared by the web, mobile, worker and admin writers.
ALTER TABLE products ADD CHECK (units > 0 AND
 ((kind = 'SUBSCRIPTION' AND interval_months IS NOT NULL AND interval_months > 0 AND credit_kind IS NULL)
 OR (kind = 'CONSUMABLE' AND interval_months IS NULL AND credit_kind IS NOT NULL)));
ALTER TABLE price_catalog ADD CHECK (amount_minor > 0 AND currency ~ '^[A-Z]{3}$' AND country ~ '^[A-Z]{2}$'
 AND (effective_to IS NULL OR effective_to > effective_from)
 AND (channel = 'WEB' OR nullif(trim(store_product_id),'') IS NOT NULL));
ALTER TABLE channel_fee_config ADD CHECK (fee_rate >= 0 AND fee_rate < 1);
ALTER TABLE store_price_points ADD CHECK (amount_minor > 0 AND (effective_to IS NULL OR effective_to > effective_from));
ALTER TABLE payment_routes ADD CHECK (priority > 0 AND country ~ '^[A-Z]{2}$' AND currency ~ '^[A-Z]{3}$');
ALTER TABLE steering_allowed_countries ADD CHECK (channel IN ('IOS','ANDROID') AND country ~ '^[A-Z]{2}$');
ALTER TABLE payment_orders ADD CHECK (amount_minor > 0);
ALTER TABLE billing_adjustments ADD CHECK (amount_minor > 0);
ALTER TABLE entitlements ADD CHECK (period_end IS NULL OR period_start IS NULL OR period_end > period_start);
-- Consumables are fulfilled exclusively by credit_ledger. Reserve before contacting a provider.
CREATE UNIQUE INDEX one_open_subscription ON entitlements(environment,member_id)
 WHERE state IN ('PENDING','ACTIVE','GRACE','SUSPENDED');
CREATE UNIQUE INDEX one_unresolved_checkout ON payment_attempts(order_id)
 WHERE state IN ('STARTED','READY','UNKNOWN','SUCCEEDED');
ALTER TABLE credit_ledger ADD CHECK (delta <> 0);
ALTER TABLE dunning_attempts ADD CHECK (attempt > 0);
ALTER TABLE billing_outbox ADD CHECK (attempts >= 0);
ALTER TABLE verification_thresholds ADD CHECK (threshold_bps BETWEEN 0 AND 10000);
ALTER TABLE verification_trigger_rules ADD CHECK (threshold IS NULL OR threshold >= 0);
ALTER TABLE verification_routing_rules ADD CHECK (priority > 0 AND country ~ '^[A-Z]{2}$');
ALTER TABLE verification_cost_ledger ADD CHECK (cost_minor >= 0 AND currency ~ '^[A-Z]{3}$');
ALTER TABLE verification_reporting_days ADD CHECK (active_users >= 0);
ALTER TABLE contact_challenges ADD CHECK (expires_at > issued_at AND attempts BETWEEN 0 AND max_attempts
 AND max_attempts > 0 AND octet_length(target_digest)=32 AND octet_length(proof_digest)=32);
ALTER TABLE member_blocks ADD CHECK (blocked_id <> blocker_id);
ALTER TABLE retention_policies ADD CHECK (ttl_seconds >= 0);
ALTER TABLE trust_risk_signals ADD CHECK (expires_at > observed_at);
ALTER TABLE consent_receipts ADD CHECK (withdrawn_at IS NULL OR withdrawn_at >= granted_at);
CREATE UNIQUE INDEX one_current_consent ON consent_receipts(member_id,purpose) WHERE withdrawn_at IS NULL;
CREATE UNIQUE INDEX one_current_staff_role ON staff_role_assignments(member_id,role) WHERE revoked_at IS NULL;
ALTER TABLE audit_log ADD CHECK (num_nonnulls(actor_id,service)=1);

CREATE FUNCTION guard_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE='55000';
END
$$;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
 FOR EACH STATEMENT EXECUTE FUNCTION guard_append_only();
CREATE TRIGGER credits_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON credit_ledger
 FOR EACH STATEMENT EXECUTE FUNCTION guard_append_only();

CREATE VIEW daily_verification_spend AS
 SELECT (c.incurred_at AT TIME ZONE 'UTC')::date AS day, c.currency, SUM(c.cost_minor) AS total_minor,
 d.active_users, SUM(c.cost_minor) * 1000 / NULLIF(d.active_users,0) AS minor_per_thousand_active_users
 FROM verification_cost_ledger c
 LEFT JOIN verification_reporting_days d ON d.day = (c.incurred_at AT TIME ZONE 'UTC')::date
 GROUP BY (c.incurred_at AT TIME ZONE 'UTC')::date,c.currency,d.active_users;
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE price_catalog ADD CONSTRAINT price_windows_disjoint
 EXCLUDE USING gist (sku WITH =, channel WITH =, country WITH =, currency WITH =,
 tstzrange(effective_from,effective_to,'[)') WITH &&);
ALTER TABLE payment_orders ADD CONSTRAINT order_environment_key UNIQUE (id,environment);
ALTER TABLE payment_attempts ADD CONSTRAINT attempt_order_environment FOREIGN KEY(order_id,environment)
 REFERENCES payment_orders(id,environment);
ALTER TABLE billing_adjustments ADD CONSTRAINT adjustment_order_environment FOREIGN KEY(order_id,environment)
 REFERENCES payment_orders(id,environment);

COMMIT;