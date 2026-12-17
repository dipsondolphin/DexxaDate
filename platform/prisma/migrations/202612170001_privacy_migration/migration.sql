CREATE TABLE platform_erasure_fences(member_id uuid PRIMARY KEY,job_id uuid UNIQUE NOT NULL,erased_at timestamptz(3) NOT NULL DEFAULT now());
CREATE TABLE platform_privacy_snapshots(job_id uuid PRIMARY KEY,member_id uuid NOT NULL,key_hash char(64) NOT NULL,expires_at timestamptz(3) NOT NULL,summary jsonb NOT NULL,pages jsonb NOT NULL);
CREATE INDEX platform_privacy_snapshots_expiry ON platform_privacy_snapshots(expires_at);
CREATE TABLE legacy_membership_grants(member_id uuid PRIMARY KEY,batch_id uuid NOT NULL,source_hash char(64) NOT NULL,plan text NOT NULL CHECK(plan IN ('free','plus','gold','elite')),status text NOT NULL CHECK(status IN ('active','inactive','expired')),expires_at timestamptz(3) NOT NULL,imported_at timestamptz(3) NOT NULL DEFAULT now());
CREATE TABLE legacy_referral_credits(source_id uuid PRIMARY KEY,member_id uuid NOT NULL,batch_id uuid NOT NULL,amount integer NOT NULL CHECK(amount IN (100,-100)),reversal_of uuid UNIQUE,held boolean NOT NULL DEFAULT false,reason text NOT NULL,source_hash char(64) NOT NULL,recorded_at timestamptz(3) NOT NULL);
CREATE INDEX legacy_referral_credits_owner ON legacy_referral_credits(member_id);
CREATE TABLE legacy_migration_receipts(batch_id uuid PRIMARY KEY,manifest_hash char(64) NOT NULL,memberships integer NOT NULL,movements integer NOT NULL,points bigint NOT NULL,imported_at timestamptz(3) NOT NULL DEFAULT now());

-- All member-owned writes serialize with erasure, including delayed workers.
CREATE FUNCTION platform_privacy_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner uuid; field text;
BEGIN
 FOREACH field IN ARRAY TG_ARGV LOOP
  owner := nullif(to_jsonb(NEW)->>field,'')::uuid;
  IF owner IS NOT NULL THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('platform-privacy:'||owner::text,0));
   IF EXISTS(SELECT 1 FROM platform_erasure_fences WHERE member_id=owner) THEN
    RAISE EXCEPTION 'erased_account_write_denied' USING ERRCODE='23514';
   END IF;
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
DO $$ DECLARE item record; args text; BEGIN
 FOR item IN SELECT table_name,string_agg(quote_literal(column_name),', ' ORDER BY column_name) arguments
  FROM information_schema.columns WHERE table_schema='public'
  AND column_name IN ('member_id','actor_id','reporter_id','blocker_id','blocked_id','granted_by','created_by','assigned_to','reviewed_by')
  AND table_name NOT IN ('platform_erasure_fences') GROUP BY table_name
 LOOP EXECUTE format('CREATE TRIGGER privacy_write_fence BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION platform_privacy_write_guard(%s)',item.table_name,item.arguments); END LOOP;
END $$;

CREATE FUNCTION platform_privacy_check_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner uuid;
BEGIN
 SELECT member_id INTO owner FROM verification_checks WHERE id=NEW.check_id;
 IF owner IS NULL THEN RAISE EXCEPTION 'verification_owner_unavailable' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('platform-privacy:'||owner::text,0));
 IF EXISTS(SELECT 1 FROM platform_erasure_fences WHERE member_id=owner) THEN RAISE EXCEPTION 'erased_account_write_denied' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER privacy_check_fence BEFORE INSERT OR UPDATE ON verification_resources FOR EACH ROW EXECUTE FUNCTION platform_privacy_check_guard();
CREATE TRIGGER privacy_check_fence BEFORE INSERT OR UPDATE ON trust_provider_webhooks FOR EACH ROW EXECUTE FUNCTION platform_privacy_check_guard();
-- Cost reservations can precede the check row; they contain no member identifiers.

-- Append-only financial/audit history permits only identity unlinking during the
-- private erasure transaction. Ordinary callers still cannot edit or delete it.
DROP TRIGGER audit_append_only ON audit_log;
DROP TRIGGER credits_append_only ON credit_ledger;
CREATE FUNCTION privacy_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND current_setting('solace.erasure_member',true) IS NOT NULL THEN
  IF TG_TABLE_NAME IN ('credit_ledger','legacy_referral_credits') AND (to_jsonb(OLD)->>'member_id')=current_setting('solace.erasure_member',true)
   AND (to_jsonb(NEW)->>'member_id')=current_setting('solace.erasure_pseudonym',true)
   AND (to_jsonb(NEW)-'member_id')=(to_jsonb(OLD)-'member_id') THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='audit_log' AND ((to_jsonb(OLD)->>'actor_id')=current_setting('solace.erasure_member',true) OR (to_jsonb(OLD)->>'target_id')=current_setting('solace.erasure_member',true))
   AND (to_jsonb(NEW)-'actor_id'-'target_id')=(to_jsonb(OLD)-'actor_id'-'target_id') THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION '% is append-only',TG_TABLE_NAME USING ERRCODE='55000';
END $$;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION privacy_history_guard();
CREATE TRIGGER credits_append_only BEFORE UPDATE OR DELETE ON credit_ledger FOR EACH ROW EXECUTE FUNCTION privacy_history_guard();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION guard_append_only();
CREATE TRIGGER credits_no_truncate BEFORE TRUNCATE ON credit_ledger FOR EACH STATEMENT EXECUTE FUNCTION guard_append_only();
CREATE TRIGGER imported_points_append_only BEFORE UPDATE OR DELETE ON legacy_referral_credits FOR EACH ROW EXECUTE FUNCTION privacy_history_guard();
CREATE TRIGGER imported_points_no_truncate BEFORE TRUNCATE ON legacy_referral_credits FOR EACH STATEMENT EXECUTE FUNCTION guard_append_only();
CREATE TRIGGER erasure_fences_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON platform_erasure_fences FOR EACH STATEMENT EXECUTE FUNCTION guard_append_only();
CREATE TRIGGER import_receipts_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON legacy_migration_receipts FOR EACH STATEMENT EXECUTE FUNCTION guard_append_only();
