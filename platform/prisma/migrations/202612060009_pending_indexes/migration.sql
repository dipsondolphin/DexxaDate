CREATE INDEX verification_resources_pending ON verification_resources(purge_after) WHERE deleted_at IS NULL;
CREATE INDEX trust_webhooks_pending ON trust_provider_webhooks(received_at,lease_until) WHERE processed_at IS NULL;
CREATE INDEX trust_cost_environment_window ON verification_cost_ledger(environment,provider,currency,incurred_at);
CREATE INDEX checks_member_type_created ON verification_checks(member_id,check_type,created_at);
