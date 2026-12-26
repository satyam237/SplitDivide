-- Receipts and bills attached to group expenses. Bytes stay in the private
-- schema; the ledger snapshot carries metadata only so hints and replays stay small.
BEGIN;

CREATE TABLE splitdvide_private.attachments (
  id text PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9-]{1,64}$'),
  group_id text NOT NULL REFERENCES splitdvide_private.groups (id),
  entry_id text,
  uploaded_by text NOT NULL REFERENCES splitdvide_private.accounts (id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf')),
  size integer NOT NULL CHECK (size BETWEEN 1 AND 5000000),
  bytes bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (octet_length(bytes) = size)
);
CREATE INDEX attachments_group_entry ON splitdvide_private.attachments (group_id, entry_id);

REVOKE ALL ON TABLE splitdvide_private.attachments FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON splitdvide_private.attachments TO splitdvide_runtime;
GRANT UPDATE (entry_id) ON splitdvide_private.attachments TO splitdvide_runtime;

COMMIT;
