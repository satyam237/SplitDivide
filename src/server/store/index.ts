import 'server-only';
import postgres from 'postgres';
import { LedgerError, type SharedStore } from '../../contracts/shared';
import { createSharedStore, type Connection, type Database } from './store';
import { createSocialStore } from './social';
import { createScheduleStore, runReminderJob } from './schedule';

let sharedStore: SharedStore | undefined;
let pool: ReturnType<typeof postgres> | undefined;

function database() {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url || !/^postgres(?:ql)?:\/\//.test(url)) throw new LedgerError('unavailable');
    try {
      const { hostname, pathname } = new URL(url);
      if (!hostname || !pathname.slice(1)) throw new LedgerError('unavailable');
      const certificate = process.env.DATABASE_CA_CERT_BASE64;
      pool = postgres(url, {
        // Serverless instances stay warm, so keep each pool small and release idle
        // clients quickly to stay within the hosted session pooler limit.
        max: 2, prepare: false, connect_timeout: 5, idle_timeout: 5,
        ...(certificate && { ssl: { ca: Buffer.from(certificate, 'base64').toString('utf8'), rejectUnauthorized: true } }),
      });
    } catch {
      throw new LedgerError('unavailable');
    }
  }
  return pool;
}

export async function activeSession(id: string, session: string) {
  const sql = database();
  const [row] = await sql<{ active: boolean }[]>`SELECT splitdvide_private.active_session(${id}::uuid, ${session}::uuid) AS active`;
  return row.active;
}

/** Import from Node.js server code only, after authenticating at the caller boundary. */
function storeDatabase(): Database {
  const sql = database();
  const connection = (client: Pick<typeof sql, 'unsafe'>): Connection => ({
    query: (text, params) => client.unsafe(text, params),
  });
  return {
    ...connection(sql),
    transaction: async fn => (await sql.begin('isolation level read committed', async tx => ({
      result: await fn(connection(tx)),
    }))).result,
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
