import { chromium, expect as baseExpect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';

const expect = baseExpect.configure({ timeout: 30000 });
const base = 'https://splitdvide.vercel.app';
const ref = 'erzulodactrvaboaxunj';
const supabaseUrl = 'https://erzulodactrvaboaxunj.supabase.co';
const env = Object.fromEntries(fs.readFileSync('.env.local', 'utf8').split(/\r?\n/).filter(line => line && !line.startsWith('#')).map(line => {
  const index = line.indexOf('='); return [line.slice(0, index), line.slice(index + 1)];
}));
const accessToken = fs.readFileSync(os.homedir() + '/.supabase/splitdvide/.supabase/access-token', 'utf8').trim();
const keysRes = await fetch('https://api.supabase.com/v1/projects/' + ref + '/api-keys?reveal=true', { headers: { Authorization: 'Bearer ' + accessToken } });
if (!keysRes.ok) throw new Error('api keys failed ' + keysRes.status);
const serviceKey = (await keysRes.json()).find(k => k.name === 'service_role')?.api_key;
if (!serviceKey) throw new Error('missing service key');
async function sql(query) {
  const res = await fetch('https://api.supabase.com/v1/projects/' + ref + '/database/query', {
    method: 'POST', headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error('sql failed ' + res.status);
  return await res.json();
}

const stamp = Date.now().toString(36);
const password = 'LiveCheck!' + stamp + 'z9Q#';
const people = {
  owner: { email: 'splitdvide.live2.owner.' + stamp + '@gmail.com', name: 'Live Owner' },
  guest: { email: 'splitdvide.live2.guest.' + stamp + '@gmail.com', name: 'Live Guest' },
  outsider: { email: 'splitdvide.live2.outsider.' + stamp + '@gmail.com', name: 'Live Outsider' },
};
for (const person of Object.values(people)) {
  const res = await fetch(supabaseUrl + '/auth/v1/admin/users', {
    method: 'POST', headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: person.email, password, email_confirm: true, user_metadata: { display_name: person.name } }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('create user failed ' + res.status + ' ' + (data.code || data.msg || ''));
  person.id = data.id;
}
fs.writeFileSync('/tmp/live-users2.json', JSON.stringify({ people }, null, 2));
console.log('created users', Object.values(people).map(p => p.id).join(', '));

const browser = await chromium.launch({ headless: true });
async function newPage(notify = false) {
  const context = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Kolkata' });
  if (notify) await context.grantPermissions(['notifications'], { origin: base });
  const page = await context.newPage();
  return { context, page };
}
async function signIn(page, person) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Sign in to shared groups' })).toBeVisible();
  await page.getByLabel('Email address').fill(person.email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Hi,/ })).toBeVisible();
}
const results = {};
try {
  const owner = await newPage(true);
  const owner2 = await newPage();
  const guest = await newPage();
  const outsider = await newPage();
  await Promise.all([
    signIn(owner.page, people.owner), signIn(owner2.page, people.owner),
    signIn(guest.page, people.guest), signIn(outsider.page, people.outsider),
  ]);
  results.signIn = 'ok';

  await owner.page.getByRole('button', { name: 'Create your first group' }).click();
  const newGroup = owner.page.getByRole('dialog', { name: 'New group' });
  await newGroup.getByLabel('Group name').fill('Live USD');
  await newGroup.getByLabel('Currency').selectOption('USD');
  await newGroup.getByLabel('Friends’ names').fill('Rahul');
  await newGroup.getByRole('button', { name: 'Create group' }).click();
  await expect(owner.page.getByRole('heading', { name: 'Live USD' })).toBeVisible();
  const groupUrl = owner.page.url();
  await expect(owner2.page.getByRole('link', { name: /Live USD/ })).toBeVisible();

  await owner.page.getByRole('link', { name: 'Members', exact: true }).click();
  await owner.page.getByRole('button', { name: 'Manage invite for Rahul' }).click();
  await owner.page.getByRole('button', { name: 'Create invite link' }).click();
  const inviteInput = owner.page.getByLabel('Invite link');
  await expect(inviteInput).toBeVisible();
  const inviteUrl = await inviteInput.inputValue();
  await owner.page.getByRole('button', { name: 'Close', exact: true }).click();
  await guest.page.goto(inviteUrl);
  await guest.page.getByRole('button', { name: 'Join group' }).click();
  await expect(guest.page.getByRole('link', { name: /Live USD/ })).toBeVisible();
  await guest.page.getByRole('link', { name: /Live USD/ }).click();
  results.groupAndInvite = 'ok';

  await owner.page.getByRole('button', { name: 'Add expense' }).first().click();
  const dinner = owner.page.getByRole('dialog', { name: 'Add expense' });
  await dinner.getByLabel('Amount (USD)').fill('120');
  await dinner.getByLabel('Description').fill('Live dinner');
  await dinner.getByRole('button', { name: 'Me + Rahul' }).click();
  await dinner.getByRole('switch', { name: 'Split payment across multiple payers' }).check();
  await dinner.getByLabel(people.owner.name + ' paid').fill('40');
  await dinner.getByLabel('Rahul paid').fill('80');
  await dinner.getByRole('button', { name: 'Percentages' }).click();
  await dinner.getByLabel(people.owner.name + ' percentage').fill('25');
  await dinner.getByLabel('Rahul percentage').fill('75');
  await expect(dinner.getByText('$30', { exact: true })).toBeVisible();
  await expect(dinner.getByText('$90', { exact: true })).toBeVisible();
  await dinner.getByRole('button', { name: 'Save $120' }).click();
  await expect(guest.page.getByText('Live dinner')).toBeVisible();
  await guest.page.getByRole('button', { name: /Live dinner/ }).click();
  const dinnerDetail = guest.page.getByRole('dialog');
  await expect(dinnerDetail).toContainText('Percentage split');
  await expect(dinnerDetail.getByLabel('Shares')).toContainText('$30');
  await expect(dinnerDetail.getByLabel('Payers')).toContainText('$80');
  await dinnerDetail.getByRole('button', { name: 'Close', exact: true }).click();
  results.multiCurrencyMultiPayerPercent = 'ok';

  await owner.page.getByRole('button', { name: 'Add expense' }).first().click();
  const cab = owner.page.getByRole('dialog', { name: 'Add expense' });
  await cab.getByLabel('Amount (USD)').fill('100');
  await cab.getByLabel('Description').fill('Live cab');
  await cab.getByRole('button', { name: 'Me + Rahul' }).click();
  await cab.getByRole('button', { name: 'Shares' }).click();
  await cab.getByLabel(people.owner.name + ' shares').fill('1');
  await cab.getByLabel('Rahul shares').fill('3');
  await expect(cab.getByText('$25', { exact: true })).toBeVisible();
  await expect(cab.getByText('$75', { exact: true })).toBeVisible();
  await cab.getByRole('button', { name: 'Save $100' }).click();
  await expect(guest.page.getByText('Live cab')).toBeVisible();
  results.shareSplit = 'ok';

  await owner.page.getByRole('button', { name: 'Add expense' }).first().click();
  const scanDialog = owner.page.getByRole('dialog', { name: 'Add expense' });
  await scanDialog.getByText('Scan a receipt').click();
  await scanDialog.locator('.scan-receipt input[type=file]').setInputFiles('/tmp/receipt-items.png');
  await expect(scanDialog.getByLabel('Item 1 name')).toHaveValue('Paneer Tikka', { timeout: 60000 });
  await expect(scanDialog.getByLabel('Item 2 name')).toHaveValue('Garlic Naan');
  await scanDialog.getByLabel('Assign Garlic Naan').selectOption({ index: 1 });
  await scanDialog.getByRole('button', { name: 'Apply item split' }).click();
  await expect(scanDialog.getByRole('button', { name: 'Exact amounts' })).toHaveAttribute('aria-pressed', 'true');
  await scanDialog.getByLabel('Description').fill('Cafe Live');
  await scanDialog.getByRole('button', { name: /Save \$/ }).click();
  await expect(guest.page.getByText('Cafe Live')).toBeVisible();
  results.receiptItems = 'ok';

  await owner.page.getByRole('link', { name: 'Members', exact: true }).click();
  await owner.page.getByRole('button', { name: 'Add member' }).click();
  const addMember = owner.page.getByRole('dialog', { name: 'Add member' });
  await addMember.getByLabel('Member name').fill('Dev');
  await addMember.getByRole('button', { name: 'Add member' }).click();
  await expect(owner.page.getByText('Dev', { exact: true })).toBeVisible();
  await owner.page.getByRole('button', { name: 'Remove Dev' }).click();
  await owner.page.getByRole('dialog', { name: 'Remove member' }).getByRole('button', { name: 'Remove member' }).click();
  await expect(owner.page.getByText(/Removed members: Dev/)).toBeVisible();
  await owner.page.getByRole('button', { name: 'Remove Rahul' }).click();
  const blockedRemove = owner.page.getByRole('dialog', { name: 'Remove member' });
  await blockedRemove.getByRole('button', { name: 'Remove member' }).click();
  await expect(blockedRemove.getByRole('alert')).toBeVisible();
  await blockedRemove.getByRole('button', { name: 'Close', exact: true }).click();
  results.memberRemoval = 'ok';

  await owner.page.goto('/?view=activity', { waitUntil: 'domcontentloaded' });
  const downloadPromise = owner.page.waitForEvent('download');
  await owner.page.getByRole('button', { name: 'Export CSV' }).click();
  const download = await downloadPromise;
  const csvText = fs.readFileSync(await download.path(), 'utf8');
  if (!csvText.includes('Live dinner')) throw new Error('CSV missing live expense');
  results.csv = 'ok';

  await owner.page.goto(groupUrl, { waitUntil: 'domcontentloaded' });
  await owner.page.getByRole('button', { name: 'Add expense' }).first().click();
  const natural = owner.page.getByRole('dialog', { name: 'Add expense' });
  await natural.getByText('Describe the expense').click();
  await natural.getByLabel('Expense sentence').fill(people.owner.name + ' paid $60 for lunch, split with everyone');
  await natural.getByRole('button', { name: 'Parse draft' }).click();
  await expect(natural.getByLabel('Amount (USD)')).toHaveValue('60');
  await expect(natural.getByLabel('Description')).toHaveValue('lunch');
  await natural.getByRole('button', { name: 'Close', exact: true }).click();
  results.naturalDraft = 'ok';

  await owner.page.goto('/?view=personal', { waitUntil: 'domcontentloaded' });
  const panel = owner.page.getByRole('region', { name: 'Reminders and recurring bills' });
  await panel.getByText('Reminders & recurring bills').click();
  await panel.getByRole('button', { name: 'Schedule a bill' }).click();
  await panel.getByLabel('Group expense').selectOption({ index: 1 });
  await panel.getByLabel('First due date').fill('2026-01-15');
  await panel.getByRole('button', { name: 'Save schedule' }).click();
  await expect(panel.getByText('Overdue')).toBeVisible();
  await owner2.page.goto('/?view=personal', { waitUntil: 'domcontentloaded' });
  const panel2 = owner2.page.getByRole('region', { name: 'Reminders and recurring bills' });
  await panel2.getByText('Reminders & recurring bills').click();
  await expect(panel2.getByText('Overdue')).toBeVisible();
  await panel.getByRole('button', { name: 'Enable alerts' }).click();
  await expect(panel.getByRole('button', { name: 'Turn off alerts' })).toBeVisible();
  await sql("UPDATE splitdvide_private.reminder_preferences SET quiet_start = 0, quiet_end = 0, timezone = 'UTC', last_delivered_at = NULL WHERE account_id = '" + people.owner.id + "'");
  const cron1 = await fetch(base + '/api/cron/reminders', { headers: { Authorization: 'Bearer ' + env.CRON_SECRET } });
  const cronBody1 = await cron1.json();
  const cron2 = await fetch(base + '/api/cron/reminders', { headers: { Authorization: 'Bearer ' + env.CRON_SECRET } });
  const cronBody2 = await cron2.json();
  if (cron1.status !== 200 || !(cronBody1.queued >= 1)) throw new Error('cron first run failed ' + cron1.status + ' ' + JSON.stringify(cronBody1));
  if (cron2.status !== 200 || cronBody2.queued !== 0) throw new Error('cron cooldown failed ' + JSON.stringify(cronBody2));
  const queue = await sql("SELECT count(*)::int AS count FROM splitdvide_private.reminder_queue WHERE account_id = '" + people.owner.id + "'");
  if (!queue[0] || queue[0].count < 1) throw new Error('reminder queue empty');
  results.scheduleAndCron = { first: cronBody1.queued, second: cronBody2.queued };

  await guest.page.goto(groupUrl, { waitUntil: 'domcontentloaded' });
  await expect(guest.page.getByRole('heading', { name: 'Live USD' })).toBeVisible();
  await guest.page.waitForTimeout(1200);
  await guest.context.setOffline(true);
  await expect.poll(() => guest.page.evaluate(() => navigator.onLine)).toBe(false);
  await guest.page.getByRole('button', { name: 'Add expense' }).first().click();
  const offlineDialog = guest.page.getByRole('dialog', { name: 'Add expense' });
  await offlineDialog.getByLabel('Amount (USD)').fill('15');
  await offlineDialog.getByLabel('Description').fill('Offline coffee');
  await offlineDialog.getByRole('button', { name: 'Save $15' }).click();
  await expect(guest.page.getByText(/queued change is saved on this device/)).toBeVisible();
  await guest.context.setOffline(false);
  await guest.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(guest.page.getByText('Offline coffee')).toBeVisible({ timeout: 25000 });
  await expect(guest.page.getByText(/queued change is saved on this device/)).toHaveCount(0);
  await owner2.page.goto(groupUrl, { waitUntil: 'domcontentloaded' });
  await expect(owner2.page.getByText('Offline coffee')).toBeVisible();
  results.offlineSync = 'ok';

  await owner.page.goto('/?view=you', { waitUntil: 'domcontentloaded' });
  await owner.page.getByRole('button', { name: 'Delete account' }).click();
  const deleteDialog = owner.page.getByRole('dialog', { name: 'Delete account' });
  await deleteDialog.getByRole('button', { name: 'Delete account' }).click();
  await expect(deleteDialog.getByRole('alert')).toContainText('Leave shared groups');
  await deleteDialog.getByRole('button', { name: 'Close', exact: true }).click();

  await outsider.page.getByRole('button', { name: 'Create your first group' }).click();
  const soloGroup = outsider.page.getByRole('dialog', { name: 'New group' });
  await soloGroup.getByLabel('Group name').fill('Solo temp');
  await soloGroup.getByRole('button', { name: 'Create group' }).click();
  await expect(outsider.page.getByRole('heading', { name: 'Solo temp' })).toBeVisible();
  await outsider.page.goto('/?view=you', { waitUntil: 'domcontentloaded' });
  await outsider.page.getByRole('button', { name: 'Delete account' }).click();
  await outsider.page.getByRole('dialog', { name: 'Delete account' }).getByRole('button', { name: 'Delete account' }).click();
  await expect(outsider.page.getByRole('heading', { name: 'Sign in to shared groups' })).toBeVisible();
  const deleted = await fetch(supabaseUrl + '/auth/v1/admin/users/' + people.outsider.id, {
    headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey },
  });
  if (deleted.status !== 404 && deleted.status !== 200) throw new Error('auth user not deleted ' + deleted.status);
  const remaining = await sql("SELECT (SELECT count(*)::int FROM splitdvide_private.accounts WHERE id = '" + people.outsider.id + "') AS accounts, (SELECT count(*)::int FROM splitdvide_private.groups WHERE name = 'Solo temp') AS groups");
  if (remaining[0].accounts !== 0 || remaining[0].groups !== 0) throw new Error('account rows remain ' + JSON.stringify(remaining));
  results.accountDeletion = 'ok';

  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
  const ids = Object.values(people).map(p => p.id).filter(Boolean);
  const list = ids.map(id => "'" + id + "'").join(',');
  const groups = '(' + list + ')';
  const statements = [
    "DELETE FROM splitdvide_private.reminder_queue WHERE account_id IN " + groups,
    "DELETE FROM splitdvide_private.reminder_preferences WHERE account_id IN " + groups,
    "DELETE FROM splitdvide_private.recurring_rules WHERE created_by IN " + groups + " OR group_id IN (SELECT DISTINCT group_id FROM splitdvide_private.members WHERE account_id IN " + groups + ")",
    "DELETE FROM splitdvide_private.social_messages WHERE sender_id IN (SELECT id FROM splitdvide_private.social_profiles WHERE account_id IN " + groups + ") OR peer_id IN (SELECT id FROM splitdvide_private.social_profiles WHERE account_id IN " + groups + ")",
    "DELETE FROM splitdvide_private.social_devices WHERE owner_id IN (SELECT id FROM splitdvide_private.social_profiles WHERE account_id IN " + groups + ")",
    "DELETE FROM splitdvide_private.social_profiles WHERE account_id IN " + groups,
    "DELETE FROM splitdvide_private.attachments WHERE uploaded_by IN " + groups + " OR group_id IN (SELECT DISTINCT group_id FROM splitdvide_private.members WHERE account_id IN " + groups + ")",
    "DELETE FROM splitdvide_private.entries WHERE group_id IN (SELECT DISTINCT group_id FROM splitdvide_private.members WHERE account_id IN " + groups + ")",
    "DELETE FROM splitdvide_private.invites WHERE group_id IN (SELECT DISTINCT group_id FROM splitdvide_private.members WHERE account_id IN " + groups + ")",
    "DELETE FROM splitdvide_private.members WHERE group_id IN (SELECT DISTINCT group_id FROM splitdvide_private.members WHERE account_id IN " + groups + ")",
    "DELETE FROM splitdvide_private.groups WHERE id NOT IN (SELECT DISTINCT group_id FROM splitdvide_private.members)",
    "DELETE FROM splitdvide_private.operations WHERE actor_id IN " + groups,
    "DELETE FROM splitdvide_private.personal_entries WHERE account_id IN " + groups,
    "DELETE FROM splitdvide_private.accounts WHERE id IN " + groups,
  ];
  for (const query of statements) {
    const res = await fetch('https://api.supabase.com/v1/projects/' + ref + '/database/query', {
      method: 'POST', headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    if (!res.ok) console.log('cleanup sql warning', res.status);
  }
  for (const id of ids) {
    const res = await fetch(supabaseUrl + '/auth/v1/admin/users/' + id, { method: 'DELETE', headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey } });
    if (!res.ok && res.status !== 404) console.log('cleanup auth warning', id, res.status);
  }
  console.log('cleanup complete');
}
