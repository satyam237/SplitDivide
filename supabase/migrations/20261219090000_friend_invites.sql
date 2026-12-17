-- Direct friend connections created from a private, single-use referral link.
BEGIN;

CREATE TABLE splitdvide_private.friend_invites (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  inviter_id text NOT NULL REFERENCES splitdvide_private.accounts (id),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX friend_invites_inviter ON splitdvide_private.friend_invites (inviter_id);

CREATE TABLE splitdvide_private.friendships (
  account_a text NOT NULL REFERENCES splitdvide_private.accounts (id),
  account_b text NOT NULL REFERENCES splitdvide_private.accounts (id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (account_a < account_b),
  PRIMARY KEY (account_a, account_b)
);
CREATE INDEX friendships_b ON splitdvide_private.friendships (account_b);

REVOKE ALL ON TABLE splitdvide_private.friend_invites, splitdvide_private.friendships
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON splitdvide_private.friend_invites, splitdvide_private.friendships
  TO splitdvide_runtime;
GRANT UPDATE ON splitdvide_private.friend_invites TO splitdvide_runtime;

ALTER TABLE splitdvide_private.friend_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE splitdvide_private.friendships ENABLE ROW LEVEL SECURITY;
CREATE POLICY server_friend_invites ON splitdvide_private.friend_invites TO splitdvide_runtime
  USING (true) WITH CHECK (true);
CREATE POLICY server_friendships ON splitdvide_private.friendships TO splitdvide_runtime
  USING (true) WITH CHECK (true);

COMMIT;
