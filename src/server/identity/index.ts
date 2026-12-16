import 'server-only';

import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import type { Account } from '../../contracts/shared';

function displayName(metadata: Record<string, unknown> | undefined): string {
  for (const value of [metadata?.display_name, metadata?.full_name, metadata?.name]) {
    if (typeof value !== 'string') continue;
    const normalized = value.normalize('NFKC').replace(/\s+/gu, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
    // Treat profile metadata as untrusted text; never derive a label from the email.
    if (!/^[\p{L}\p{M}\p{N} .,'’·-]+$/u.test(normalized) || !/[\p{L}\p{N}]/u.test(normalized)) continue;
    return Array.from(normalized).slice(0, 60).join('').trimEnd();
  }
  return 'Member';
}

/** Resolve the current request's account. Only the verified provider ID may authorize writes or reads. */
export async function currentAccount(): Promise<Account | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key?.startsWith('sb_publishable_')) return null;

  try {
    const jar = await cookies();
    const client = createServerClient(url, key, {
      cookies: {
        getAll: () => jar.getAll(),
        setAll(values) {
          try {
            for (const { name, value, options } of values) jar.set(name, value, options);
          } catch {
            // Server Components cannot write cookies. The shared-mode proxy must persist refreshes.
          }
        },
      },
    });
    const { data, error } = await client.auth.getUser();
    const user = data?.user;
    if (error || !user?.id || user.is_anonymous || !user.email || !user.email_confirmed_at) return null;
    return { id: user.id, displayName: displayName(user.user_metadata) };
  } catch {
    // Invalid cookies, misconfiguration and provider outages must fail closed without exposing details.
    return null;
  }
}
