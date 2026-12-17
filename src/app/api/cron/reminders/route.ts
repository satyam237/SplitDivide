import { runScheduledReminders } from '../../../../server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ code: 'disabled' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ code: 'unauthorized' }, { status: 401 });
  }
  try {
    const result = await runScheduledReminders();
    return Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return Response.json({ code: 'unavailable' }, { status: 503 });
  }
}
