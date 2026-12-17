-- Multi-currency groups, split payments, receipt items and member archiving.
-- Historical entries keep their original member IDs and names after a member is removed.
BEGIN;

ALTER TABLE splitdvide_private.groups
  ADD COLUMN currency text NOT NULL DEFAULT 'INR'
  CHECK (currency IN ('INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD'));

ALTER TABLE splitdvide_private.members
  ADD COLUMN removed_at timestamptz;

GRANT UPDATE (removed_at) ON splitdvide_private.members TO splitdvide_runtime;

-- Account deletion removes only the deleted account's own data after authorization checks.
GRANT DELETE ON splitdvide_private.accounts, splitdvide_private.groups, splitdvide_private.members,
  splitdvide_private.entries, splitdvide_private.operations, splitdvide_private.social_profiles,
  splitdvide_private.social_devices, splitdvide_private.social_messages TO splitdvide_runtime;

CREATE INDEX members_active_group ON splitdvide_private.members (group_id) WHERE removed_at IS NULL;

COMMIT;
