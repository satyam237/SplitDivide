import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { expect, test as base, type Page, type WebSocketRoute } from '@playwright/test';
import type { Account } from '../../src/contracts/shared';
import { accountTopic, ledgerHint } from '../../src/contracts/sync';
import { createSharedStore, type Connection } from '../../src/server/store/store';
import { createScheduleHandler, createSocialHandler, createSyncHandler } from '../../src/server/sync/handlers';
import { createScheduleStore } from '../../src/server/store/schedule';
import { createSocialStore } from '../../src/server/store/social';

const provider = 'https://splitdvide.example.test';
const people = {
  'owner@example.test': { id: randomUUID(), displayName: 'Satyam' },
  'guest@example.test': { id: randomUUID(), displayName: 'Rahul' },
  'outsider@example.test': { id: randomUUID(), displayName: 'Outsider' },
};

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

async function exerciseGroupPeople(owner: Page, guest: Page, outsider: Page, groupPath: string) {
  // Rahul is an invite-link member. Only he and Outsider are direct friends.
  await guest.goto('/?view=social&tab=friends');
  await guest.getByRole('button', { name: 'Create friend invite link' }).click();
  const friendInvite = await guest.getByLabel('Friend invite link').inputValue();
  await outsider.goto(friendInvite);
  await outsider.getByRole('button', { name: 'Add friend' }).click();
  await expect(outsider.locator('.friend-row')).toContainText('Rahul');

  await outsider.goto(friendInvite);
  await expect(outsider.getByRole('status').filter({ hasText: 'Friend already added.' })).toBeVisible();
  await expect(outsider.getByRole('dialog', { name: 'Confirm friend invite' })).toHaveCount(0);
  await expect(outsider).not.toHaveURL(/#friend=/);
  await outsider.goto('/?view=social&tab=friends');
  await expect(outsider.locator('.friend-row')).toHaveCount(1);

  // Combine a friend with a public directory selection on a phone-sized screen.
  await outsider.setViewportSize({ width: 390, height: 844 });
  await outsider.getByRole('main').getByRole('button', { name: 'New group' }).click();
  const create = outsider.getByRole('dialog', { name: 'New group' });
  await create.getByLabel('Group name').fill('Next trip');
  await create.getByRole('checkbox', { name: /Rahul/ }).check();
  await create.getByLabel('Search friends and directory').fill('@owner.test');
  await create.getByRole('checkbox', { name: /Directory.*owner\.test/ }).check();
  await expect(create.getByRole('button', { name: 'Deselect Rahul' })).toBeVisible();
  await create.getByRole('button', { name: 'Create group' }).click();
  await expect(outsider.getByRole('heading', { name: 'Next trip' })).toBeVisible();
  await outsider.getByRole('link', { name: 'Members' }).click();
  await expect(outsider.getByText('Invitation pending')).toBeVisible();

  const members = `/${groupPath}&tab=members`;
  await Promise.all([guest.goto(members), owner.goto(members)]);
  await expect(guest.getByText('Only the owner can add people.')).toBeVisible();
  await expect(guest.getByRole('button', { name: 'Add member' })).toHaveCount(0);
  await owner.getByRole('button', { name: 'Group permissions' }).click();
  await expect(guest.getByRole('button', { name: 'Group settings' })).toHaveCount(0);
  await owner.getByLabel('Let all members add people').check();
  await owner.getByLabel('Let all members edit group details').check();
  await owner.getByRole('button', { name: 'Save permissions' }).click();
  await guest.getByRole('button', { name: 'Group settings' }).click();
  const settings = guest.getByRole('dialog', { name: 'Group settings' });
  await expect(settings.getByRole('button', { name: 'Delete group' })).toHaveCount(0);
  await expect(settings.getByRole('button', { name: 'Group permissions' })).toHaveCount(0);
  await settings.getByLabel('Description').fill('Summer trip');
  await expect(settings.getByRole('switch', { name: 'Round new expenses' })).toHaveCount(0);
  await settings.getByRole('button', { name: 'Save settings' }).click();
  await expect(owner.getByText('Summer trip')).toBeVisible();
  await guest.getByRole('button', { name: 'Add member' }).click();
  const add = guest.getByRole('dialog', { name: 'Add member' });
  await expect(add.getByRole('checkbox', { name: /Satyam/ })).toHaveCount(0);
  await add.getByRole('checkbox', { name: /Outsider/ }).check();
  await add.getByRole('button', { name: 'Add member' }).click();
  await expect(owner.getByRole('button', { name: 'Add Outsider as friend' })).toBeVisible();

  await owner.goto('/');
  await expect(owner.getByText('Outsider invited you to Next trip')).toBeVisible();
  await owner.getByRole('button', { name: 'Join group' }).click();
  await expect(outsider.getByText('Invitation pending')).toHaveCount(0);
  await owner.getByRole('link', { name: /Next trip/ }).click();
  await owner.getByRole('link', { name: 'Members', exact: true }).click();
  await owner.getByRole('button', { name: 'Add Outsider as friend' }).click();
  await expect(owner.getByRole('button', { name: 'Cancel friend request to Outsider' })).toBeVisible();
  await outsider.goto('/?view=social&tab=friends');
  await outsider.getByRole('button', { name: 'Accept friend request from Satyam' }).click();
  await expect(outsider.getByRole('region', { name: 'Friend requests' })).toHaveCount(0);
  await owner.reload();
  await expect(owner.locator('.people-row').filter({ hasText: 'Outsider' })).toContainText('Friends');

  await owner.goto(members);
  await owner.getByRole('button', { name: 'Group settings' }).click();
  await owner.getByRole('dialog').getByRole('button', { name: 'Group permissions' }).click();
  await owner.getByLabel('Make Rahul an admin').check();
  await owner.getByRole('button', { name: 'Save permissions' }).click();
  await expect(guest.getByText('Admin', { exact: true })).toBeVisible();
  await guest.getByRole('button', { name: 'Group settings' }).click();
  await settings.getByRole('button', { name: 'Delete group' }).click();
  const confirm = guest.getByRole('dialog', { name: 'Delete group' });
  await confirm.getByRole('checkbox').check();
  await confirm.getByRole('button', { name: 'Delete group' }).click();
  await expect(guest).toHaveURL(/view=groups/);
  await expect(owner.getByRole('heading', { name: 'Group unavailable' })).toBeVisible();
}


type SharedApp = {
  pages: Page[];
  signIn: (page: Page, email: keyof typeof people, path?: string) => Promise<void>;
  channels: Map<WebSocketRoute, { topic: string; join: string; device: number }>;
  tokens: Map<string, Account>;
  social: ReturnType<typeof createSocialHandler>;
  packets: string[];
  reads: number[];
  delivered: number[];
  faults: {
    disconnected?: boolean;
    dropPaymentResponse?: boolean;
    failOutsiderRefresh?: boolean;
    delayedRead?: { arrived: ReturnType<typeof deferred>; release: ReturnType<typeof deferred> };
  };
};

const test = base.extend<{ app: SharedApp }>({ app: async ({ browser, baseURL }, runTest) => {
  const db = await PGlite.create();
  const contexts = await Promise.all(Array.from({ length: 4 }, () => browser.newContext({ baseURL })));
  try {
    await db.exec(await readFile('db/test_supabase_fixture.sql', 'utf8'));
    const files = await readdir('supabase/migrations');
    for (const file of files.filter(name => name.endsWith('.sql')).sort())
      await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));
    const connection = (client: Pick<PGlite, 'query'>): Connection => ({
      query: async <Row extends object>(sql: string, params?: Parameters<Connection['query']>[1]) =>
        (await client.query<Row>(sql, params)).rows,
    });
    const database: import('../../src/server/store/store').Database = {
      ...connection(db), transaction: fn => db.transaction(tx => fn(connection(tx))),
    };
    const store = createSharedStore(database);
    const tokens = new Map<string, Account>();
    const deps = { enabled: () => true, authenticate: async (token: string) => tokens.get(token) ?? null, store: () => store };
    const ledger = createSyncHandler(deps, 'ledger');
    const invites = createSyncHandler(deps, 'invites');
    const social = createSocialHandler({ ...deps, social: createSocialStore(database) });
    const schedule = createScheduleHandler({ ...deps, schedule: createScheduleStore(database) });
    const packets: string[] = [];
    let dropMessage = true;
    const channels = new Map<WebSocketRoute, { topic: string; join: string; device: number }>();
    const reads = [0, 0, 0, 0];
    const delivered = [0, 0, 0, 0];
    const faults: SharedApp['faults'] = {};

    async function fanout() {
      // The migration enqueues opaque hints from the real SQL transaction. This
      // bridges them to mocked provider sockets; Supabase itself is not contacted.
      const { rows } = await db.query<{ topic: string; event: string; payload: object }>('DELETE FROM realtime.messages RETURNING topic, event, payload');
      for (const { topic, event, payload } of rows) {
        expect(event).toBe(ledgerHint);
        expect(payload).toEqual({});
        for (const [socket, listener] of channels) if (listener.topic === `realtime:${topic}`) {
          socket.send(JSON.stringify([listener.join, null, listener.topic, 'broadcast', { type: 'broadcast', event, payload }]));
          delivered[listener.device]++;
        }
      }
    }

    const pages = await Promise.all(contexts.map(async (context, device) => {
      await context.route(`${provider}/auth/v1/**`, async route => {
        const incoming = route.request();
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
          'access-control-allow-methods': 'GET, POST, OPTIONS' };
        const endpoint = new URL(incoming.url()).pathname;
        if (incoming.method() === 'OPTIONS' || endpoint.endsWith('/logout') || endpoint.endsWith('/otp')) {
          return route.fulfill({ json: {}, headers });
        }
        if (endpoint.endsWith('/settings')) return route.fulfill({ json: { external: {} }, headers });
        expect(endpoint).toBe('/auth/v1/verify');
        const { email, token } = incoming.postDataJSON() as { email: keyof typeof people; token: string };
        expect(token).toBe('123456');
        const account = people[email];
        const session = randomUUID();
        const iat = Math.floor(Date.now() / 1000);
        const access_token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: account.id, role: 'authenticated', iat, exp: iat + 3600, session_id: session })).toString('base64url')}.signature`;
        tokens.set(access_token, account);
        return route.fulfill({ headers, json: { access_token, expires_in: 3600, refresh_token: session,
          token_type: 'bearer', user: { id: account.id, email, email_confirmed_at: '2026-01-01T00:00:00Z' } } });
      });
      await context.routeWebSocket('wss://splitdvide.example.test/realtime/v1/websocket**', socket => {
        socket.onClose(() => { channels.delete(socket); });
        if (device === 1 && faults.disconnected) { socket.close({ code: 1000 }); return; }
        socket.onMessage(message => {
          const [join, ref, topic, event, payload] = JSON.parse(message.toString());
          if (event === 'phx_join') {
            const account = tokens.get(payload.access_token);
            expect(topic).toBe(`realtime:${accountTopic(account!.id)}`);
            expect(payload.config.private).toBe(true);
            channels.set(socket, { join, topic, device });
          }
          if (event === 'phx_leave') channels.delete(socket);
          socket.send(JSON.stringify([join, ref, topic, 'phx_reply', { status: 'ok', response: {} }]));
        });
      });
      await context.route('**/api/shared/**', async route => {
        const incoming = route.request();
        const method = incoming.method();
        const path = new URL(incoming.url()).pathname;
        const handler = path.endsWith('/ledger') ? ledger : path.endsWith('/social') ? social
          : path.endsWith('/schedule') ? schedule : invites;
        const body = incoming.postData() ?? undefined;
        if (method === 'GET' && path.endsWith('/ledger')) {
          reads[device]++;
          if (device === 3 && faults.failOutsiderRefresh) {
            faults.failOutsiderRefresh = false;
            return route.fulfill({ status: 503, json: { code: 'unavailable' } });
          }
        }
        const result = await handler(new Request(incoming.url(), { method, headers: await incoming.allHeaders(), body }));
        if (handler === social && body && JSON.parse(body).type === 'send') {
          packets.push(body);
          if (dropMessage && result.ok) {
            dropMessage = false;
            return route.abort('failed');
          }
        }
        if (method === 'POST' && handler !== social) await fanout();
        if (device === 1 && method === 'GET' && path.endsWith('/ledger') && faults.delayedRead) {
          const hold = faults.delayedRead;
          faults.delayedRead = undefined;
          hold.arrived.resolve();
          await hold.release.promise;
        }
        if (faults.dropPaymentResponse && method === 'POST' && body?.includes('recordPayment')) {
          faults.dropPaymentResponse = false;
          return route.abort('failed');
        }
        await route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() }).catch(() => {});
      });
      return context.newPage();
    }));

    async function signIn(page: Page, email: keyof typeof people, path = '/') {
      await page.goto(path);
      await page.getByRole('button', { name: 'Use an email code' }).click();
      await page.getByLabel('Email address').fill(email);
      await page.getByRole('button', { name: 'Send code' }).click();
      await page.getByLabel('One-time code').fill('123456');
      await page.getByRole('button', { name: 'Verify code' }).click();
      if (path === '/') await expect(page.getByRole('heading', { name: /Hi,/ })).toBeVisible();
    }

    await runTest({ pages, signIn, channels, tokens, social, packets, reads, delivered, faults });
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    await db.close();
  }
} });

test('private hints converge across devices and accounts; stale, rejected and disconnected reads are safe',
  async ({ app, baseURL, request }) => {
    test.setTimeout(90_000);
    const { pages, signIn, channels, tokens, social, packets, reads, delivered, faults } = app;
    // Exercise Next's actual route in addition to the injected integration handler.
    const denied = await request.get('/api/shared/ledger');
    expect(denied.status()).toBe(401);
    expect(denied.headers()['cache-control']).toContain('no-store');
    expect((await request.post('/api/shared/invites', { headers: { Origin: 'https://foreign.example' }, data: {} })).status()).toBe(403);
    expect((await request.post('/api/shared/invites', { headers: { Origin: baseURL! }, data: {} })).status()).toBe(401);
    expect((await request.post('/api/shared/social', { headers: { Origin: baseURL! }, data: {} })).status()).toBe(401);

    const [owner, device, guest, outsider] = pages;
    await signIn(owner, 'owner@example.test');
    await signIn(device, 'owner@example.test');
    await signIn(outsider, 'outsider@example.test');
    await expect.poll(() => channels.size).toBe(3);
    await owner.getByRole('button', { name: 'Create your first group' }).click();
    await owner.getByLabel('Group name').fill('Goa live');
    await owner.getByLabel('Friends’ names').fill('Rahul, Priya');
    await owner.getByRole('button', { name: 'Create group' }).click();
    await expect(owner.getByRole('heading', { name: 'Goa live' })).toBeVisible();
    await expect(device.getByRole('link', { name: /Goa live/ })).toBeVisible();
    await expect(outsider.getByText('Goa live')).toHaveCount(0);
    const groupPath = new URL(owner.url()).search;
    await outsider.goto(`/${groupPath}`);
    await expect(outsider.getByRole('heading', { name: 'Group unavailable' })).toBeVisible();
    await owner.getByRole('link', { name: 'Members' }).click();
    await owner.getByRole('button', { name: 'Manage invite for Rahul' }).click();
    await owner.getByRole('button', { name: 'Create invite link' }).click();
    const link = owner.getByLabel('Invite link');
    await expect(link).toBeVisible();
    const revoked = await link.inputValue();
    await owner.getByRole('button', { name: 'Revoke current link' }).click();
    await expect(link).toHaveCount(0);
    await owner.getByRole('button', { name: 'Create invite link' }).click();
    await expect(link).toBeVisible();
    const invite = await link.inputValue();
    expect(invite).not.toBe(revoked);
    expect(new URL(invite).search).toBe('');
    await owner.getByRole('button', { name: 'Close' }).click();
    await outsider.goto(revoked);
    await outsider.getByRole('button', { name: 'Join group' }).click();
    await expect(outsider.getByRole('alert')).toContainText('this invite is no longer valid');
    await outsider.getByRole('button', { name: 'Close' }).click();
    await guest.goto(invite);
    await guest.getByRole('button', { name: 'Use an email code' }).click();
    await guest.getByLabel('Email address').fill('guest@example.test');
    await guest.getByRole('button', { name: 'Send code' }).click();
    await guest.getByLabel('One-time code').fill('123456');
    await guest.getByRole('button', { name: 'Verify code' }).click();
    await expect(guest.getByRole('dialog', { name: 'Confirm group invite' })).toBeVisible();
    await guest.getByRole('button', { name: 'Join group' }).click();
    await expect(guest.getByRole('link', { name: /Goa live/ })).toBeVisible();
    expect(new URL(guest.url()).hash).toBe('');
    await expect(owner.getByRole('button', { name: 'Manage invite for Rahul' })).toHaveCount(0);

    await device.getByRole('link', { name: /Goa live/ }).click();
    await guest.getByRole('link', { name: /Goa live/ }).click();
    const hold = { arrived: deferred(), release: deferred() };
    faults.delayedRead = hold;
    await device.evaluate(() => window.dispatchEvent(new Event('focus')));
    await hold.arrived.promise;
    await owner.getByRole('button', { name: 'Add expense' }).first().click();
    await owner.getByLabel('Amount (INR)').fill('3000');
    await owner.getByLabel('Description').fill('Hotel live');
    await owner.getByRole('button', { name: 'Save ₹3,000' }).click();
    await expect(device.getByText('Hotel live')).toBeVisible();
    hold.release.resolve();
    await expect(guest.getByText('Hotel live')).toBeVisible();
    await expect(device.getByText('Hotel live')).toBeVisible();

    // Only the owner can select a route. The invited member sees it via a private hint.
    await guest.getByRole('link', { name: 'Balances' }).click();
    await expect(guest.getByText('Direct payments')).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Settle through me' })).toHaveCount(0);
    await owner.getByRole('link', { name: 'Balances' }).click();
    await owner.getByRole('button', { name: 'Settle through me' }).click();
    await owner.getByRole('button', { name: 'Confirm settle through me' }).click();
    await expect(guest.getByText('Settling through Satyam')).toBeVisible();
    await expect(guest.getByText('Pay ₹1,000 to Satyam.')).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Switch to direct' })).toHaveCount(0);

    // Hold the second device offline, then recover by rejoining (no page reload).
    faults.disconnected = true;
    for (const [socket, listener] of channels) if (listener.device === 1) {
      channels.delete(socket);
      socket.close({ code: 1000 });
    }
    await guest.getByRole('button', { name: 'Record payment' }).click();
    await guest.getByLabel('Amount paid (INR)').fill('200');
    faults.dropPaymentResponse = true;
    await guest.getByRole('dialog').getByRole('button', { name: 'Record payment' }).click();
    await expect(guest.getByRole('alert')).toContainText('Couldn’t reach shared sync');
    await guest.getByRole('dialog').getByRole('button', { name: 'Record payment' }).click();
    await expect(guest.getByRole('dialog')).toHaveCount(0);
    faults.disconnected = false;
    await expect.poll(() => [...channels.values()].some(listener => listener.device === 1), { timeout: 25_000 }).toBe(true);
    await expect(device.getByText('Rahul paid You')).toHaveCount(1);
    await expect(owner.getByText('Paid ₹200 on this route')).toBeVisible();
    await expect(guest.getByText('Pay ₹800 to Satyam.')).toBeVisible();
    await owner.getByRole('button', { name: 'Switch to direct' }).click();
    await owner.getByRole('button', { name: 'Confirm direct payments' }).click();
    await expect(guest.getByText('Direct payments')).toBeVisible();
    await expect(guest.getByText('₹800', { exact: true }).first()).toBeVisible();
    await expect(owner.getByRole('heading', { name: 'Goa live' })).toBeVisible();
    expect(delivered[3]).toBe(0);
    expect(delivered.slice(0, 3).every(count => count > 0)).toBe(true);
    expect(reads.every(count => count > 0)).toBe(true);

    // Client clock: no interval while healthy, foreground fallback after a failed GET,
    // and no additional poll once fresh data is confirmed again.
    await outsider.clock.install();
    const healthyReads = reads[3];
    await outsider.clock.runFor(15_200);
    expect(reads[3]).toBe(healthyReads);
    faults.failOutsiderRefresh = true;
    await outsider.evaluate(() => window.dispatchEvent(new Event('focus')));
    await outsider.clock.runFor(100);
    await expect(outsider.getByText('Couldn’t refresh. Showing the last confirmed ledger.')).toBeVisible();
    await outsider.clock.runFor(15_200);
    await expect(outsider.getByText('Couldn’t refresh. Showing the last confirmed ledger.')).toHaveCount(0);
    expect(reads[3]).toBe(healthyReads + 2);
    await outsider.clock.runFor(15_200);
    expect(reads[3]).toBe(healthyReads + 2);

    // A private expense fans out to the owner's other session, never to group members.
    for (const page of [owner, device, guest]) {
      await page.getByRole('link', { name: 'Personal', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Personal expenses' })).toBeVisible();
    }
    const guestHints = delivered[2];
    await owner.getByRole('button', { name: 'Add record' }).first().click();
    const form = owner.getByRole('dialog', { name: 'New record' });
    await form.getByLabel('Amount (INR)').fill('95.50');
    await form.getByLabel('Reason').fill('Private breakfast');
    await form.getByRole('button', { name: 'Add record' }).click();
    await expect(device.getByRole('button', { name: /Private breakfast/ })).toContainText('₹95.5');

    // A live update must not replace the version behind an open edit form.
    for (const page of [owner, device]) {
      await page.getByRole('button', { name: /Private breakfast/ }).click();
      await page.getByRole('button', { name: 'Edit record' }).click();
    }
    await device.getByLabel('Amount (INR)').fill('110');
    await device.getByRole('button', { name: 'Save changes' }).click();
    await expect(device.getByRole('button', { name: /Private breakfast/ })).toContainText('₹110');
    await expect(owner.locator('.personal-summary')).toContainText('₹110');
    await owner.getByLabel('Amount (INR)').fill('120');
    await owner.getByRole('button', { name: 'Save changes' }).click();
    await expect(owner.getByRole('alert')).toContainText('This record changed on another device');
    await owner.keyboard.press('Escape');
    await expect(owner.getByRole('button', { name: /Private breakfast/ })).toContainText('₹110');
    await expect(guest.getByText('Private breakfast')).toHaveCount(0);
    expect(delivered[2]).toBe(guestHints);
    await owner.getByRole('link', { name: 'Social', exact: true }).click();
    await owner.getByRole('link', { name: /Goa live/ }).click();

    await device.locator('.sidebar').getByRole('link', { name: 'Shared profile' }).click();
    await device.getByRole('button', { name: /contact details & privacy/ }).click();
    const settings = device.getByRole('dialog', { name: 'Account' });
    await settings.getByLabel('Username', { exact: true }).fill('owner.test');
    await settings.getByLabel('Description (optional)', { exact: true }).fill('Chasing good food and mountain trails.');
    await settings.getByLabel('Phone number', { exact: true }).fill('+91 98765 43210');
    await settings.getByRole('switch', { name: 'Username visible to others' }).check();
    await settings.getByRole('button', { name: 'Save account' }).click();
    await expect(settings).toBeHidden();
    const openChat = async (page: Page, name: string) => {
      await page.getByRole('link', { name: 'Social', exact: true }).click();
      await page.getByRole('link', { name: 'Friends', exact: true }).click();
      await expect(page.locator('.friend-row')).toHaveCount(1);
      await page.locator('.friend-row').filter({ hasText: name }).click();
      await expect(page.getByRole('log')).toBeVisible();
    };
    await Promise.all([openChat(owner, 'Rahul'), openChat(guest, 'Satyam'), openChat(device, 'Rahul')]);
    await expect(guest.getByText('@owner.test')).toBeVisible();
    await expect(guest.getByText('+91 98765 43210')).toHaveCount(0);
    await guest.getByRole('link', { name: 'View Satyam’s profile' }).click();
    const satyamProfile = guest.locator('.friend-profile');
    await expect(guest.getByRole('heading', { name: 'Satyam', exact: true })).toBeVisible();
    await expect(satyamProfile.getByText('@owner.test', { exact: true })).toBeVisible();
    await expect(satyamProfile.getByText('Chasing good food and mountain trails.')).toBeVisible();
    await expect(satyamProfile.getByRole('heading', { name: 'Common groups' })).toBeVisible();
    await expect(guest.getByRole('link', { name: /Goa live/ })).toBeVisible();
    await expect(guest.getByText('owner@example.test')).toHaveCount(0);
    await expect(guest.getByText('+91 98765 43210')).toHaveCount(0);
    await expect(guest.getByText('Private', { exact: true })).toHaveCount(0);
    await guest.getByRole('link', { name: 'Back to chat' }).click();
    await expect(guest.getByRole('log')).toBeVisible();
    const first = 'Please bring the blue folder';
    const reply = 'Already packed 🧳';
    await owner.getByLabel('Message Rahul', { exact: true }).fill(first);
    await owner.getByRole('button', { name: 'Send', exact: true }).click();
    for (const page of [guest, device, owner]) {
      await expect(page.getByRole('log').getByText(first, { exact: true })).toHaveCount(1, { timeout: 12000 });
    }
    await guest.getByLabel('Message Satyam', { exact: true }).fill(reply);
    await guest.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(owner.locator('.incoming').getByText(reply)).toBeVisible({ timeout: 12000 });
    await device.reload();
    await expect(device.getByRole('log').getByText(reply)).toBeVisible();
    expect(packets).toHaveLength(2);
    for (const secret of [first, reply]) expect(packets.join('')).not.toContain(secret);
    const outsiderToken = [...tokens].find(([, person]) => person.id === people['outsider@example.test'].id)![0];
    const deniedThread = await social(new Request(baseURL + '/api/shared/social', {
      method: 'POST', headers: { Origin: baseURL!, Authorization: 'Bearer ' + outsiderToken,
        'Content-Type': 'application/json', 'X-Splitdvide-Account': people['outsider@example.test'].id },
      body: JSON.stringify({ type: 'conversation', peerId: new URL(owner.url()).searchParams.get('friend') }),
    }));
    expect(deniedThread.status).toBe(403);
    await device.locator('.sidebar').getByRole('link', { name: 'Shared profile' }).click();
    await device.getByRole('button', { name: 'Sign out' }).click();
    await expect(device.getByLabel('Email address')).toBeVisible();
    await signIn(device, 'outsider@example.test');
    await device.locator('.sidebar').getByRole('link', { name: 'Shared profile' }).click();
    await expect(device.getByText('Finish account setup')).toBeVisible();
    await expect(device.getByText('@owner.test')).toHaveCount(0);
    await expect(device.getByText(reply)).toHaveCount(0);
    expect(await device.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('splitdvide:')))).toEqual([]);
    await test.step('shared member picker, delegated adds and friendship consent', () =>
      exerciseGroupPeople(owner, guest, outsider, groupPath));
  });

test('paid expense edits notify both parties, carry forward payments and allow a refund', async ({ app }) => {
  test.setTimeout(60_000);
  const { pages: [owner, , guest], signIn } = app;
  await Promise.all([signIn(owner, 'owner@example.test'), signIn(guest, 'guest@example.test')]);
  await owner.getByRole('button', { name: 'Create your first group' }).click();
  await owner.getByLabel('Group name').fill('Expense shares');
  await owner.getByLabel('Friends’ names').fill('Rahul');
  await owner.getByRole('button', { name: 'Create group' }).click();
  await owner.getByRole('link', { name: 'Members' }).click();
  await owner.getByRole('button', { name: 'Manage invite for Rahul' }).click();
  await owner.getByRole('button', { name: 'Create invite link' }).click();
  await guest.goto(await owner.getByLabel('Invite link').inputValue());
  await guest.getByRole('button', { name: 'Join group' }).click();
  await guest.getByRole('link', { name: /Expense shares/ }).click();
  await owner.getByRole('button', { name: 'Close' }).click();
  await owner.getByRole('link', { name: 'Expenses' }).click();
  await owner.getByRole('button', { name: 'Add expense' }).first().click();
  const form = owner.getByRole('dialog', { name: 'Add expense' });
  await form.getByLabel('Amount (INR)').fill('100');
  await form.getByLabel('Description').fill('Taxi share');
  await form.getByLabel('Paid by').selectOption({ label: 'Rahul' });
  await form.getByRole('button', { name: 'Save ₹100' }).click();

  for (const page of [owner, guest]) await page.getByRole('button', { name: /^Taxi share/ }).click();
  const senderDetails = owner.getByRole('dialog');
  const recipientDetails = guest.getByRole('dialog');
  await expect(senderDetails.getByRole('button', { name: 'Edit expense' })).toHaveCount(0);
  await expect(recipientDetails.getByRole('button', { name: 'Edit expense' })).toBeVisible();
  await expect(recipientDetails.getByRole('button', { name: 'Mark paid: Satyam to You' })).toHaveCount(0);
  await senderDetails.getByRole('button', { name: 'Mark paid: You to Rahul' }).click();
  const undo = recipientDetails.getByRole('button', { name: 'Mark unpaid: Satyam to You' });
  await expect(undo).toBeVisible();

  async function revise(amount: string) {
    await recipientDetails.getByRole('button', { name: 'Edit expense' }).click();
    await guest.getByLabel('Amount (INR)').fill(amount);
    await recipientDetails.getByRole('button', { name: 'Save changes' }).click();
    await expect(recipientDetails).toBeHidden();
  }
  await revise('130');
  await expect(senderDetails.getByRole('list', { name: 'Recorded share payments' })).toContainText('₹50');
  await expect(senderDetails.getByRole('list', { name: 'Remaining payments' })).toContainText('₹15');
  await senderDetails.getByRole('button', { name: 'Close' }).click();
  const senderNotice = owner.getByRole('region', { name: 'Expense updates' });
  const recipientNotice = guest.getByRole('region', { name: 'Expense updates' });
  await expect(senderNotice).toContainText('Rahul edited Taxi share');
  await expect(senderNotice).toContainText('after recorded payments: ₹0 → −₹15');
  await expect(recipientNotice).toContainText('after recorded payments: ₹0 → +₹15');
  await owner.reload();
  await expect(senderNotice).toBeVisible();
  await senderNotice.getByRole('button', { name: 'View expense' }).click();
  await recipientNotice.getByRole('button', { name: 'View expense' }).click();

  await revise('80');
  await expect(senderDetails.getByRole('list', { name: 'Remaining payments' })).toContainText('Refund due');
  await expect(senderDetails).toContainText('You’re still owed ₹10 for this expense.');
  await senderDetails.getByRole('button', { name: 'Close' }).click();
  await expect(senderNotice).toContainText('after recorded payments: −₹15 → +₹10');
  await recipientNotice.getByRole('button', { name: 'View expense' }).click();
  const refund = recipientDetails.getByRole('button', { name: 'Mark paid: You to Satyam' });
  await refund.click();
  await expect(recipientDetails.getByRole('list', { name: 'Recorded share payments' })).toContainText('₹10');
  await expect(recipientDetails).toContainText('Your share is settled.');
  await undo.click();
  await expect(recipientDetails.getByRole('list', { name: 'Remaining payments' })).toContainText('₹50');
});

test('a friend adds me at creation or later and I see the group and its expenses without refreshing', async ({ app }) => {
  const { pages: [me, secondDevice, friend, outsider], signIn, channels, delivered } = app;
  await secondDevice.setViewportSize({ width: 375, height: 812 });
  await Promise.all([signIn(me, 'owner@example.test'), signIn(secondDevice, 'owner@example.test'),
    signIn(outsider, 'outsider@example.test')]);
  await me.getByRole('link', { name: 'Social', exact: true }).click();
  await me.getByRole('link', { name: 'Friends', exact: true }).click();
  const invitePanel = me.getByRole('region', { name: 'Invite a friend' });
  const welcome = me.locator('.inbox-welcome');
  await expect(invitePanel).toBeVisible();
  await expect(welcome).toBeVisible();
  const emptyInvite = await invitePanel.boundingBox();
  const emptyWelcome = await welcome.boundingBox();
  expect(emptyInvite!.y).toBeLessThan(emptyWelcome!.y);
  await me.getByRole('button', { name: 'Create friend invite link' }).click();
  const invite = await me.getByLabel('Friend invite link').inputValue();
  await signIn(friend, 'guest@example.test', invite);
  await friend.getByRole('button', { name: 'Add friend' }).click();
  await expect(friend.locator('.friend-row')).toContainText('Satyam');
  const friendRowBox = await friend.locator('.friend-row').boundingBox();
  const friendInviteBox = await friend.getByRole('region', { name: 'Invite a friend' }).boundingBox();
  expect(friendRowBox!.y).toBeLessThan(friendInviteBox!.y);
  await expect.poll(() => channels.size).toBe(4);

  // Leave one device on Friends and the other on Home. Neither claims a group link.
  await friend.locator('main').getByRole('button', { name: 'New group', exact: true }).click();
  await friend.getByLabel('Group name').fill('Beach weekend');
  await friend.getByRole('checkbox', { name: /Satyam/ }).check();
  await friend.getByLabel('Friends’ names').fill('Priya');
  await friend.getByRole('button', { name: 'Create group' }).click();
  await expect(friend.getByRole('heading', { name: 'Beach weekend' })).toBeVisible();
  await expect(me.getByRole('status').filter({ hasText: 'Beach weekend' })).toBeVisible();
  await expect(secondDevice.getByRole('link', { name: /Beach weekend/ })).toBeVisible();
  await expect(me.locator('.friend-row')).toContainText('Beach weekend');
  expect(delivered).toEqual([1, 1, 1, 0]);
  await expect(outsider.getByText('Beach weekend')).toHaveCount(0);
  await expect(secondDevice.getByRole('link', { name: 'Open group' })).toBeInViewport();
  await secondDevice.getByRole('button', { name: 'Dismiss group notice' }).click();
  await expect(secondDevice.getByRole('link', { name: 'Open group' })).toHaveCount(0);
  await me.getByRole('link', { name: 'Open group' }).click();
  await expect(me.getByRole('heading', { name: 'Beach weekend' })).toBeVisible();
  await me.getByRole('link', { name: 'Members' }).click();
  for (const name of ['Satyam (you)', 'Priya']) {
    await expect(me.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(me.getByText(/^Rahul/).first()).toBeVisible();
  await expect(me.getByRole('button', { name: 'Add member' })).toHaveCount(0);
  await me.getByRole('link', { name: 'Expenses' }).click();
  await friend.getByRole('button', { name: 'Add expense' }).first().click();
  await friend.getByLabel('Amount (INR)').fill('900');
  await friend.getByLabel('Description').fill('Shared cab');
  await friend.getByRole('button', { name: 'Save ₹900' }).click();
  await expect(me.getByText('Shared cab')).toBeVisible();
  await me.getByRole('link', { name: 'Balances' }).click();
  await expect(me.getByText('₹300', { exact: true }).first()).toBeVisible();

  // Adding a friend later must also send a hint and include earlier history.
  await friend.getByRole('link', { name: 'Social', exact: true }).click();
  await friend.getByRole('button', { name: 'New group', exact: true }).click();
  await friend.getByLabel('Group name').fill('Dinner');
  await friend.getByLabel('Friends’ names').fill('Priya');
  await friend.getByRole('button', { name: 'Create group' }).click();
  await expect(friend.getByRole('heading', { name: 'Dinner' })).toBeVisible();
  await friend.getByRole('button', { name: 'Add expense' }).first().click();
  await friend.getByLabel('Amount (INR)').fill('400');
  await friend.getByLabel('Description').fill('Starters');
  await friend.getByRole('button', { name: 'Save ₹400' }).click();
  await expect(friend.getByText('Starters')).toBeVisible();
  await expect(secondDevice.getByText('Dinner')).toHaveCount(0);
  const before = delivered[0];
  await friend.getByRole('link', { name: 'Members' }).click();
  await friend.getByRole('button', { name: 'Add member' }).click();
  const addFriend = friend.getByRole('dialog', { name: 'Add member' });
  await addFriend.getByRole('checkbox', { name: /Satyam/ }).check();
  await addFriend.getByRole('button', { name: 'Add member' }).click();
  await expect(me.getByRole('status').filter({ hasText: 'Dinner' })).toBeVisible();
  expect(delivered[0]).toBe(before + 1);
  expect(delivered[3]).toBe(0);
  await me.getByRole('link', { name: 'Open group' }).click();
  await expect(me.getByText('Starters')).toBeVisible();
  await expect(me.getByText(/3 members · ₹400 spent/)).toBeVisible();
});
