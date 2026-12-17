import 'server-only';
import postgres from 'postgres';
import { LedgerError, type SharedStore } from '../../contracts/shared';
import { createSharedStore, type Connection, type Database } from './store';
import { createSocialStore } from './social';
import { createScheduleStore, runReminderJob } from './schedule';

let sharedStore: SharedStore | undefined;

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

// Serverless instances freeze with open sockets. Open one connection per database
// operation and close it immediately so frozen functions never consume the hosted
// pooler's 15-client limit while idle.
function client() {
  const { url, options } = config();
  return postgres(url, options);
}

async function close(sql: ReturnType<typeof postgres>) {
  try { await sql.end({ timeout: 1 }); } catch { /* The operation result is already known. */ }
}

export async function activeSession(id: string, session: string) {
  const sql = client();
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
  return {
    async query(text, params) {
      const sql = client();
      try { return await sql.unsafe(text, params as never); }
      finally { await close(sql); }
    },
    async transaction(fn) {
      const sql = client();
      try {
        const out = await sql.begin('isolation level read committed', async tx => ({
          result: await fn(connection(tx)),
        }));
        return out.result;
      } finally { await close(sql); }
    },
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
  return runReminderJob(storeDatabase());
}
