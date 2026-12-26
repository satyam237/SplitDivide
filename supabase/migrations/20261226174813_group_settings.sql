-- The creator stays the unique owner. Only active, linked members can be admins.
BEGIN;

ALTER TABLE splitdvide_private.members
  ADD COLUMN is_admin boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT members_admin_active CHECK (
    NOT is_admin OR (role = 'member' AND account_id IS NOT NULL AND removed_at IS NULL)
  );

ALTER TABLE splitdvide_private.groups
  ADD COLUMN members_can_edit boolean NOT NULL DEFAULT false,
  ADD COLUMN description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
  ADD COLUMN photo text CHECK (char_length(photo) <= 22000 AND photo LIKE 'data:image/jpeg;base64,/9j/%');

GRANT UPDATE (is_admin) ON splitdvide_private.members TO splitdvide_runtime;
GRANT UPDATE (name, description, photo, members_can_edit) ON splitdvide_private.groups TO splitdvide_runtime;

COMMIT;
