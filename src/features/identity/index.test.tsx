import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticateEmail, availableProviders, browserClient, finishAuthRedirect, isIdentityConfigured,
  requestCode, savePassword, startGoogle, verifyCode } from './auth';
import { SignIn, signOut } from './index';

const mocks = vi.hoisted(() => ({
  createBrowserClient: vi.fn(), signInWithOtp: vi.fn(), verifyOtp: vi.fn(), signOut: vi.fn(),
  exchangeCodeForSession: vi.fn(), signInWithPassword: vi.fn(), signUp: vi.fn(), resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(), signInWithOAuth: vi.fn(),
}));
vi.mock('@supabase/ssr', () => ({ createBrowserClient: mocks.createBrowserClient }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_AUTH_EMAIL_MODE', 'code');
  vi.stubEnv('NEXT_PUBLIC_AUTH_PHONE_ENABLED', 'false');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://provider.example.test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_mock');
  mocks.createBrowserClient.mockReturnValue({ auth: mocks });
});

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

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

  it('uses the password verbatim and requires a verified session, even after sign-up', async () => {
    const password = ' test password ';
    const user = { id: 'owner', email, email_confirmed_at: 'now' };
    const session = { access_token: 'access' };
    mocks.signInWithPassword.mockResolvedValueOnce({ data: { user, session } })
      .mockResolvedValueOnce({ data: { user, session: null } })
      .mockRejectedValueOnce(new Error('private'));
    expect(await authenticateEmail('login', email, password)).toBe('signed-in');
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({ email, password });
    expect(await authenticateEmail('login', email, password)).toBe('failed');
    expect(await authenticateEmail('login', email, password)).toBe('failed');
    vi.stubGlobal('window', { location: { origin: 'https://app.example.test' } });
    mocks.signUp.mockResolvedValueOnce({ data: { user, session: null } })
      .mockResolvedValueOnce({ error: { code: 'weak_password' } });
    expect(await authenticateEmail('signup', email, password)).toBe('sent');
    expect(mocks.signUp).toHaveBeenCalledWith({ email, password, options: { emailRedirectTo: 'https://app.example.test/' } });
    expect(await authenticateEmail('signup', email, password)).toBe('weak');
  });

  it('handles password recovery and Google PKCE even in email-code mode, without forwarding invites', async () => {
    const origin = 'https://app.example.test';
    const replaceState = vi.fn();
    vi.stubGlobal('window', { location: { origin, href: origin + '/?code=exchange&sb_flow_id=flow#invite=sensitive' },
      history: { state: null, replaceState } });
    mocks.signInWithOAuth.mockResolvedValue({ data: { url: 'https://provider.example.test/authorize' } });
    expect(await startGoogle()).toBe(true);
    expect(mocks.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google', options: { redirectTo: origin + '/', queryParams: { prompt: 'select_account' } },
    });
    mocks.resetPasswordForEmail.mockResolvedValue({ error: null });
    expect(await authenticateEmail('reset', email, '')).toBe('sent');
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith(email, { redirectTo: origin + '/' });
    const user = { id: 'recovered', email, email_confirmed_at: 'now' };
    mocks.exchangeCodeForSession.mockResolvedValue({ data: { session: {}, user, redirectType: 'recovery' } });
    expect(await finishAuthRedirect(await browserClient())).toEqual({ recoveryId: 'recovered' });
    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith('exchange', { flowId: 'flow' });
    expect(replaceState).toHaveBeenCalledWith(null, '', '/#invite=sensitive');
    mocks.updateUser.mockResolvedValue({ data: { user } });
    expect(await savePassword('new test password')).toBe(true);
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: 'new test password' });
  });

  it('requires provider availability and explicit opt-in for SMS and fails closed when discovery fails', async () => {
    const settings = { external: { google: true, phone: true }, phone_autoconfirm: false };
    const fetchSettings = vi.fn().mockImplementation(async () => Response.json(settings));
    vi.stubGlobal('fetch', fetchSettings);
    const signal = new AbortController().signal;
    expect(await availableProviders(signal)).toEqual({ google: true, phone: false });
    vi.stubEnv('NEXT_PUBLIC_AUTH_PHONE_ENABLED', 'true');
    expect(await availableProviders(signal)).toEqual({ google: true, phone: true });
    settings.phone_autoconfirm = true;
    expect((await availableProviders(signal)).phone).toBe(false);
    fetchSettings.mockRejectedValue(new Error('offline'));
    expect(await availableProviders(signal)).toEqual({ google: false, phone: false });
  });

  it('sends only explicitly enabled international SMS and verifies the correct channel', async () => {
    const phone = '+919876543210';
    expect(await requestCode(phone, true)).toBe('failed');
    vi.stubEnv('NEXT_PUBLIC_AUTH_PHONE_ENABLED', 'true');
    expect(await requestCode('9876543210', true)).toBe('failed');
    expect(mocks.signInWithOtp).not.toHaveBeenCalled();
    mocks.signInWithOtp.mockResolvedValue({ error: null });
    expect(await requestCode(phone, true)).toBe('sent');
    expect(mocks.signInWithOtp).toHaveBeenCalledWith({ phone, options: { channel: 'sms', shouldCreateUser: true } });
    const user = { id: 'guest', phone, phone_confirmed_at: 'now' };
    mocks.verifyOtp.mockResolvedValue({ data: { user, session: { access_token: 'access' } } });
    expect(await verifyCode(phone, '123456', true)).toBe(true);
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ phone, token: '123456', type: 'sms' });
  });

  it('requests a sign-in code with opt-in account creation, including resend', async () => {
    mocks.signInWithOtp.mockResolvedValue({ error: null });
    await expect(requestCode(email)).resolves.toBe('sent');
    await expect(requestCode(email)).resolves.toBe('sent');
    expect(mocks.signInWithOtp).toHaveBeenCalledTimes(2);
    expect(mocks.signInWithOtp).toHaveBeenLastCalledWith({ email, options: { shouldCreateUser: true } });
  });

  it('uses only the current origin for links and strips the callback code before PKCE exchange', async () => {
    vi.stubEnv('NEXT_PUBLIC_AUTH_EMAIL_MODE', 'link');
    const origin = 'http://127.0.0.1:3000';
    const replaceState = vi.fn();
    vi.stubGlobal('window', { location: { origin, href: origin + '/?code=only-once&view=groups' }, history: { state: {}, replaceState } });
    mocks.signInWithOtp.mockResolvedValue({ error: null });
    expect(await requestCode(email)).toBe('sent');
    expect(mocks.signInWithOtp).toHaveBeenCalledWith({ email, options: { shouldCreateUser: true, emailRedirectTo: origin + '/' } });
    mocks.exchangeCodeForSession.mockResolvedValue({ data: { session: {}, user: { id: 'user', email, email_confirmed_at: 'now' } }, error: null });
    expect(await finishAuthRedirect(await browserClient())).toBeUndefined();
    expect(replaceState).toHaveBeenCalledWith({}, '', '/?view=groups');
    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith('only-once');
    expect(replaceState.mock.invocationCallOrder[0]).toBeLessThan(mocks.exchangeCodeForSession.mock.invocationCallOrder[0]);
  });

  it('rejects expired email links without echoing provider errors', async () => {
    vi.stubEnv('NEXT_PUBLIC_AUTH_EMAIL_MODE', 'link');
    vi.stubGlobal('window', { location: { href: 'http://localhost:3000/#error=expired&error_description=private' },
      history: { state: null, replaceState: vi.fn() } });
    expect((await finishAuthRedirect(await browserClient()))?.error).toMatch(/new link/);
    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled();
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
    const user = { id: 'verified-id', email, email_confirmed_at: '2026-01-01T00:00:00Z' };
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
