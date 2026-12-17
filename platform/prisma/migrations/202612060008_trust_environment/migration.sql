ALTER TABLE member_verification ADD COLUMN environment "BillingEnvironment" NOT NULL DEFAULT 'SANDBOX';
ALTER TABLE verification_checks ADD COLUMN environment "BillingEnvironment" NOT NULL DEFAULT 'SANDBOX';
ALTER TABLE verification_cost_ledger ADD COLUMN environment "BillingEnvironment" NOT NULL DEFAULT 'SANDBOX';
ALTER TABLE verification_budgets ADD COLUMN environment "BillingEnvironment" NOT NULL DEFAULT 'SANDBOX';
CREATE TABLE trust_provider_webhooks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),provider "VerificationVendor" NOT NULL,
 digest char(64) NOT NULL UNIQUE,check_id uuid NOT NULL,evidence jsonb NOT NULL,
 received_at timestamptz(3) NOT NULL DEFAULT now(),processed_at timestamptz(3),
 attempts integer NOT NULL DEFAULT 0,lease_until timestamptz(3)
);
CREATE INDEX trust_provider_webhooks_pending ON trust_provider_webhooks(processed_at,received_at);
