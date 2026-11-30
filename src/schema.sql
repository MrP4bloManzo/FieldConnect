CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','director')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tickets (
  id BIGSERIAL PRIMARY KEY,
  folio TEXT NOT NULL UNIQUE,
  client TEXT NOT NULL,
  project TEXT NOT NULL,
  site_id TEXT NOT NULL,
  service_type TEXT NOT NULL,
  site_name TEXT NOT NULL,
  region TEXT NOT NULL,
  address TEXT NOT NULL,
  contact_name TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  access_instructions TEXT DEFAULT '',
  scheduled_at TIMESTAMPTZ,
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  scope TEXT NOT NULL,
  activities TEXT DEFAULT '',
  tools TEXT DEFAULT '',
  materials TEXT DEFAULT '',
  prerequisites TEXT DEFAULT '',
  technical_notes TEXT DEFAULT '',
  agreed_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (agreed_amount >= 0),
  travel_expenses NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (travel_expenses >= 0),
  other_expenses NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (other_expenses >= 0),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending','partial','paid','not_applicable')),
  financial_notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','assigned','in_progress','on_hold','completed','cancelled')),
  logistics_status TEXT NOT NULL DEFAULT 'pending' CHECK (logistics_status IN ('pending','in_coordination','ready')),
  created_by BIGINT REFERENCES users(id),
  logistics_owner BIGINT REFERENCES users(id),
  idc_owner BIGINT REFERENCES users(id),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  result TEXT DEFAULT '',
  close_checklist JSONB NOT NULL DEFAULT '[false,false,false,false,false,false]'::jsonb,
  closed_by BIGINT REFERENCES users(id),
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ticket_events (
  id BIGSERIAL PRIMARY KEY,
  ticket_id BIGINT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  actor_id BIGINT REFERENCES users(id),
  event_type TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ticket_notes (
  id BIGSERIAL PRIMARY KEY,
  ticket_id BIGINT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id BIGINT REFERENCES users(id),
  note_type TEXT NOT NULL CHECK (note_type IN ('note','incident','blocker')),
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ticket_evidence (
  id BIGSERIAL PRIMARY KEY,
  ticket_id BIGINT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  added_by BIGINT REFERENCES users(id),
  label TEXT NOT NULL,
  url TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
CREATE INDEX IF NOT EXISTS idx_tickets_logistics_status ON tickets(logistics_status);
CREATE INDEX IF NOT EXISTS idx_tickets_idc_owner ON tickets(idc_owner);
CREATE INDEX IF NOT EXISTS idx_events_ticket ON ticket_events(ticket_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_ticket ON ticket_notes(ticket_id, created_at DESC);

-- Personnel snapshots use an explicit allowlist in the API; never store credentials.
CREATE TABLE IF NOT EXISTS personnel_events (
  id BIGSERIAL PRIMARY KEY,
  actor_id BIGINT REFERENCES users(id),
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('users','employees')),
  target_id BIGINT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created','updated','deactivated','reactivated','password_changed')),
  before_data JSONB,
  after_data JSONB,
  credential_changed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS personnel_events_target ON personnel_events(target_type,target_id,id DESC);
ALTER TABLE personnel_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE ticket_evidence ADD COLUMN IF NOT EXISTS storage_path TEXT;
ALTER TABLE ticket_evidence ADD COLUMN IF NOT EXISTS mime_type TEXT;
ALTER TABLE ticket_evidence ADD COLUMN IF NOT EXISTS file_size INTEGER;
ALTER TABLE ticket_evidence ADD COLUMN IF NOT EXISTS original_name TEXT;

-- In-panel notifications and per-account read state (backend-only).
CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ticket_id BIGINT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('ticket_created','status_changed','due_soon')),
  source_key TEXT NOT NULL,
  scheduled_for TIMESTAMPTZ,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ,
  UNIQUE(user_id,ticket_id,kind,source_key)
);
CREATE INDEX IF NOT EXISTS notifications_user_history ON notifications(user_id,id DESC);
CREATE INDEX IF NOT EXISTS notifications_user_unread ON notifications(user_id,id DESC) WHERE read_at IS NULL;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- Transactional, private invalidations. No ticket or personnel data is broadcast.
CREATE OR REPLACE FUNCTION notify_notification_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.read_at IS NOT DISTINCT FROM OLD.read_at THEN RETURN NULL; END IF;
  IF pg_catalog.to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN
    PERFORM realtime.send('{}'::jsonb,'changed','fieldconnect:notifications:'||NEW.user_id::text,true);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION notify_notification_change() FROM PUBLIC;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgname='notification_live_change' AND tgrelid='notifications'::regclass) THEN
    CREATE TRIGGER notification_live_change AFTER INSERT OR UPDATE OF read_at ON notifications
    FOR EACH ROW EXECUTE FUNCTION notify_notification_change();
  END IF;
END $$;
