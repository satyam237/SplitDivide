-- Account deletion also removes the deleted account's reminder preferences.
BEGIN;
GRANT DELETE ON splitdvide_private.reminder_preferences TO splitdvide_runtime;
COMMIT;
