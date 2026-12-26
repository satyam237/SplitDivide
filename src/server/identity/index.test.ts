import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentAccount } from './index';

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), getUser: vi.fn(), active: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));

const id = '11111111-1111-4111-8111-111111111111';
const session = '22222222-2222-4222-8222-222222222222';
const jwt = (sub = id, session_id = session) => `head.${Buffer.from(JSON.stringify({ sub, session_id })).toString('base64url')}.signature`;
const verifiedUser = {
  id, email: 'account@example.test', email_confirmed_at: '2026-01-01T00:00:00Z',
  user_metadata: { display_name: '  \u202eनमस्ते\tPatel   ', id: 'forged-id' },
};
const account = () => currentAccount(jwt(), mocks.active);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://provider.example.test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_mock');
  mocks.createClient.mockReturnValue({ auth: { getUser: mocks.getUser } });
  mocks.getUser.mockResolvedValue({ data: { user: verifiedUser }, error: null });
  mocks.active.mockResolvedValue(true);
});

afterEach(() => vi.unstubAllEnvs());

describe('currentAccount', () => {
  it('does not call Auth without a publishable key', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '');
    await expect(account()).resolves.toBeNull();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_secret_mock');
    await expect(account()).resolves.toBeNull();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('uses the exact provider-verified JWT and checks its session before returning only safe account fields', async () => {
    await expect(account()).resolves.toEqual({ id, displayName: 'नमस्ते Patel' });
    expect(mocks.getUser).toHaveBeenCalledWith(jwt());
    expect(mocks.active).toHaveBeenCalledWith(id, session);
    expect(mocks.getUser.mock.invocationCallOrder[0]).toBeLessThan(mocks.active.mock.invocationCallOrder[0]);
  });

  it.each(['account@example.test', 'account＠example.test', '<script>fake</script>', ' \u202e '])(
    'does not expose unsafe name %j or fall back to the email address', async display_name => {
      mocks.getUser.mockResolvedValue({ data: { user: { ...verifiedUser, user_metadata: { display_name } } }, error: null });
      await expect(account()).resolves.toEqual({ id, displayName: 'Member' });
    },
  );

  it('accepts a safe alternate name and bounds its length', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { ...verifiedUser, user_metadata: {
      display_name: verifiedUser.email, full_name: '李'.repeat(200),
    } } }, error: null });
    await expect(account()).resolves.toEqual({ id, displayName: '李'.repeat(36) });
  });

  it('accepts only confirmed phone users when explicitly enabled, without using phone as the display name', async () => {
    const mobile = { id, phone: '+919876543210', phone_confirmed_at: 'now' };
    mocks.getUser.mockResolvedValue({ data: { user: mobile } });
    vi.stubEnv('NEXT_PUBLIC_AUTH_PHONE_ENABLED', 'false');
    expect(await account()).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_AUTH_PHONE_ENABLED', 'true');
    mocks.getUser.mockResolvedValueOnce({ data: { user: { ...mobile, phone_confirmed_at: null } } })
      .mockResolvedValueOnce({ data: { user: { ...mobile, is_anonymous: true } } });
    expect(await account()).toBeNull();
    expect(await account()).toBeNull();
    expect(mocks.active).not.toHaveBeenCalled();
    expect(await account()).toEqual({ id, displayName: 'Member' });
    expect(mocks.active).toHaveBeenCalledWith(id, session);
  });

  it('rejects missing, unconfirmed, anonymous and invalid identities without checking session rows', async () => {
    mocks.getUser
      .mockResolvedValueOnce({ data: { user: null }, error: null })
      .mockResolvedValueOnce({ data: { user: { ...verifiedUser, email_confirmed_at: undefined } }, error: null })
      .mockResolvedValueOnce({ data: { user: { ...verifiedUser, is_anonymous: true } }, error: null })
      .mockResolvedValueOnce({ data: null, error: { status: 401 } });
    for (let i = 0; i < 4; i++) await expect(account()).resolves.toBeNull();
    expect(mocks.active).not.toHaveBeenCalled();
  });

  it('fails closed on revoked, malformed and mismatched sessions or provider downtime', async () => {
    await expect(currentAccount(jwt(session), mocks.active)).resolves.toBeNull();
    await expect(currentAccount(jwt(id, ''), mocks.active)).resolves.toBeNull();
    expect(mocks.active).not.toHaveBeenCalled();
    mocks.active.mockResolvedValue(false);
    await expect(account()).resolves.toBeNull();
    mocks.getUser.mockResolvedValue({ data: null, error: { status: 503, message: 'private' } });
    await expect(account()).rejects.toMatchObject({ code: 'unavailable', message: 'unavailable' });
  });
});
