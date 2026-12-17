-- CreateTable
CREATE TABLE "member_phone_proofs" (
    "member_id" UUID NOT NULL,
    "target_digest" BYTEA NOT NULL,
    "verified_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_phone_proofs_pkey" PRIMARY KEY ("member_id")
);

-- CreateTable
CREATE TABLE "blocked_email_domains" (
    "domain" VARCHAR(253) NOT NULL,
    "reason" VARCHAR(100) NOT NULL,

    CONSTRAINT "blocked_email_domains_pkey" PRIMARY KEY ("domain")
);

-- CreateIndex
CREATE UNIQUE INDEX "member_phone_proofs_target_digest_key" ON "member_phone_proofs"("target_digest");
