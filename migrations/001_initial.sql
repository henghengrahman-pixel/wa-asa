CREATE TABLE admins (
  id text PRIMARY KEY, password text NOT NULL, theme text NOT NULL DEFAULT 'dark'
);
CREATE TABLE sessions (
  token text PRIMARY KEY, admin_id text NOT NULL REFERENCES admins ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_admin ON sessions(admin_id);
CREATE TABLE login_limits (bucket text PRIMARY KEY, attempts integer NOT NULL, until_at timestamptz NOT NULL);
CREATE TABLE contacts (
  phone text PRIMARY KEY, name text NOT NULL, consent_at timestamptz, opted_out_at timestamptz,
  deleted_at timestamptz, consent_note text NOT NULL DEFAULT ''
);
CREATE TABLE templates (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, body text NOT NULL);
CREATE TABLE campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, scheduled_at timestamptz NOT NULL,
  admin_id text NOT NULL REFERENCES admins, request_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(admin_id, request_id)
);
CREATE TYPE delivery_status AS ENUM ('queued','sending','sent','delivered','read','invalid','failed','review');
CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), phone text NOT NULL, direction text NOT NULL CHECK (direction IN ('in','out')),
  campaign_id uuid REFERENCES campaigns, template_name text, recipient_name text, body text NOT NULL,
  status delivery_status NOT NULL, error text, wa_id text UNIQUE, admin_id text REFERENCES admins, request_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), attempted_at timestamptz, sent_at timestamptz,
  seen boolean NOT NULL DEFAULT false, UNIQUE(campaign_id, phone), UNIQUE(admin_id, request_id)
);
CREATE INDEX messages_queue ON messages(created_at) WHERE status='queued';
CREATE INDEX messages_phone ON messages(phone,created_at DESC,id);
CREATE INDEX messages_campaign ON messages(campaign_id,status);
CREATE TABLE receipts (wa_id text PRIMARY KEY, ack integer NOT NULL);
CREATE TABLE connection (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton), state text NOT NULL DEFAULT 'offline',
  heartbeat timestamptz, qr text, pair_code text, expires_at timestamptz,
  command text, command_phone text, revision bigint NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT true, detail text
);
INSERT INTO connection DEFAULT VALUES;
CREATE TABLE updates (singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), revision bigint NOT NULL DEFAULT 0);
INSERT INTO updates DEFAULT VALUES;
CREATE FUNCTION signal_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE updates SET revision=revision+1;
  RETURN NULL;
END $$;
CREATE TRIGGER messages_update AFTER INSERT OR UPDATE OR DELETE ON messages FOR EACH STATEMENT EXECUTE FUNCTION signal_update();
