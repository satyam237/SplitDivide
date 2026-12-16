import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isIdentityConfigured, requestCode, verifyCode } from './auth';
import { SignIn, signOut } from './index';

const mocks = vi.hoisted(() => ({
  createBrowserClient: vi.fn(), signInWithOtp: vi.fn(), verifyOtp: vi.fn(), signOut: vi.fn(),
}));
vi.mock('@supabase/ssr', () => ({ createBrowserClient: mocks.createBrowserClient }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://provider.example.test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_mock');
  mocks.createBrowserClient.mockReturnValue({ auth: mocks });
});

afterEach(() => vi.unstubAllEnvs());

const email = 'tester@example.test';

describe('shared sign-in', () => {
  it('renders with no provider initialization and disables itself without public config', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    expect(isIdentityConfigured()).toBe(false);
    const markup = renderToStaticMarkup(<SignIn onSignedIn={vi.fn()}/>);
    expect(markup).toContain('device-only preview');
    expect(markup).not.toContain('<form');
    await expect(requestCode(email)).resolves.toBe('failed');
    expect(mocks.createBrowserClient).not.toHaveBeenCalled();
  });

  it('renders an explicitly labeled email input without creating the auth client', () => {
    const markup = renderToStaticMarkup(<SignIn onSignedIn={vi.fn()}/>);
    expect(markup).toContain('<label>Email address<input');
    expect(markup).toContain('autoComplete="email"');
    expect(mocks.createBrowserClient).not.toHaveBeenCalled();
  });

  it('requests a sign-in code with opt-in account creation, including resend', async () => {
    mocks.signInWithOtp.mockResolvedValue({ error: null });
    await expect(requestCode(email)).resolves.toBe('sent');
    await expect(requestCode(email)).resolves.toBe('sent');
    expect(mocks.signInWithOtp).toHaveBeenCalledTimes(2);
    expect(mocks.signInWithOtp).toHaveBeenLastCalledWith({ email, options: { shouldCreateUser: true } });
  });

  it('reports throttling without propagating provider error details', async () => {
    mocks.signInWithOtp.mockResolvedValueOnce({ error: { status: 429, message: 'private error' } })
      .mockResolvedValueOnce({ error: { status: 400, message: 'private error' } })
      .mockRejectedValueOnce(new Error('private error'));
    await expect(requestCode(email)).resolves.toBe('limited');
    await expect(requestCode(email)).resolves.toBe('failed');
    await expect(requestCode(email)).resolves.toBe('failed');
  });

  it('only reports verified after the provider returns an authenticated email OTP session', async () => {
    const user = { id: 'verified-id', email_confirmed_at: '2026-01-01T00:00:00Z' };
    const session = { access_token: 'mock-access-token' };
    mocks.verifyOtp.mockResolvedValueOnce({ error: null, data: { user, session: null } })
      .mockResolvedValueOnce({ error: null, data: { user: { ...user, email_confirmed_at: undefined }, session } })
      .mockResolvedValueOnce({ error: null, data: { user, session } });
    await expect(verifyCode(email, '012345')).resolves.toBe(false);
    await expect(verifyCode(email, '012345')).resolves.toBe(false);
    await expect(verifyCode(email, '012345')).resolves.toBe(true);
    expect(mocks.verifyOtp).toHaveBeenLastCalledWith({ email, token: '012345', type: 'email' });
  });

  it('reports retryable verification failure without propagating provider errors', async () => {
    mocks.verifyOtp.mockResolvedValueOnce({ error: { message: 'private error' }, data: null })
      .mockRejectedValueOnce(new Error('private error'));
    await expect(verifyCode(email, '012345')).resolves.toBe(false);
    await expect(verifyCode(email, '012345')).resolves.toBe(false);
  });

  it('signs out this browser session and reports only safe failure messages', async () => {
    mocks.signOut.mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ error: { message: 'private error' } })
      .mockRejectedValueOnce(new Error('private error'));
    await expect(signOut()).resolves.toBeUndefined();
    await expect(signOut()).rejects.toThrow('Could not sign out. Please try again.');
    await expect(signOut()).rejects.toThrow('Could not sign out. Please try again.');
    expect(mocks.signOut).toHaveBeenLastCalledWith({ scope: 'local' });
  });
});
