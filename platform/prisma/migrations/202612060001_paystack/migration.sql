-- AlterTable
ALTER TABLE "payment_orders" ADD COLUMN     "email_cipher" BYTEA,
ADD COLUMN     "entitlement_id" UUID,
ADD COLUMN     "method" TEXT NOT NULL DEFAULT 'card',
ADD COLUMN     "plan_code" TEXT;

-- AlterTable
ALTER TABLE "payment_attempts" ADD COLUMN     "checkout_cipher" BYTEA;

-- AlterTable
ALTER TABLE "entitlements" ADD COLUMN     "authorization_id" UUID,
ADD COLUMN     "customer_code" TEXT;

-- AlterTable
ALTER TABLE "billing_adjustments" ADD COLUMN     "request_key" TEXT;

-- CreateTable
CREATE TABLE "provider_plans" (
    "price_id" UUID NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "source" "PurchaseSource" NOT NULL,
    "plan_code" TEXT NOT NULL,

    CONSTRAINT "provider_plans_pkey" PRIMARY KEY ("price_id","environment","source")
);

-- CreateTable
CREATE TABLE "billing_cycles" (
    "id" UUID NOT NULL,
    "entitlement_id" UUID NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "invoice_code" TEXT NOT NULL,
    "cycle_start" TIMESTAMPTZ(3) NOT NULL,
    "cycle_end" TIMESTAMPTZ(3) NOT NULL,
    "paid_reference" TEXT,
    "status" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,

    CONSTRAINT "billing_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_reminders" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "entitlement_id" UUID NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "channel" TEXT NOT NULL,
    "message_type" TEXT NOT NULL,
    "effect_key" TEXT NOT NULL,
    "delivered_at" TIMESTAMPTZ(3),

    CONSTRAINT "billing_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "provider_plans_environment_source_plan_code_idx" ON "provider_plans"("environment", "source", "plan_code");

-- CreateIndex
CREATE UNIQUE INDEX "billing_cycles_entitlement_id_invoice_code_key" ON "billing_cycles"("entitlement_id", "invoice_code");

-- CreateIndex
CREATE UNIQUE INDEX "billing_cycles_entitlement_id_cycle_start_key" ON "billing_cycles"("entitlement_id", "cycle_start");

-- CreateIndex
CREATE UNIQUE INDEX "billing_cycles_environment_paid_reference_key" ON "billing_cycles"("environment", "paid_reference");

-- CreateIndex
CREATE UNIQUE INDEX "billing_reminders_effect_key_key" ON "billing_reminders"("effect_key");

-- CreateIndex
CREATE INDEX "billing_reminders_delivered_at_due_at_idx" ON "billing_reminders"("delivered_at", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "entitlements_authorization_id_key" ON "entitlements"("authorization_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_adjustments_environment_order_id_request_key_key" ON "billing_adjustments"("environment", "order_id", "request_key");

-- AddForeignKey
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_entitlement_id_fkey" FOREIGN KEY ("entitlement_id") REFERENCES "entitlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entitlements" ADD CONSTRAINT "entitlements_authorization_id_fkey" FOREIGN KEY ("authorization_id") REFERENCES "billing_authorizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_plans" ADD CONSTRAINT "provider_plans_price_id_fkey" FOREIGN KEY ("price_id") REFERENCES "price_catalog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_cycles" ADD CONSTRAINT "billing_cycles_entitlement_id_fkey" FOREIGN KEY ("entitlement_id") REFERENCES "entitlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_reminders" ADD CONSTRAINT "billing_reminders_entitlement_id_fkey" FOREIGN KEY ("entitlement_id") REFERENCES "entitlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE payment_attempts ADD COLUMN provider_transaction_id TEXT;
CREATE UNIQUE INDEX attempt_transaction_id ON payment_attempts(environment,source,provider_transaction_id);
