-- Keep a used link recognizable to its redeemer until the original expiration.
BEGIN;

ALTER TABLE splitdvide_private.friend_invites
  ADD COLUMN redeemed_by text REFERENCES splitdvide_private.accounts (id) ON DELETE CASCADE,
  ADD CHECK (redeemed_by <> inviter_id);
CREATE INDEX friend_invites_redeemed_by ON splitdvide_private.friend_invites (redeemed_by)
  WHERE redeemed_by IS NOT NULL;

COMMIT;
