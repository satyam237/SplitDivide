# Operations, backup and rollback runbook

## Production topology
- App: Vercel project `splitdvide` (`https://splitdvide.vercel.app`), functions in `fra1` beside Supabase `eu-central-1`.
- Database, Auth, Realtime: Supabase project `erzulodactrvaboaxunj`.
- Runtime database login: `splitdvide_runtime` through the transaction pooler (port 6543), with certificate-verifying TLS.
- One short-lived database connection is opened per API request and closed when the response is produced; this avoids frozen serverless clients exhausting the pooler limit.
- The daily Vercel cron `/api/cron/reminders` is protected by `CRON_SECRET` and applies quiet hours, cooldowns, 90-day reminder retention, and 2-day rate-limit cleanup.

## Backups
Supabase currently reports WALG enabled, PITR disabled, and no listed physical backups on the current plan. Before opening a wider beta:
1. Enable a paid Supabase plan with daily backups/PITR, or schedule a logical backup from a trusted runner using the session pooler/direct connection with `pg_dump --format=custom --no-owner --no-privileges`.
2. Back up the private schema plus Auth configuration; never commit dumps or credentials.
3. Keep the versioned SQL in `supabase/migrations/` as the schema source of truth.

## Restore and migration drill
- The PGlite suites replay every migration from an empty database on each `pnpm test`; this verifies a clean schema rebuild (including grants, RLS policies and triggers).
- For a staging restore, create a fresh Supabase project, apply migrations in filename order, restore the private-schema dump, then verify:
  - `splitdvide_runtime` can read/write only its granted tables; `anon`/`authenticated` have no private grants.
  - A test group, expense, personal record, encrypted chat and recurring rule round-trip.
  - Realtime private hints arrive and `/api/shared/ledger` returns 401 without a session.

## Rollback
1. **Application:** Vercel keeps previous production deployments ready for instant rollback. Use the previous `isRollbackCandidate` deployment if the latest release regresses; no DNS change is needed.
2. **Database migrations:** current migrations are additive-only. If a rollback requires reverting a migration, do it in a reviewed forward migration after taking a backup; do not edit applied migration files.
3. Re-run `pnpm test`, typecheck and lint locally plus the shared/preview Playwright suites before promoting a fix.

## Monitoring and alerts
- Server failures are logged as sanitized classifications (`[store]`, `[social]`, `[schedule] operation failed <ErrorName>`) without request data, credentials or user content. Configure Vercel log alerts for these prefixes and for 5xx responses.
- Supabase advisors should be reviewed after migrations and Auth setting changes. HIBP leaked-password protection requires a paid Supabase plan; minimum password length is enforced at 8.
- Client-side errors are not yet sent to a third-party monitor. Add a privacy-reviewed error monitor (e.g. Sentry with PII scrubbing) before public launch if needed.

## Secrets
- `DATABASE_URL`, `DATABASE_CA_CERT_BASE64`, `SUPABASE_SERVICE_ROLE_KEY`, and `CRON_SECRET` are server-only Vercel environment variables.
- Rotate the service-role key and cron secret if a device is lost or a secret is exposed; update Supabase/Vercel together and redeploy.
- Rate limits are stored in `splitdvide_private.rate_limits` and enforced per account/action across all serverless instances.
