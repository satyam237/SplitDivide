-- Recurring group expense rules and reminder preferences shared across devices.
BEGIN;

CREATE TABLE splitdvide_private.recurring_rules (
  id uuid PRIMARY KEY,
  group_id text NOT NULL REFERENCES splitdvide_private.groups (id),
  expense_id text NOT NULL,
  created_by text NOT NULL REFERENCES splitdvide_private.accounts (id),
  interval text NOT NULL CHECK (interval IN ('weekly', 'monthly')),
  next_date date NOT NULL,
  anchor smallint NOT NULL CHECK (anchor BETWEEN 1 AND 31),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX recurring_rules_group ON splitdvide_private.recurring_rules (group_id);
CREATE UNIQUE INDEX recurring_rules_one_active ON splitdvide_private.recurring_rules (group_id, expense_id)
  WHERE active;

CREATE TABLE splitdvide_private.reminder_preferences (
  account_id text PRIMARY KEY REFERENCES splitdvide_private.accounts (id),
  alerts boolean NOT NULL DEFAULT false,
  quiet_start smallint NOT NULL DEFAULT 22 CHECK (quiet_start BETWEEN 0 AND 23),
  quiet_end smallint NOT NULL DEFAULT 7 CHECK (quiet_end BETWEEN 0 AND 23),
  cooldown_minutes integer NOT NULL DEFAULT 720 CHECK (cooldown_minutes BETWEEN 15 AND 10080),
  timezone text NOT NULL DEFAULT 'Asia/Kolkata' CHECK (char_length(timezone) BETWEEN 1 AND 64),
  last_delivered_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE splitdvide_private.reminder_queue (
  id bigserial PRIMARY KEY,
  account_id text NOT NULL REFERENCES splitdvide_private.accounts (id),
  kind text NOT NULL CHECK (kind IN ('loan', 'recurring')),
  ref text NOT NULL,
  due_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivered_at timestamptz,
  UNIQUE (account_id, kind, ref, due_date)
);
CREATE INDEX reminder_queue_account ON splitdvide_private.reminder_queue (account_id, delivered_at);

REVOKE ALL ON TABLE splitdvide_private.recurring_rules, splitdvide_private.reminder_preferences,
  splitdvide_private.reminder_queue FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON splitdvide_private.recurring_rules TO splitdvide_runtime;
GRANT UPDATE (interval, next_date, anchor, active, updated_at) ON splitdvide_private.recurring_rules TO splitdvide_runtime;
GRANT SELECT, INSERT, DELETE ON splitdvide_private.reminder_preferences TO splitdvide_runtime;
GRANT UPDATE (alerts, quiet_start, quiet_end, cooldown_minutes, timezone, last_delivered_at, updated_at)
  ON splitdvide_private.reminder_preferences TO splitdvide_runtime;
GRANT SELECT, INSERT, UPDATE (delivered_at), DELETE ON splitdvide_private.reminder_queue TO splitdvide_runtime;
GRANT USAGE, SELECT ON SEQUENCE splitdvide_private.reminder_queue_id_seq TO splitdvide_runtime;

ALTER TABLE splitdvide_private.recurring_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE splitdvide_private.reminder_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE splitdvide_private.reminder_queue ENABLE ROW LEVEL SECURITY;
CREATE POLICY server_recurring_rules ON splitdvide_private.recurring_rules TO splitdvide_runtime
  USING (true) WITH CHECK (true);
CREATE POLICY server_reminder_preferences ON splitdvide_private.reminder_preferences TO splitdvide_runtime
  USING (true) WITH CHECK (true);
CREATE POLICY server_reminder_queue ON splitdvide_private.reminder_queue TO splitdvide_runtime
  USING (true) WITH CHECK (true);

CREATE FUNCTION splitdvide_private.notify_recurring() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  affected_group text;
  recipient text;
BEGIN
  affected_group := COALESCE(NEW.group_id, OLD.group_id);
  FOR recipient IN SELECT account_id FROM splitdvide_private.members
    WHERE group_id = affected_group AND account_id IS NOT NULL AND removed_at IS NULL
  LOOP
    PERFORM realtime.send('{}'::jsonb, 'ledger_changed', 'splitdvide:ledger:' || recipient, true);
  END LOOP;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION splitdvide_private.notify_recurring() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER recurring_changed AFTER INSERT OR UPDATE OR DELETE ON splitdvide_private.recurring_rules
FOR EACH ROW EXECUTE FUNCTION splitdvide_private.notify_recurring();

COMMIT;
