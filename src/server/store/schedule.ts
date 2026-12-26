import { randomUUID } from 'node:crypto';
import { advanceRecurring } from '../../domain/dates';
import { LedgerError, type Account } from '../../contracts/shared';
import { scheduleRequestSchema, type ScheduleRequest, type ScheduleState } from '../../contracts/schedule';
import type { Connection, Database } from './store';
import { rateLimit } from './ratelimit';

const defaults = {
  alerts: false, quietStart: 22, quietEnd: 7, cooldownMinutes: 720,
  timezone: 'Asia/Kolkata', lastDeliveredAt: null,
};

function validTimezone(value: string) {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; }
  catch { return false; }
}

async function safe<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); }
  catch (error) {
    if (error instanceof LedgerError) throw error;
    console.error('[schedule] operation failed', error instanceof Error ? error.name : 'unknown');
    throw new LedgerError('unavailable');
  }
}

async function ensureAccount(tx: Connection, account: Account) {
  await tx.query('INSERT INTO splitdvide_private.accounts (id, profile) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
    [account.id, account.displayName]);
  await tx.query('SELECT id FROM splitdvide_private.accounts WHERE id = $1 FOR UPDATE', [account.id]);
}

async function readState(tx: Connection, accountId: string): Promise<ScheduleState> {
  const rules = await tx.query<ScheduleState['rules'][number]>(`
    SELECT r.id, r.group_id AS "groupId", r.expense_id AS "expenseId", r.interval,
           to_char(r.next_date, 'YYYY-MM-DD') AS date, r.anchor, r.active, r.created_by AS "createdBy"
    FROM splitdvide_private.recurring_rules r
    JOIN splitdvide_private.members m ON m.group_id = r.group_id
    WHERE m.account_id = $1 AND m.removed_at IS NULL AND r.active = true
    ORDER BY r.next_date, r.created_at
  `, [accountId]);
  const [prefs] = await tx.query<{
    alerts: boolean; quietStart: number; quietEnd: number; cooldownMinutes: number;
    timezone: string; lastDeliveredAt: string | null;
  }>(`
    SELECT alerts, quiet_start AS "quietStart", quiet_end AS "quietEnd",
           cooldown_minutes AS "cooldownMinutes", timezone,
           CASE WHEN last_delivered_at IS NULL THEN NULL ELSE
             to_char(last_delivered_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END AS "lastDeliveredAt"
    FROM splitdvide_private.reminder_preferences WHERE account_id = $1
  `, [accountId]);
  return { rules, preferences: prefs ?? defaults };
}

export function createScheduleStore(db: Database) {
  return {
    read: (account: Account) => safe(async () => {
      return db.transaction(async tx => {
        await ensureAccount(tx, account);
        return readState(tx, account.id);
      });
    }),

    write: (account: Account, input: ScheduleRequest) => safe(async () => {
      const parsed = scheduleRequestSchema.safeParse(input);
      if (!parsed.success) throw new LedgerError('invalid');
      const request = parsed.data;
      return db.transaction(async tx => {
        await ensureAccount(tx, account);
        await rateLimit(tx, 'schedule-write:' + account.id, 120, 3600);
        if (request.type === 'createRule') {
          const [member] = await tx.query<{ ok: boolean }>(`
            SELECT true AS ok FROM splitdvide_private.members
            WHERE group_id = $1 AND account_id = $2 AND removed_at IS NULL
          `, [request.groupId, account.id]);
          if (!member) throw new LedgerError('forbidden');
          const [expense] = await tx.query<{ kind: string; voided: unknown }>(`
            SELECT e.entry ->> 'kind' AS kind, e.entry -> 'voided' AS voided
            FROM splitdvide_private.entries e
            WHERE e.group_id = $1 AND e.id = $2
            ORDER BY e.revision DESC LIMIT 1
          `, [request.groupId, request.expenseId]);
          if (!expense || expense.kind !== 'expense' || (expense.voided !== null && expense.voided !== 'null')) {
            throw new LedgerError('invalid');
          }
          const [existing] = await tx.query<{ id: string }>(`
            SELECT id FROM splitdvide_private.recurring_rules
            WHERE group_id = $1 AND expense_id = $2 AND active = true
          `, [request.groupId, request.expenseId]);
          if (existing) return readState(tx, account.id);
          const anchor = request.anchor ?? Number(request.date.slice(-2));
          await tx.query(`
            INSERT INTO splitdvide_private.recurring_rules
              (id, group_id, expense_id, created_by, interval, next_date, anchor)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
          `, [randomUUID(), request.groupId, request.expenseId, account.id, request.interval, request.date, anchor]);
        } else if (request.type === 'advanceRule') {
          const [rule] = await tx.query<{ interval: 'weekly' | 'monthly'; nextDate: string; anchor: number }>(`
            SELECT r.interval, to_char(r.next_date, 'YYYY-MM-DD') AS "nextDate", r.anchor
            FROM splitdvide_private.recurring_rules r
            JOIN splitdvide_private.members m ON m.group_id = r.group_id
            WHERE r.id = $1 AND m.account_id = $2 AND m.removed_at IS NULL
            FOR UPDATE OF r
          `, [request.id, account.id]);
          if (!rule) throw new LedgerError('forbidden');
          if (rule.nextDate !== request.date) throw new LedgerError('conflict');
          const next = advanceRecurring(request.date, rule.interval, rule.anchor);
          await tx.query('UPDATE splitdvide_private.recurring_rules SET next_date = $2, updated_at = clock_timestamp() WHERE id = $1',
            [request.id, next]);
        } else if (request.type === 'cancelRule') {
          const [deleted] = await tx.query<{ id: string }>(`
            DELETE FROM splitdvide_private.recurring_rules r
            USING splitdvide_private.members m
            WHERE r.id = $1 AND m.group_id = r.group_id AND m.account_id = $2 AND m.removed_at IS NULL
            RETURNING r.id
          `, [request.id, account.id]);
          if (!deleted) throw new LedgerError('forbidden');
        } else {
          if (!validTimezone(request.timezone)) throw new LedgerError('invalid');
          await tx.query(`
            INSERT INTO splitdvide_private.reminder_preferences
              (account_id, alerts, quiet_start, quiet_end, cooldown_minutes, timezone, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp())
            ON CONFLICT (account_id) DO UPDATE SET
              alerts = EXCLUDED.alerts, quiet_start = EXCLUDED.quiet_start, quiet_end = EXCLUDED.quiet_end,
              cooldown_minutes = EXCLUDED.cooldown_minutes, timezone = EXCLUDED.timezone, updated_at = clock_timestamp()
          `, [account.id, request.alerts, request.quietStart, request.quietEnd, request.cooldownMinutes, request.timezone]);
        }
        return readState(tx, account.id);
      });
    }),
  };
}

/** Daily job: queue due reminders only for accounts outside quiet hours and cooldown. */
export async function runReminderJob(db: Database) {
  return db.transaction(async tx => {
    const dueRecurring = await tx.query<{ accountId: string }>(`
      INSERT INTO splitdvide_private.reminder_queue (account_id, kind, ref, due_date)
      SELECT m.account_id, 'recurring', r.id, r.next_date
      FROM splitdvide_private.recurring_rules r
      JOIN splitdvide_private.members m ON m.group_id = r.group_id AND m.removed_at IS NULL
      JOIN splitdvide_private.entries e ON e.group_id = r.group_id AND e.id = r.expense_id
      JOIN splitdvide_private.reminder_preferences p ON p.account_id = m.account_id AND p.alerts = true
      WHERE r.active = true AND m.account_id IS NOT NULL
        AND r.next_date <= (now() AT TIME ZONE p.timezone)::date
        AND (e.entry -> 'voided' IS NULL OR jsonb_typeof(e.entry -> 'voided') = 'null')
        AND (p.last_delivered_at IS NULL OR p.last_delivered_at <= now() - make_interval(mins => p.cooldown_minutes))
        AND NOT (
          CASE WHEN p.quiet_start > p.quiet_end
            THEN EXTRACT(hour FROM now() AT TIME ZONE p.timezone)::int >= p.quiet_start
              OR EXTRACT(hour FROM now() AT TIME ZONE p.timezone)::int < p.quiet_end
            ELSE EXTRACT(hour FROM now() AT TIME ZONE p.timezone)::int >= p.quiet_start
              AND EXTRACT(hour FROM now() AT TIME ZONE p.timezone)::int < p.quiet_end
          END
        )
      ON CONFLICT (account_id, kind, ref, due_date) DO NOTHING
      RETURNING account_id AS "accountId"
    `);
    const dueLoans = await tx.query<{ accountId: string }>(`
      INSERT INTO splitdvide_private.reminder_queue (account_id, kind, ref, due_date)
      SELECT pe.account_id, 'loan', pe.id, (pe.entry ->> 'dueDate')::date
      FROM splitdvide_private.personal_entries pe
      JOIN splitdvide_private.reminder_preferences p ON p.account_id = pe.account_id AND p.alerts = true
      WHERE pe.entry ->> 'direction' <> 'spent'
        AND (pe.entry -> 'settledAt' IS NULL OR jsonb_typeof(pe.entry -> 'settledAt') = 'null')
        AND pe.entry ->> 'dueDate' IS NOT NULL
        AND (pe.entry ->> 'dueDate')::date <= (now() AT TIME ZONE p.timezone)::date
        AND (p.last_delivered_at IS NULL OR p.last_delivered_at <= now() - make_interval(mins => p.cooldown_minutes))
        AND NOT (
          CASE WHEN p.quiet_start > p.quiet_end
            THEN EXTRACT(hour FROM now() AT TIME ZONE p.timezone)::int >= p.quiet_start
              OR EXTRACT(hour FROM now() AT TIME ZONE p.timezone)::int < p.quiet_end
            ELSE EXTRACT(hour FROM now() AT TIME ZONE p.timezone)::int >= p.quiet_start
              AND EXTRACT(hour FROM now() AT TIME ZONE p.timezone)::int < p.quiet_end
          END
        )
      ON CONFLICT (account_id, kind, ref, due_date) DO NOTHING
      RETURNING account_id AS "accountId"
    `, []);
    const touched = [...new Set([...dueRecurring, ...dueLoans].map(row => row.accountId))];
    if (touched.length) {
      await tx.query(`
        UPDATE splitdvide_private.reminder_preferences
        SET last_delivered_at = clock_timestamp(), updated_at = clock_timestamp()
        WHERE account_id = ANY($1::text[])
      `, [touched]);
    }
    // Delivery and rate-limit log retention: old rows are not kept indefinitely.
    await tx.query(`DELETE FROM splitdvide_private.reminder_queue
      WHERE created_at < now() - interval '90 days'`);
    await tx.query(`DELETE FROM splitdvide_private.rate_limits
      WHERE window_start < now() - interval '2 days'`);
    return { queued: touched.length };
  });
}
