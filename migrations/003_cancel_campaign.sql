ALTER TYPE delivery_status ADD VALUE IF NOT EXISTS 'cancelled';
ALTER TABLE campaigns ADD COLUMN cancelled_at timestamptz;
