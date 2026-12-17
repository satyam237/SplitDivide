import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const provider = 'https://splitdvide.example.test';
const email = 'member@example.test';
const password = 'synthetic test password';
const phone = '+919876543210';
const account = randomUUID();

/** Exercise the real Supabase browser SDK with synthetic provider responses. No messages are sent. */
async function mockAuth(page: Page, origin: string, optional = false) {
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, PUT, OPTIONS' };
  const confirmed = new Date().toISOString();
  const user = { id: account, email, email_confirmed_at: confirmed };
  const requests: string[] = [];
  await page.route(`${provider}/auth/v1/**`, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.split('/').pop();
    if (request.method() === 'OPTIONS') return route.fulfill({ headers, json: {} });
    if (path === 'settings') return route.fulfill({ headers, json: {
      external: { google: optional, phone: optional, email: true }, phone_autoconfirm: false,
    } });
    requests.push(path ?? '');
    if (path === 'authorize') {
      expect(url.searchParams.get('provider')).toBe('google');
      expect(url.searchParams.get('prompt')).toBe('select_account');
      expect(url.searchParams.get('redirect_to')).toBe(origin + '/');
      expect(url.searchParams.get('code_challenge')).toBeTruthy();
      // WebKit cannot fulfill synthetic 302 responses through Playwright routing.
      const target = origin + '/?code=google-callback';
      return route.fulfill({ headers: { ...headers, 'content-type': 'text/html' },
        body: `<!doctype html><script>location.replace(${JSON.stringify(target)})</script>` });
    }
    const body = request.postDataJSON();
    if (path === 'signup') {
      expect(body).toMatchObject({ email, password });
      return route.fulfill({ headers, json: { id: account, email } });
    }
    if (path === 'recover') {
      expect(body.email).toBe(email);
      expect(body.code_challenge).toBeTruthy();
      return route.fulfill({ headers, json: {} });
    }
    if (path === 'user') {
      expect(request.method()).toBe('PUT');
      expect(body.password).toBe(password);
      return route.fulfill({ headers, json: user });
    }
    if (path === 'otp') {
      expect(body).toMatchObject({ phone, channel: 'sms' });
      return route.fulfill({ headers, json: {} });
    }
    const mobile = path === 'verify';
    if (mobile) expect(body).toMatchObject({ phone, token: '123456', type: 'sms' });
    else if (url.searchParams.get('grant_type') === 'pkce') {
      expect(body.code_verifier).toBeTruthy();
      expect(body.auth_code).toMatch(/^(google|recovery)-callback$/);
    } else {
      expect(path).toBe('token');
      expect(url.searchParams.get('grant_type')).toBe('password');
      expect(body.email).toBe(email);
      if (body.password !== password) return route.fulfill({ headers, status: 400,
        json: { error_code: 'invalid_credentials', msg: 'private provider detail' } });
    }
    const iat = Math.floor(Date.now() / 1000);
    const claims = { sub: account, session_id: randomUUID(), iat, exp: iat + 3600, role: 'authenticated' };
    const token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
    return route.fulfill({ headers, json: { access_token: token, refresh_token: randomUUID(), expires_in: 3600,
      token_type: 'bearer', user: mobile ? { id: account, phone, phone_confirmed_at: confirmed } : user } });
  });
  await page.route('**/api/shared/ledger', route => route.fulfill({ json: { profile: 'Tester', groups: [], personal: [] } }));
  await page.routeWebSocket(`${provider.replace('https:', 'wss:')}/**`, () => {});
  await page.goto('/');
  await expect(page.getByLabel('Email address')).toBeVisible();
  return requests;
}

test('password login and setting a password work without optional providers', async ({ page, baseURL }) => {
  await mockAuth(page, baseURL!);
  await expect(page.getByRole('button', { name: /Google|phone number/ })).toHaveCount(0);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('incorrect');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(/Check your email and password/)).toBeVisible();
  await expect(page.getByText('private provider detail')).toHaveCount(0);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('link', { name: 'Shared profile' }).click();
  await page.getByRole('button', { name: 'Set or change password' }).click();
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByText('Password updated.')).toBeVisible();
});

test('Personal waits for private storage before accepting records and can recheck without signing out', async ({ page, baseURL }) => {
  await mockAuth(page, baseURL!);
  let personalEnabled = false;
  await page.route('**/api/shared/ledger', route => route.fulfill({
    json: { profile: 'Tester', groups: [], personal: [], personalEnabled },
  }));
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('link', { name: 'Personal', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Personal records need a server update' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add record', disabled: false })).toHaveCount(0);
  personalEnabled = true;
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.getByRole('button', { name: 'Add record' }).first().click();
  await expect(page.getByRole('dialog', { name: 'New record' })).toBeVisible();
});

test('signup without a confirmed session asks for confirmation and discards the password', async ({ page, baseURL }) => {
  await mockAuth(page, baseURL!);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByLabel('One-time code')).toBeVisible();
  await expect(page.locator('input[name=password]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Shared profile' })).toHaveCount(0);
});

test('recovery exchange opens a password editor before fetching the ledger', async ({ page, baseURL }) => {
  const requests = await mockAuth(page, baseURL!);
  let reads = 0;
  page.on('request', request => { if (request.url().endsWith('/api/shared/ledger')) reads++; });
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.goto('/?code=recovery-callback');
  await page.getByLabel('New password', { exact: true }).fill(password);
  expect(reads).toBe(0);
  await expect(page).toHaveURL(baseURL! + '/');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByRole('link', { name: 'Shared profile' })).toBeVisible();
  expect(requests).toEqual(['recover', 'token', 'user']);
});

test('Google completes a PKCE callback in email-code mode', async ({ page, baseURL }) => {
  const requests = await mockAuth(page, baseURL!, true);
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByRole('link', { name: 'Shared profile' })).toBeVisible();
  await expect(page).toHaveURL(baseURL! + '/');
  expect(requests).toEqual(['authorize', 'token']);
});

test('a denied OAuth return is scrubbed and Google can be retried from signup', async ({ page, baseURL }) => {
  const requests = await mockAuth(page, baseURL!, true);
  await page.goto('/?error=access_denied&error_description=private');
  await expect(page.getByText(/cancelled or denied/)).toBeVisible();
  await expect(page).toHaveURL(baseURL! + '/');
  expect(requests).toEqual([]);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByRole('link', { name: 'Shared profile' })).toBeVisible();
  expect(requests).toEqual(['authorize', 'token']);
});

test('mobile phone sign-in requires a country code and a verified SMS code', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const requests = await mockAuth(page, baseURL!, true);
  await page.getByRole('button', { name: 'Use a phone number' }).click();
  await page.getByLabel('Phone number').fill('9876543210');
  await page.getByRole('button', { name: 'Send SMS code' }).click();
  await expect(page.getByText(/starting with/)).toBeVisible();
  expect(requests).toEqual([]);
  await page.getByLabel('Phone number').fill('+91 98765 43210');
  await page.getByRole('button', { name: 'Send SMS code' }).click();
  await page.getByLabel('One-time code').fill('123456');
  await page.getByRole('button', { name: 'Verify code' }).click();
  await page.getByRole('link', { name: 'Shared profile' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set or change password' })).toHaveCount(0);
  expect(requests).toEqual(['otp', 'verify']);
});
