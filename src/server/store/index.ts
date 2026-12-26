import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import postgres from 'postgres';
import { LedgerError, type SharedStore } from '../../contracts/shared';
import { createSharedStore, type Connection, type Database } from './store';
import { createSocialStore } from './social';
import { createScheduleStore, runReminderJob } from './schedule';

let sharedStore: SharedStore | undefined;
type RequestConnection = { sql?: ReturnType<typeof postgres> };
const requestClient = new AsyncLocalStorage<RequestConnection>();

function config() {
  const url = process.env.DATABASE_URL;
  if (!url || !/^postgres(?:ql)?:\/\//.test(url)) throw new LedgerError('unavailable');
  try {
    const { hostname, pathname } = new URL(url);
    if (!hostname || !pathname.slice(1)) throw new LedgerError('unavailable');
    const certificate = process.env.DATABASE_CA_CERT_BASE64;
    return {
      url,
      options: {
        max: 1, prepare: false, connect_timeout: 5, idle_timeout: 1,
        ...(certificate && { ssl: { ca: Buffer.from(certificate, 'base64').toString('utf8'), rejectUnauthorized: true } }),
      },
    } as const;
  } catch (error) {
    if (error instanceof LedgerError) throw error;
    throw new LedgerError('unavailable');
  }
}

function newClient() {
  const { url, options } = config();
  return postgres(url, options);
}

async function close(sql: ReturnType<typeof postgres>) {
  try { await sql.end({ timeout: 1 }); } catch { /* The operation result is already known. */ }
}

/**
 * Run one API request on one short-lived database connection, then close it.
 * This avoids both per-query handshakes and frozen serverless idle clients that
 * would otherwise exhaust the hosted pooler's client limit.
 */
export async function withRequestDatabase<T>(run: () => Promise<T>): Promise<T> {
  if (requestClient.getStore()) return run();
  const holder: RequestConnection = {};
  return requestClient.run(holder, async () => {
    try { return await run(); }
    finally { if (holder.sql) await close(holder.sql); }
  });
}

function requestSql(holder: RequestConnection) {
  if (!holder.sql) holder.sql = newClient();
  return holder.sql;
}

export async function activeSession(id: string, session: string) {
  const holder = requestClient.getStore();
  if (holder) {
    const [row] = await requestSql(holder).unsafe<{ active: boolean }[]>(
      'SELECT splitdvide_private.active_session($1::uuid, $2::uuid) AS active', [id, session]);
    return row?.active === true;
  }
  const sql = newClient();
  try {
    const [row] = await sql.unsafe<{ active: boolean }[]>(
      'SELECT splitdvide_private.active_session($1::uuid, $2::uuid) AS active', [id, session]);
    return row?.active === true;
  } finally { await close(sql); }
}

/** Import from Node.js server code only, after authenticating at the caller boundary. */
function storeDatabase(): Database {
  const connection = (sql: Pick<ReturnType<typeof postgres>, 'unsafe'>): Connection => ({
    query: (text, params) => sql.unsafe(text, params as never),
  });
  async function run<T>(fn: (sql: ReturnType<typeof postgres>) => Promise<T>): Promise<T> {
    const holder = requestClient.getStore();
    if (holder) return fn(requestSql(holder));
    const sql = newClient();
    try { return await fn(sql); }
    finally { await close(sql); }
  }
  return {
    query: (text, params) => run(sql => sql.unsafe(text, params as never)),
    transaction: fn => run(async sql => {
      const out = await sql.begin('isolation level read committed', async tx => ({
        result: await fn(connection(tx)),
      }));
      return out.result;
    }),
  };
}

export function getSharedStore(): SharedStore {
  return sharedStore ??= createSharedStore(storeDatabase());
}

export function getSocialStore() {
  return createSocialStore(storeDatabase());
}

export function getScheduleStore() {
  return createScheduleStore(storeDatabase());
}

export function runScheduledReminders() {
  return withRequestDatabase(() => runReminderJob(storeDatabase()));
}
