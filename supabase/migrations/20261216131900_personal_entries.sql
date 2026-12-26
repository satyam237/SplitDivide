-- Private per-account records for money lent and money owed outside groups.
-- Rows are never visible to any other account; the runtime login is the only writer.
BEGIN;

CREATE TABLE splitdvide_private.personal_entries (
  account_id text NOT NULL REFERENCES splitdvide_private.accounts (id),
  id text NOT NULL,
  entry jsonb NOT NULL CHECK (jsonb_typeof(entry) = 'object'),
  PRIMARY KEY (account_id, id)
);
REVOKE ALL ON TABLE splitdvide_private.personal_entries FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON splitdvide_private.personal_entries TO splitdvide_runtime;
GRANT UPDATE (entry) ON splitdvide_private.personal_entries TO splitdvide_runtime;

-- Notify only the owning account's signed-in devices after commit.
CREATE FUNCTION splitdvide_private.notify_personal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM realtime.send('{}'::jsonb, 'ledger_changed',
    'splitdvide:ledger:' || COALESCE(NEW.account_id, OLD.account_id), true);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION splitdvide_private.notify_personal() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER personal_changed AFTER INSERT OR UPDATE OR DELETE ON splitdvide_private.personal_entries
FOR EACH ROW EXECUTE FUNCTION splitdvide_private.notify_personal();

COMMIT;
