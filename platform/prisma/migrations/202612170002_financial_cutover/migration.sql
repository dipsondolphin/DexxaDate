CREATE TABLE referral_point_states(award_id uuid PRIMARY KEY REFERENCES legacy_referral_credits(source_id),member_id uuid NOT NULL,revision bigint NOT NULL CHECK(revision>0),held boolean NOT NULL);
CREATE INDEX referral_point_states_member_id_idx ON referral_point_states(member_id);
CREATE TRIGGER privacy_write_fence BEFORE INSERT OR UPDATE ON referral_point_states FOR EACH ROW EXECUTE FUNCTION platform_privacy_write_guard('member_id');
CREATE TABLE identity_cleanup_receipts(check_id uuid PRIMARY KEY REFERENCES verification_checks(id) ON DELETE CASCADE,binding char(64) NOT NULL,evidence_hash char(64) NOT NULL,source text NOT NULL CHECK(source IN ('provider_webhook','operator_review')),confirmed_at timestamptz(3) NOT NULL DEFAULT now());
CREATE TRIGGER privacy_check_fence BEFORE INSERT OR UPDATE ON identity_cleanup_receipts FOR EACH ROW EXECUTE FUNCTION platform_privacy_check_guard();
INSERT INTO platform_features(key,enabled) VALUES ('legacy_financial_cutover',false) ON CONFLICT DO NOTHING;
