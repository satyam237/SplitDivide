import { currentAccount } from '../../../../server/identity';
import { getSharedStore, listenForChanges } from '../../../../server/store';
import { groupSignal } from '../../../../server/store/store';

const headers = { 'Cache-Control': 'private, no-store, no-transform', Pragma: 'no-cache', Expires: '0' };

// Invalidate only. Every read of actual data must go through fresh authorization.
export async function GET(request: Request) {
  if (process.env.NEXT_PUBLIC_SHARED_LEDGER !== 'true') return new Response(null, { status: 404, headers });
  const account = await currentAccount();
  if (!account) return new Response(null, { status: 401, headers });
  try {
    const ledger = await getSharedStore().read(account);
    const allowed = new Set(ledger.groups.map(g => groupSignal(g.id)));
    const data = new TextEncoder().encode('data: refresh\n\n');
    let closed = false;
    let release: (() => void) | undefined;
    function stop() {
      closed = true;
      release?.();
      release = undefined;
    }
    const stream = new ReadableStream({
      async start(controller) {
        const refresh = () => { if (!closed) controller.enqueue(data); };
        // Refresh on LISTEN as well, closing the gap between the initial read and subscription.
        const listener = await listenForChanges(signal => {
          if (allowed.has(signal)) refresh();
        }, refresh);
        // Reconnect periodically to re-check identity and group membership.
        function finish() {
          if (!closed) controller.close();
          stop();
        }
        const timeout = setTimeout(finish, 55_000);
        release = () => {
          clearTimeout(timeout);
          request.signal.removeEventListener('abort', finish);
          void listener.unlisten().catch(() => {});
        };
        if (closed || request.signal.aborted) finish();
        else request.signal.addEventListener('abort', finish, { once: true });
      },
      cancel: stop,
    });
    return new Response(stream, { headers: { ...headers, 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' } });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
