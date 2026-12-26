-- Requires Supabase Realtime (private Broadcast) and the shared ledger migration.

-- Realtime owns this table. Assert RLS instead of trying to alter the table.
DO $$ BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = 'realtime.messages'::regclass) THEN
    RAISE EXCEPTION 'Realtime authorization requires row-level security on realtime.messages';
  END IF;
END $$;

-- The server verifies the bearer with Auth first. This narrow runtime-only lookup
-- also rejects signed tokens from sessions deleted at sign-out (or past not_after).
CREATE FUNCTION splitdvide_private.active_session(account uuid, session_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = $2 AND s.user_id = $1
    AND (s.not_after IS NULL OR s.not_after > statement_timestamp()));
$$;
REVOKE ALL ON FUNCTION splitdvide_private.active_session(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Policy-only helper. Authenticated has EXECUTE for the bound policy expression,
-- not USAGE on this schema. It can check only its own signed JWT, not arbitrary sessions.
CREATE FUNCTION splitdvide_private.realtime_session() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN auth.uid() IS NOT NULL AND COALESCE(auth.jwt()->>'is_anonymous', 'false') = 'false'
    AND (auth.jwt()->>'session_id') ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    THEN splitdvide_private.active_session(auth.uid(), (auth.jwt()->>'session_id')::uuid)
    ELSE false END;
$$;
REVOKE ALL ON FUNCTION splitdvide_private.realtime_session() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION splitdvide_private.realtime_session() TO authenticated;

-- One private inbox per authenticated account. No access to the private ledger
-- schema is needed by browser roles. Do not grant clients permission to publish.
CREATE POLICY splitdvide_receive ON realtime.messages FOR SELECT TO authenticated
USING (
  extension = 'broadcast'
  AND (SELECT realtime.topic()) = 'splitdvide:ledger:' || (SELECT auth.uid())::text
);

-- Protect this namespace even if another feature grants broad channel access.
CREATE POLICY splitdvide_isolate_anon ON realtime.messages AS RESTRICTIVE FOR SELECT TO anon
USING (COALESCE((SELECT realtime.topic()), '') NOT LIKE 'splitdvide:ledger:%'
  AND COALESCE(topic, '') NOT LIKE 'splitdvide:ledger:%');
CREATE POLICY splitdvide_isolate ON realtime.messages AS RESTRICTIVE FOR SELECT TO authenticated
USING (
  (COALESCE((SELECT realtime.topic()), '') NOT LIKE 'splitdvide:ledger:%'
    AND COALESCE(topic, '') NOT LIKE 'splitdvide:ledger:%')
  OR (extension = 'broadcast' AND (SELECT splitdvide_private.realtime_session())
    AND (SELECT realtime.topic()) = 'splitdvide:ledger:' || (SELECT auth.uid())::text
    AND (topic IS NULL OR topic = (SELECT realtime.topic())))
);
CREATE POLICY splitdvide_no_client_send ON realtime.messages AS RESTRICTIVE FOR INSERT TO anon, authenticated
WITH CHECK (COALESCE((SELECT realtime.topic()), '') NOT LIKE 'splitdvide:ledger:%'
  AND COALESCE(topic, '') NOT LIKE 'splitdvide:ledger:%');

-- The runtime login cannot write directly to realtime.messages. This private
-- trigger needs the migration owner's permission to call realtime.send. WAL
-- delivers only after commit; never send ledger rows or invitation tokens.
CREATE FUNCTION splitdvide_private.notify_ledger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  affected_group text;
  recipient text;
BEGIN
  IF TG_TABLE_NAME = 'accounts' THEN
    -- A profile change matters even if no slot changed (or no group exists yet).
    PERFORM realtime.send('{}'::jsonb, 'ledger_changed', 'splitdvide:ledger:' || NEW.id, true);
    RETURN NULL;
  ELSIF TG_TABLE_NAME = 'groups' THEN
    affected_group := NEW.id;
  ELSE
    affected_group := NEW.group_id;
  END IF;
  FOR recipient IN SELECT account_id FROM splitdvide_private.members
    WHERE group_id = affected_group AND account_id IS NOT NULL
  LOOP
    PERFORM realtime.send('{}'::jsonb, 'ledger_changed', 'splitdvide:ledger:' || recipient, true);
  END LOOP;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION splitdvide_private.notify_ledger() FROM PUBLIC, anon, authenticated;

-- Expense, repayment, slot addition and invite transactions advance revision.
CREATE TRIGGER ledger_revision AFTER UPDATE OF revision ON splitdvide_private.groups
FOR EACH ROW WHEN (OLD.revision IS DISTINCT FROM NEW.revision)
EXECUTE FUNCTION splitdvide_private.notify_ledger();
CREATE TRIGGER ledger_created AFTER INSERT ON splitdvide_private.members
FOR EACH ROW WHEN (NEW.role = 'owner') EXECUTE FUNCTION splitdvide_private.notify_ledger();
CREATE TRIGGER ledger_member_name AFTER UPDATE OF name ON splitdvide_private.members
FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name) EXECUTE FUNCTION splitdvide_private.notify_ledger();
CREATE TRIGGER ledger_profile AFTER UPDATE OF profile ON splitdvide_private.accounts
FOR EACH ROW WHEN (OLD.profile IS DISTINCT FROM NEW.profile) EXECUTE FUNCTION splitdvide_private.notify_ledger();
