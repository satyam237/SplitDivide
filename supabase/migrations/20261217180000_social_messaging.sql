-- Only the authenticated server may access this schema. The UUID used by friends
-- is deliberately separate from the provider's account and Realtime topic IDs.
BEGIN;

CREATE TABLE splitdvide_private.social_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id text NOT NULL UNIQUE REFERENCES splitdvide_private.accounts (id),
  profile jsonb CHECK (jsonb_typeof(profile) = 'object')
);

CREATE TABLE splitdvide_private.social_devices (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES splitdvide_private.social_profiles (id),
  public_key jsonb NOT NULL CHECK (
    jsonb_typeof(public_key) = 'object' AND
    public_key ?& ARRAY['kty', 'crv', 'x', 'y'] AND
    public_key - ARRAY['kty', 'crv', 'x', 'y'] = '{}'::jsonb AND
    public_key ->> 'kty' = 'EC' AND public_key ->> 'crv' = 'P-256'
  ),
  UNIQUE (owner_id, id)
);

CREATE TABLE splitdvide_private.social_messages (
  sender_id uuid NOT NULL,
  id uuid NOT NULL,
  peer_id uuid NOT NULL REFERENCES splitdvide_private.social_profiles (id),
  sender_device_id uuid NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  copies jsonb NOT NULL CHECK (
    jsonb_typeof(copies) = 'array' AND jsonb_array_length(copies) BETWEEN 2 AND 24
  ),
  PRIMARY KEY (sender_id, id),
  FOREIGN KEY (sender_id, sender_device_id) REFERENCES splitdvide_private.social_devices (owner_id, id),
  CHECK (peer_id <> sender_id)
);

CREATE INDEX social_thread_history ON splitdvide_private.social_messages
  (LEAST(sender_id, peer_id), GREATEST(sender_id, peer_id), sent_at DESC, id DESC, sender_id DESC);

REVOKE ALL ON splitdvide_private.social_profiles, splitdvide_private.social_devices,
  splitdvide_private.social_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON splitdvide_private.social_profiles, splitdvide_private.social_devices,
  splitdvide_private.social_messages TO splitdvide_runtime;
GRANT UPDATE (profile) ON splitdvide_private.social_profiles TO splitdvide_runtime;

-- The runtime's transaction checks the caller and shared group membership.
-- Restrict all other roles even if a future grant exposes a table by accident.
ALTER TABLE splitdvide_private.social_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE splitdvide_private.social_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE splitdvide_private.social_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY server_profiles ON splitdvide_private.social_profiles TO splitdvide_runtime
  USING (true) WITH CHECK (true);
CREATE POLICY server_devices ON splitdvide_private.social_devices TO splitdvide_runtime
  USING (true) WITH CHECK (true);
CREATE POLICY server_messages ON splitdvide_private.social_messages TO splitdvide_runtime
  USING (true) WITH CHECK (true);

COMMIT;
