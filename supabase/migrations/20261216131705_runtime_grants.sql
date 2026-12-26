-- Enable login separately after provisioning a unique password outside source control.
CREATE ROLE splitdvide_runtime NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT USAGE ON SCHEMA splitdvide_private TO splitdvide_runtime;
GRANT SELECT, INSERT ON
  splitdvide_private.accounts, splitdvide_private.groups, splitdvide_private.members,
  splitdvide_private.entries, splitdvide_private.operations, splitdvide_private.invites
  TO splitdvide_runtime;
GRANT UPDATE (profile) ON splitdvide_private.accounts TO splitdvide_runtime;
GRANT UPDATE (revision) ON splitdvide_private.groups TO splitdvide_runtime;
GRANT UPDATE (name, account_id) ON splitdvide_private.members TO splitdvide_runtime;
GRANT UPDATE (token_hash, expires_at), DELETE ON splitdvide_private.invites TO splitdvide_runtime;
GRANT EXECUTE ON FUNCTION splitdvide_private.active_session(uuid, uuid) TO splitdvide_runtime;
