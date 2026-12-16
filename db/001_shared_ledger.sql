BEGIN;

CREATE SCHEMA splitdvide_private;
REVOKE ALL ON SCHEMA splitdvide_private FROM PUBLIC;

CREATE TABLE splitdvide_private.accounts (
  id text PRIMARY KEY CHECK (char_length(id) BETWEEN 1 AND 255),
  profile text NOT NULL CHECK (char_length(profile) BETWEEN 1 AND 36)
);

CREATE TABLE splitdvide_private.groups (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  theme text NOT NULL CHECK (theme IN ('trip', 'home', 'food', 'other')),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE splitdvide_private.members (
  group_id text NOT NULL REFERENCES splitdvide_private.groups (id),
  id text NOT NULL,
  account_id text REFERENCES splitdvide_private.accounts (id),
  role text NOT NULL CHECK (role IN ('owner', 'member')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 36),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 49),
  CHECK (role <> 'owner' OR account_id IS NOT NULL),
  PRIMARY KEY (group_id, id),
  UNIQUE (group_id, position)
);
CREATE UNIQUE INDEX members_one_slot_per_account ON splitdvide_private.members (account_id, group_id)
  WHERE account_id IS NOT NULL;
CREATE UNIQUE INDEX members_one_owner ON splitdvide_private.members (group_id) WHERE role = 'owner';

CREATE TABLE splitdvide_private.entries (
  group_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  entry jsonb NOT NULL CHECK (jsonb_typeof(entry) = 'object'),
  id text GENERATED ALWAYS AS (entry ->> 'id') STORED NOT NULL,
  creator_id text GENERATED ALWAYS AS (entry ->> 'creatorId') STORED NOT NULL,
  PRIMARY KEY (group_id, revision),
  UNIQUE (group_id, id),
  FOREIGN KEY (group_id, creator_id) REFERENCES splitdvide_private.members (group_id, id)
);

CREATE TABLE splitdvide_private.operations (
  actor_id text NOT NULL REFERENCES splitdvide_private.accounts (id),
  operation_id uuid NOT NULL,
  payload jsonb NOT NULL,
  response jsonb NOT NULL,
  committed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (actor_id, operation_id)
);

CREATE TABLE splitdvide_private.invites (
  group_id text NOT NULL,
  member_id text NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (group_id, member_id),
  FOREIGN KEY (group_id, member_id) REFERENCES splitdvide_private.members (group_id, id)
);

REVOKE ALL ON ALL TABLES IN SCHEMA splitdvide_private FROM PUBLIC;

COMMIT;
