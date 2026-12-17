-- AlterTable
ALTER TABLE "verification_checks" ADD COLUMN     "processing_token" UUID,
ADD COLUMN     "processing_until" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "verification_cost_ledger" ADD COLUMN     "estimated" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "verification_unit_prices" (
    "id" UUID NOT NULL,
    "provider" "VerificationVendor" NOT NULL,
    "check_type" "VerificationCheckType" NOT NULL,
    "cost_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "effective_from" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "verification_unit_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_budgets" (
    "id" UUID NOT NULL,
    "provider" "VerificationVendor" NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "limit_minor" BIGINT NOT NULL,

    CONSTRAINT "verification_budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity_document_proofs" (
    "digest" BYTEA NOT NULL,
    "member_id" UUID NOT NULL,
    "country" CHAR(2) NOT NULL,
    "document_type" TEXT NOT NULL,
    "verified_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "identity_document_proofs_pkey" PRIMARY KEY ("digest")
);

-- CreateIndex
CREATE UNIQUE INDEX "verification_unit_prices_provider_check_type_effective_from_key" ON "verification_unit_prices"("provider", "check_type", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "verification_budgets_provider_currency_starts_at_key" ON "verification_budgets"("provider", "currency", "starts_at");

-- CreateIndex
CREATE INDEX "identity_document_proofs_member_id_idx" ON "identity_document_proofs"("member_id");
ALTER TABLE verification_unit_prices ADD CHECK (cost_minor>=0 AND currency ~ '^[A-Z]{3}$');
ALTER TABLE verification_budgets ADD CHECK (limit_minor>0 AND ends_at>starts_at);
