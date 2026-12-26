import { LedgerError } from '../../contracts/shared';
import type { Connection } from './store';

/** Fixed-window transaction-scoped rate limit, durable across serverless instances. */
export async function rateLimit(tx: Connection, bucket: string, max: number, windowSeconds: number, cost = 1) {
  const [row] = await tx.query<{ count: number }>(`
    INSERT INTO splitdvide_private.rate_limits (bucket, window_start, count)
    VALUES ($1, to_timestamp(floor(extract(epoch from clock_timestamp()) / $2) * $2), $3)
    ON CONFLICT (bucket, window_start) DO UPDATE
      SET count = splitdvide_private.rate_limits.count + EXCLUDED.count
    RETURNING count
  `, [bucket, windowSeconds, cost]);
  if ((row?.count ?? 1) > max) throw new LedgerError('limited');
}
