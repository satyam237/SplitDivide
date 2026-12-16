import type { CookieMethodsServer } from '@supabase/ssr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentAccount } from './index';

const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(), cookies: vi.fn(), getUser: vi.fn(), getSession: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/ssr', () => ({ createServerClient: mocks.createServerClient }));
vi.mock('next/headers', () => ({ cookies: mocks.cookies }));

const verifiedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'account@example.test',
  email_confirmed_at: '2026-01-01T00:00:00Z',
  user_metadata: { display_name: '  \u202eनमस्ते\tPatel   ', id: 'forged-id' },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://provider.example.test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_mock');
  mocks.cookies.mockResolvedValue({ getAll: vi.fn().mockReturnValue([]), set: vi.fn() });
  mocks.createServerClient.mockReturnValue({ auth: { getUser: mocks.getUser, getSession: mocks.getSession } });
  mocks.getUser.mockResolvedValue({ data: { user: verifiedUser }, error: null });
});

afterEach(() => vi.unstubAllEnvs());

describe('currentAccount', () => {
  it('does not touch cookies or auth without public config', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '');
    await expect(currentAccount()).resolves.toBeNull();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_secret_mock');
    await expect(currentAccount()).resolves.toBeNull();
    expect(mocks.cookies).not.toHaveBeenCalled();
    expect(mocks.createServerClient).not.toHaveBeenCalled();
  });

  it('authorizes only with the verified ID and returns sanitized presentation text only', async () => {
    await expect(currentAccount()).resolves.toEqual({ id: verifiedUser.id, displayName: 'नमस्ते Patel' });
    expect(mocks.getUser).toHaveBeenCalledOnce();
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it.each(['account@example.test', 'account＠example.test', '<script>fake</script>', ' \u202e '])(
    'does not expose unsafe name %j or fall back to the email address', async display_name => {
      mocks.getUser.mockResolvedValue({ data: { user: { ...verifiedUser, user_metadata: { display_name } } }, error: null });
      await expect(currentAccount()).resolves.toEqual({ id: verifiedUser.id, displayName: 'Member' });
    },
  );

  it('accepts a safe alternate name and bounds its length', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { ...verifiedUser, user_metadata: {
      display_name: verifiedUser.email, full_name: '李'.repeat(200),
    } } }, error: null });
    await expect(currentAccount()).resolves.toEqual({ id: verifiedUser.id, displayName: '李'.repeat(60) });
  });

  it('fails closed on missing, unconfirmed or anonymous identity and on provider errors', async () => {
    mocks.getUser
      .mockResolvedValueOnce({ data: { user: null }, error: null })
      .mockResolvedValueOnce({ data: { user: { ...verifiedUser, email_confirmed_at: undefined } }, error: null })
      .mockResolvedValueOnce({ data: { user: { ...verifiedUser, is_anonymous: true } }, error: null })
      .mockResolvedValueOnce({ data: { user: verifiedUser }, error: new Error('private error') })
      .mockRejectedValueOnce(new Error('private session error'));
    for (let i = 0; i < 5; i++) await expect(currentAccount()).resolves.toBeNull();
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it('keeps each cookie adapter request scoped and preserves refresh options', async () => {
    const first = { getAll: () => [{ name: 'auth', value: 'first' }], set: vi.fn() };
    const second = { getAll: () => [{ name: 'auth', value: 'second' }], set: vi.fn() };
    mocks.cookies.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    await currentAccount();
    await currentAccount();

    const adapter = (request: number): CookieMethodsServer => mocks.createServerClient.mock.calls[request][2].cookies;
    expect(adapter(0).getAll()).toEqual(first.getAll());
    expect(adapter(1).getAll()).toEqual(second.getAll());
    const options = { maxAge: 0, path: '/', sameSite: 'lax' as const };
    await adapter(0).setAll?.([{ name: 'auth', value: '', options }], {});
    expect(first.set).toHaveBeenCalledWith('auth', '', options);
    expect(second.set).not.toHaveBeenCalled();
  });

  it('tolerates a read-only Server Component cookie jar when the proxy owns refresh', async () => {
    mocks.cookies.mockResolvedValue({ getAll: () => [], set() { throw new Error('read-only'); } });
    mocks.createServerClient.mockImplementation((_url, _key, options: { cookies: CookieMethodsServer }) => ({ auth: {
      async getUser() {
        await options.cookies.setAll?.([{ name: 'auth', value: 'refreshed', options: {} }], {});
        return { data: { user: verifiedUser }, error: null };
      },
    } }));
    await expect(currentAccount()).resolves.toMatchObject({ id: verifiedUser.id });
  });
});
