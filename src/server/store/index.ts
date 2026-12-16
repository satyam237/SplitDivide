import 'server-only';
import postgres from 'postgres';
import { LedgerError, type SharedStore } from '../../contracts/shared';
import { createSharedStore, type Connection } from './store';

let sharedStore: SharedStore | undefined;

/** Import from Node.js server code only, after authenticating at the caller boundary. */
export function getSharedStore(): SharedStore {
  if (!sharedStore) {
    const url = process.env.DATABASE_URL;
    if (!url || !/^postgres(?:ql)?:\/\//.test(url)) throw new LedgerError('unavailable');
    try {
      const { hostname, pathname } = new URL(url);
      if (!hostname || !pathname.slice(1)) throw new LedgerError('unavailable');
      const sql = postgres(url, { max: 5, prepare: false, connect_timeout: 5, idle_timeout: 20 });
      const connection = (client: Pick<typeof sql, 'unsafe'>): Connection => ({
        query: (text, params) => client.unsafe(text, params),
      });
      sharedStore = createSharedStore({
        ...connection(sql),
        transaction: async fn => (await sql.begin('isolation level read committed', async tx => ({
          result: await fn(connection(tx)),
        }))).result,
      });
    } catch {
      throw new LedgerError('unavailable');
    }
  }
  return sharedStore;
}
