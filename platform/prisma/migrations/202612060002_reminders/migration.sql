-- AlterTable
ALTER TABLE "billing_reminders" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cancelled_at" TIMESTAMPTZ(3),
ADD COLUMN     "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "lease_token" UUID,
ADD COLUMN     "lease_until" TIMESTAMPTZ(3),
ADD COLUMN     "provider_receipt" TEXT;

-- CreateTable
CREATE TABLE "billing_push_devices" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "token_cipher" BYTEA NOT NULL,
    "consented_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "billing_push_devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "billing_push_devices_member_id_environment_revoked_at_idx" ON "billing_push_devices"("member_id", "environment", "revoked_at");

-- CreateIndex
CREATE UNIQUE INDEX "billing_push_devices_environment_token_hash_key" ON "billing_push_devices"("environment", "token_hash");
