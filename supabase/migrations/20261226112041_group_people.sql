BEGIN;

ALTER TABLE splitdvide_private.groups ADD COLUMN members_can_add boolean NOT NULL DEFAULT false;
GRANT UPDATE (members_can_add) ON splitdvide_private.groups TO splitdvide_runtime;
-- A delegated member may only manage links for new slots they created.
ALTER TABLE splitdvide_private.members ADD COLUMN added_by text;
ALTER TABLE splitdvide_private.invites ADD COLUMN delegated_by text;
GRANT UPDATE (delegated_by) ON splitdvide_private.invites TO splitdvide_runtime;

-- Accounts that joined before social profiles existed also need an opaque ID.
INSERT INTO splitdvide_private.social_profiles (account_id)
  SELECT DISTINCT account_id FROM splitdvide_private.members WHERE account_id IS NOT NULL AND removed_at IS NULL
  ON CONFLICT (account_id) DO NOTHING;

-- Directory invitations reserve capacity, not a ledger identity or a share of a bill.
CREATE TABLE splitdvide_private.group_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id text NOT NULL,
  inviter text NOT NULL,
  recipient text NOT NULL REFERENCES splitdvide_private.accounts(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 36),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '7 days'),
  FOREIGN KEY (group_id, inviter) REFERENCES splitdvide_private.members(group_id, id) ON DELETE CASCADE,
  UNIQUE (group_id, recipient)
);
CREATE INDEX group_invitations_recipient ON splitdvide_private.group_invitations (recipient, expires_at);

CREATE TABLE splitdvide_private.friend_requests (
  sender text NOT NULL REFERENCES splitdvide_private.accounts(id) ON DELETE CASCADE,
  recipient text NOT NULL REFERENCES splitdvide_private.accounts(id) ON DELETE CASCADE,
  CHECK (sender <> recipient),
  PRIMARY KEY (sender, recipient)
);
CREATE INDEX friend_requests_recipient ON splitdvide_private.friend_requests (recipient);

REVOKE ALL ON splitdvide_private.group_invitations, splitdvide_private.friend_requests
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON splitdvide_private.group_invitations, splitdvide_private.friend_requests
  TO splitdvide_runtime;
ALTER TABLE splitdvide_private.group_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE splitdvide_private.friend_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY server_group_invitations ON splitdvide_private.group_invitations TO splitdvide_runtime
  USING (true) WITH CHECK (true);
CREATE POLICY server_friend_requests ON splitdvide_private.friend_requests TO splitdvide_runtime
  USING (true) WITH CHECK (true);

-- Like ledger_revision, emit an empty hint, never an identity or ledger content.
-- Only the trigger owner may call realtime.send, not the runtime role.
CREATE FUNCTION splitdvide_private.notify_invitee() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM realtime.send('{}'::jsonb, 'ledger_changed',
    'splitdvide:ledger:' || COALESCE(NEW.recipient, OLD.recipient), true);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION splitdvide_private.notify_invitee() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER group_invitee AFTER INSERT OR DELETE ON splitdvide_private.group_invitations
FOR EACH ROW EXECUTE FUNCTION splitdvide_private.notify_invitee();

COMMIT;
