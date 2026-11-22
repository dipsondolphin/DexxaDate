-- Proposed production schema. Apply independently to each service-owned database.
-- Identity service database:
CREATE TABLE accounts (id uuid PRIMARY KEY, email text NOT NULL UNIQUE, password_hash text NOT NULL, gender text NOT NULL CHECK(gender IN ('woman','man')), date_of_birth date NOT NULL, verification_state text NOT NULL DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sessions (id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts(id), refresh_digest text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, revoked_at timestamptz);
CREATE INDEX sessions_account_idx ON sessions(account_id);
-- Profile service database; account_id is an external identity, no cross-service FK:
CREATE TABLE profiles (account_id uuid PRIMARY KEY, display_name text NOT NULL, biography text NOT NULL DEFAULT '', city text, intent text, visibility text NOT NULL DEFAULT 'private', version bigint NOT NULL DEFAULT 1);
CREATE INDEX profiles_discovery_idx ON profiles(city,intent) WHERE visibility='discoverable';
-- Relationship service database:
CREATE TABLE connections (id uuid PRIMARY KEY, initiator uuid NOT NULL, recipient uuid NOT NULL, state text NOT NULL CHECK(state IN ('pending','accepted','declined','closed')), started_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(initiator,recipient), CHECK(initiator<>recipient));
CREATE INDEX connections_recipient_idx ON connections(recipient,created_at DESC);
CREATE TABLE messages (id uuid PRIMARY KEY, connection_id uuid NOT NULL REFERENCES connections(id), sender uuid NOT NULL, body_ciphertext bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), idempotency_key text NOT NULL, UNIQUE(sender,idempotency_key));
CREATE INDEX messages_conversation_idx ON messages(connection_id,created_at,id);
CREATE TABLE blocks (actor uuid NOT NULL, subject uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(actor,subject), CHECK(actor<>subject));
-- Each event-producing service owns an independent outbox table:
CREATE TABLE outbox (id uuid PRIMARY KEY, aggregate_id uuid NOT NULL, event_type text NOT NULL, schema_version integer NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz);
CREATE INDEX outbox_pending_idx ON outbox(created_at) WHERE published_at IS NULL;
-- Profile-service extension; optional answers require per-field member sharing:
ALTER TABLE profiles ADD COLUMN details jsonb NOT NULL DEFAULT '{}';
ALTER TABLE profiles ADD COLUMN shared_fields text[] NOT NULL DEFAULT '{}';
-- Identity-service extension; validated at registration, immutable afterward:
ALTER TABLE accounts ADD COLUMN referral_code text;
-- Independent rewards-service database; account IDs are external identifiers:
CREATE TABLE invite_codes (account_id uuid PRIMARY KEY, code text UNIQUE NOT NULL);
CREATE TABLE referrals (invited_id uuid PRIMARY KEY, inviter_id uuid NOT NULL, code text NOT NULL, completion integer NOT NULL DEFAULT 0 CHECK(completion BETWEEN 0 AND 100), qualified_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), checked_at timestamptz, CHECK(invited_id<>inviter_id));
CREATE INDEX referrals_owner_idx ON referrals(inviter_id,created_at);
CREATE TABLE credit_ledger (id uuid PRIMARY KEY, account_id uuid NOT NULL, invited_id uuid UNIQUE NOT NULL, amount integer NOT NULL CHECK(amount=100), reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX credit_ledger_owner_idx ON credit_ledger(account_id,created_at);
-- Independent membership-service database; provider webhooks must own grants:
CREATE TABLE memberships (account_id uuid PRIMARY KEY, plan text NOT NULL CHECK(plan IN ('free','plus','gold','elite')), status text NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE daily_usage (account_id uuid NOT NULL, feature text NOT NULL CHECK(feature IN ('interest','discovery')), usage_day date NOT NULL, reference text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(account_id,feature,usage_day,reference));
CREATE TABLE checkout_intents (id uuid PRIMARY KEY, account_id uuid NOT NULL, plan text NOT NULL, currency text NOT NULL, cycle text NOT NULL, amount_minor_units bigint NOT NULL CHECK(amount_minor_units>=0), provider text NOT NULL, status text NOT NULL DEFAULT 'provider_not_connected', created_at timestamptz NOT NULL DEFAULT now());
