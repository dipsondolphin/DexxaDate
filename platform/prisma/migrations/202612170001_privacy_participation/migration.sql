-- New-platform participation in the existing account export and erasure workflow.
-- Snapshots hold only AES-256-GCM sealed pages keyed by the coordinator's per-job key.
CREATE TABLE "privacy_export_snapshots" (
    "job" UUID NOT NULL,
    "account" UUID NOT NULL,
    "expires_at" BIGINT NOT NULL,
    "summary" JSONB NOT NULL,
    CONSTRAINT "privacy_export_snapshots_pkey" PRIMARY KEY ("job")
);
CREATE INDEX "privacy_export_snapshots_expiry" ON "privacy_export_snapshots"("expires_at");

CREATE TABLE "privacy_export_pages" (
    "job" UUID NOT NULL,
    "page" INTEGER NOT NULL,
    "payload" BYTEA NOT NULL,
    "hash" CHAR(64) NOT NULL,
    "bytes" INTEGER NOT NULL,
    "records" INTEGER NOT NULL,
    CONSTRAINT "privacy_export_pages_pkey" PRIMARY KEY ("job","page"),
    CONSTRAINT "privacy_export_pages_job_fkey" FOREIGN KEY ("job") REFERENCES "privacy_export_snapshots"("job") ON DELETE CASCADE
);
ALTER TABLE privacy_export_pages ADD CHECK (page >= 0 AND bytes >= 0 AND records >= 0);

-- Opaque technical denylist: the same fingerprint the account coordinator records.
CREATE TABLE "privacy_erasure_fence" (
    "account_hash" CHAR(64) NOT NULL,
    "job_id" UUID NOT NULL,
    "erased_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "privacy_erasure_fence_pkey" PRIMARY KEY ("account_hash")
);
CREATE UNIQUE INDEX "privacy_erasure_fence_job_key" ON "privacy_erasure_fence"("job_id");

CREATE FUNCTION privacy_account_fingerprint(account TEXT) RETURNS CHAR(64) LANGUAGE sql IMMUTABLE AS $$
 SELECT encode(sha256(convert_to('solace-account-erasure-v1:' || account, 'UTF8')), 'hex')
$$;

-- Reject writes that would recreate data for an erased account (late webhooks, retries, restores).
CREATE FUNCTION privacy_fence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 row_data JSONB := to_jsonb(NEW);
 column_name TEXT;
 value TEXT;
BEGIN
 FOREACH column_name IN ARRAY TG_ARGV LOOP
  value := row_data ->> column_name;
  IF value IS NOT NULL AND EXISTS (SELECT 1 FROM privacy_erasure_fence WHERE account_hash = privacy_account_fingerprint(value)) THEN
   RAISE EXCEPTION 'erased_account_write_denied' USING ERRCODE = '55000';
  END IF;
 END LOOP;
 RETURN NEW;
END
$$;

CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON payment_orders FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON entitlements FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON billing_authorizations FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON virtual_accounts FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON credit_ledger FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON billing_reminders FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON billing_push_devices FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON store_purchases FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON store_customers FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON member_verification FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON verification_checks FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON contact_challenges FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON consent_receipts FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON staff_role_assignments FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id','granted_by');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON trust_risk_signals FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON trust_review_cases FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id','reporter_id','assigned_to');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON member_blocks FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('blocker_id','blocked_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON visibility_restrictions FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id','created_by');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON member_phone_proofs FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');
CREATE TRIGGER privacy_fence BEFORE INSERT OR UPDATE ON identity_document_proofs FOR EACH ROW EXECUTE FUNCTION privacy_fence_guard('member_id');

-- Financial credits and the access audit stay append-only. The single permitted change is
-- replacing an erased member's identifier with the erasure job's pseudonym, inside the erasure transaction.
DROP TRIGGER credits_append_only ON credit_ledger;
DROP TRIGGER audit_append_only ON audit_log;
CREATE TRIGGER credits_append_only BEFORE DELETE OR TRUNCATE ON credit_ledger
 FOR EACH STATEMENT EXECUTE FUNCTION guard_append_only();
CREATE TRIGGER audit_append_only BEFORE DELETE OR TRUNCATE ON audit_log
 FOR EACH STATEMENT EXECUTE FUNCTION guard_append_only();

CREATE FUNCTION guard_erasure_pseudonym() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 before_row JSONB := to_jsonb(OLD);
 after_row JSONB := to_jsonb(NEW);
 column_name TEXT;
BEGIN
 IF coalesce(current_setting('solace.privacy_erasure', true), '') <> 'on' THEN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
 END IF;
 FOREACH column_name IN ARRAY TG_ARGV LOOP
  IF (before_row ->> column_name) IS DISTINCT FROM (after_row ->> column_name)
     AND (after_row ->> column_name) IS DISTINCT FROM current_setting('solace.privacy_pseudonym', true) THEN
   RAISE EXCEPTION '% pseudonym mismatch', TG_TABLE_NAME USING ERRCODE = '55000';
  END IF;
  before_row := before_row - column_name;
  after_row := after_row - column_name;
 END LOOP;
 IF before_row IS DISTINCT FROM after_row THEN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
 END IF;
 RETURN NEW;
END
$$;
CREATE TRIGGER credits_pseudonymize_only BEFORE UPDATE ON credit_ledger
 FOR EACH ROW EXECUTE FUNCTION guard_erasure_pseudonym('member_id');
CREATE TRIGGER audit_pseudonymize_only BEFORE UPDATE ON audit_log
 FOR EACH ROW EXECUTE FUNCTION guard_erasure_pseudonym('actor_id','target_id');
