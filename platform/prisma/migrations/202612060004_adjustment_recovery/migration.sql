ALTER TABLE billing_adjustments ADD COLUMN next_check_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX billing_adjustments_recovery_idx ON billing_adjustments(environment,next_check_at);
