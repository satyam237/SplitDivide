import { currentAccount } from '../../../server/identity';
import { getSharedStore } from '../../../server/store';
import { LedgerError } from '../../../contracts/shared';

const headers = { 'Cache-Control': 'private, no-store', Pragma: 'no-cache', Expires: '0' };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers });

async function handle(request?: Request) {
  if (process.env.NEXT_PUBLIC_SHARED_LEDGER !== 'true') return json(null, 404);
  const account = await currentAccount();
  if (!account) return json(null, 401);
  try {
    const store = getSharedStore();
    if (!request) return json(await store.read(account));
    // Only same-origin JSON requests; never take the acting account from the body.
    if (request.headers.get('content-type') !== 'application/json' ||
        request.headers.get('sec-fetch-site') !== 'same-origin') return json(null, 403);
    const body = await request.json().catch(() => null);
    switch (body?.type) {
      case 'write': return json(await store.write(account, body.request));
      case 'issue': return json(await store.issue(account, body.target));
      case 'claim': return json(await store.claim(account, body.token));
      default: return json(null, 400);
    }
  } catch (error) {
    const code = error instanceof LedgerError ? error.code : 'unavailable';
    return json(null, { invalid: 400, forbidden: 403, conflict: 409, unavailable: 503 }[code]);
  }
}

export function GET() { return handle(); }
export function POST(request: Request) { return handle(request); }
