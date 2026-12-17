-- CreateTable
CREATE TABLE "store_products" (
    "app_id" TEXT NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "source" "PurchaseSource" NOT NULL,
    "product_id" TEXT NOT NULL,
    "sku" VARCHAR(64) NOT NULL,

    CONSTRAINT "store_products_pkey" PRIMARY KEY ("app_id","environment","source","product_id")
);

-- CreateTable
CREATE TABLE "store_purchases" (
    "id" UUID NOT NULL,
    "app_id" TEXT NOT NULL,
    "member_id" UUID NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "source" "PurchaseSource" NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "sku" VARCHAR(64) NOT NULL,
    "state" TEXT NOT NULL,
    "purchased_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3),

    CONSTRAINT "store_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_customers" (
    "member_id" UUID NOT NULL,
    "environment" "BillingEnvironment" NOT NULL,
    "last_snapshot_at" TIMESTAMPTZ(3),
    "next_check_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_customers_pkey" PRIMARY KEY ("member_id","environment")
);

-- CreateIndex
CREATE INDEX "store_purchases_member_id_environment_idx" ON "store_purchases"("member_id", "environment");

-- CreateIndex
CREATE UNIQUE INDEX "store_purchases_environment_source_transaction_id_key" ON "store_purchases"("environment", "source", "transaction_id");

-- CreateIndex
CREATE INDEX "store_customers_next_check_at_idx" ON "store_customers"("next_check_at");

-- AddForeignKey
ALTER TABLE "store_products" ADD CONSTRAINT "store_products_sku_fkey" FOREIGN KEY ("sku") REFERENCES "products"("sku") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE store_products ADD CHECK (source IN ('APPLE','GOOGLE'));
ALTER TABLE store_purchases ADD CHECK (source IN ('APPLE','GOOGLE') AND state IN ('VERIFIED','REFUNDED','REVIEW'));
