# Shared ledger setup

1. Apply `db/001_shared_ledger.sql` once with a migration role that can create schemas (for local development, use a fresh disposable PostgreSQL database). The migration creates no accounts, demo groups, or login roles.
2. Use a separate, non-owner server login, represented below as `splitdvide_runtime`. Provision the login separately; do not grant it to browser-facing, anonymous, or authenticated API roles. As schema owner, grant:

   ```sql
   GRANT USAGE ON SCHEMA splitdvide_private TO splitdvide_runtime;
   GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA splitdvide_private TO splitdvide_runtime;
   GRANT UPDATE (profile) ON splitdvide_private.accounts TO splitdvide_runtime;
   GRANT UPDATE (revision) ON splitdvide_private.groups TO splitdvide_runtime;
   GRANT UPDATE (name, account_id) ON splitdvide_private.members TO splitdvide_runtime;
   GRANT UPDATE (token_hash, expires_at), DELETE ON splitdvide_private.invites TO splitdvide_runtime;
   ```

3. Configure `DATABASE_URL` for this login in the **Node.js server runtime only**, with provider-required TLS settings for a nonlocal deployment. Never expose `splitdvide_private` in a data API or commit credentials. Import `getSharedStore()` from `src/server/store/index.ts` only in authenticated server code. Pass a verified immutable account ID, never an ID supplied by a request body. For claims, require an authenticated, explicit confirmation that joining grants access to group history. Treat invite links as credentials and do not log them.

The runtime role is trusted server infrastructure; authorization is enforced by the store's membership-scoped queries and transaction locks, not by an end-user database role. Invitation tokens expire after 24 hours, reissuing replaces the current token, and claiming preserves the slot and its allocations. Replays return the exact original committed snapshot (refresh to get newer changes); request IDs are scoped by actor. The create operation ID is also the public group ID for client navigation, so an attempted global group-ID collision returns `conflict`.

Run `pnpm exec vitest run src/server/store`. The tests apply the migration to in-memory PGlite and exercise the same SQL as the production adapter. They require no connection string and do not exercise live-network or multi-connection PostgreSQL behavior. Exact replay currently retains a full snapshot per successful operation; revisit retention/storage before scaling or adding account deletion. The frozen contract has no edit, void, removal, or activity-feed methods.
