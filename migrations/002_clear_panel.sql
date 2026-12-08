ALTER TABLE messages ADD COLUMN inbox_cleared_at timestamptz;
ALTER TABLE campaigns ADD COLUMN report_reset_at timestamptz;
CREATE TRIGGER campaigns_update AFTER UPDATE OF report_reset_at ON campaigns
FOR EACH STATEMENT EXECUTE FUNCTION signal_update();
ALTER TABLE campaigns ADD COLUMN delivery_mode text NOT NULL DEFAULT 'sequential'
  CHECK (delivery_mode IN ('sequential','parallel'));
