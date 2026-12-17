import 'server-only';

export function sharedEnabled() {
  if (process.env.NEXT_PUBLIC_SHARED_MODE !== 'true' || !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')) return false;
  try {
    const db = new URL(process.env.DATABASE_URL ?? '');
    return ['postgres:', 'postgresql:'].includes(db.protocol) && !!db.hostname && !!db.pathname.slice(1);
  } catch { return false; }
}
