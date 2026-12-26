import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('preview reuses local friends without exposing a shared directory', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New group' }).click();
  const create = page.getByRole('dialog', { name: 'New group' });
  await create.getByLabel('Group name').fill('Weekend');
  await expect(create.getByRole('searchbox')).toHaveCount(0);
  await create.getByRole('checkbox', { name: 'Rahul' }).check();
  await create.getByRole('checkbox', { name: 'Nisha' }).check();
  await create.getByRole('button', { name: 'Create group' }).click();
  await page.getByRole('link', { name: 'Members', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove Rahul' })).toBeVisible();
  await page.getByRole('button', { name: 'Add member' }).click();
  const add = page.getByRole('dialog', { name: 'Add member' });
  await expect(add.getByRole('checkbox', { name: 'Nisha' })).toHaveCount(0);
  await add.getByRole('checkbox', { name: 'Priya' }).check();
  await add.getByRole('button', { name: 'Add member' }).click();
  await expect(page.getByRole('button', { name: 'Remove Priya' })).toBeVisible();
});

test('Friends opens direct messages; avatar opens the minimal profile and back returns to chat', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Social', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Social', exact: true })).toBeVisible();

  const sections = page.getByRole('navigation', { name: 'Social sections' });
  await expect(sections.getByRole('link', { name: 'Groups', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('main').getByRole('link', { name: /^Goa getaway / })).toBeVisible();

  await sections.getByRole('link', { name: 'Friends', exact: true }).click();
  const inbox = page.getByRole('region', { name: 'Direct messages' });
  await expect(inbox).toBeVisible();
  await expect(inbox.locator('.friend-row').filter({ hasText: 'Nisha' })).toContainText('2 common groups');
  await expect(inbox.getByRole('searchbox', { name: 'Search friends' })).toBeVisible();
  await inbox.getByRole('searchbox', { name: 'Search friends' }).fill('priya');
  await expect(inbox.locator('.friend-row')).toHaveCount(1);
  await expect(inbox.locator('.friend-row')).toContainText('Priya');
  await inbox.getByRole('searchbox', { name: 'Search friends' }).fill('');

  // A row opens the conversation directly. The avatar is the separate profile link.
  const rahulRow = page.getByRole('link', { name: /^Message Rahul/ });
  const rahulAvatar = page.getByRole('link', { name: 'View Rahul’s profile' });
  await expect(rahulRow).toBeVisible();
  await expect(rahulAvatar).toBeVisible();
  await rahulRow.click();
  await expect(page.getByRole('heading', { name: 'Rahul', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Messages' })).toHaveCount(0);
  const chat = page.getByRole('region', { name: 'Chat with Rahul' });
  await expect(chat).toBeVisible();
  await expect(chat.getByLabel('Message Rahul')).toBeVisible();
  await expect(page.getByText('@rahul_s')).toBeVisible();

  const secret = 'Marina at seven, keep it quiet.';
  await page.getByLabel('Message Rahul').fill(secret);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText(secret, { exact: true })).toBeVisible();

  const stored = await page.evaluate(() => Object.keys(localStorage).map(key => [key, localStorage.getItem(key)]));
  expect(JSON.stringify(stored)).not.toContain('Marina at seven');

  await page.reload();
  await expect(page.getByText(secret, { exact: true })).toBeVisible();

  // The chat header opens the profile while keeping the conversation mounted.
  await page.getByRole('link', { name: 'View Rahul’s profile' }).click();
  await expect(page.getByRole('heading', { name: 'Rahul', exact: true })).toBeVisible();
  const profileView = page.locator('.friend-profile');
  await expect(profileView.getByText('@rahul_s', { exact: true })).toBeVisible();
  await expect(profileView.getByText('Always planning the next road trip.')).toBeVisible();
  await expect(profileView.getByRole('heading', { name: 'Common groups' })).toBeVisible();
  await expect(profileView.getByRole('link', { name: /Goa getaway/ })).toBeVisible();
  await expect(profileView.getByText('+91 90000 00001')).toHaveCount(0);
  await expect(profileView.getByText('Private', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Chat with Rahul' })).toBeHidden();
  await page.getByRole('link', { name: 'Back to chat' }).click();
  await expect(page.getByText(secret, { exact: true })).toBeVisible();
  await page.getByText('Encryption details').click();
  await expect(page.getByText('Safety code:')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // From the inbox, the avatar opens the profile and its Message action returns to chat.
  await page.getByRole('link', { name: 'Back to friends' }).click();
  await page.getByRole('link', { name: 'View Priya’s profile' }).click();
  await expect(page.getByRole('heading', { name: 'Priya', exact: true })).toBeVisible();
  await expect(page.getByText('Coffee, films and long walks.')).toBeVisible();
  await expect(page.getByText('priya@example.test')).toHaveCount(0);
  await page.getByRole('link', { name: 'Message', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Priya', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Chat with Priya' })).toBeVisible();
});

test('account settings save an optional description and keep contact fields off the profile', async ({ page }) => {
  await page.goto('/?view=you');
  await expect(page.getByText('Finish account setup')).toBeVisible();
  await page.getByRole('button', { name: /contact details & privacy/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Account' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('switch', { name: 'Username visible to others' })).toBeChecked();
  await dialog.getByLabel('Username', { exact: true }).fill('satya.dev');
  await dialog.getByLabel('Description (optional)', { exact: true }).fill('Slow mornings and long walks.');
  await expect(dialog.getByLabel('Email address', { exact: true })).toHaveValue('');
  await expect(dialog.getByLabel('Phone number', { exact: true })).toHaveValue('');
  await dialog.getByRole('button', { name: 'Save account' }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByText('Finish account setup')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Public profile preview' })).toBeVisible();
  await expect(page.getByText('@satya.dev')).toBeVisible();
  await expect(page.getByText('Slow mornings and long walks.')).toBeVisible();
  await expect(page.locator('.private-badge')).toHaveCount(0);
  await expect(page.getByText('Profile information')).toHaveCount(0);

  await page.reload();
  await expect(page.getByText('@satya.dev')).toBeVisible();
  await expect(page.getByText('Slow mornings and long walks.')).toBeVisible();
  await page.getByRole('button', { name: /contact details & privacy/ }).click();
  const reopened = page.getByRole('dialog', { name: 'Account' });
  await expect(reopened.getByLabel('Description (optional)', { exact: true })).toHaveValue('Slow mornings and long walks.');
  await reopened.getByLabel('Description (optional)', { exact: true }).fill('');
  await reopened.getByRole('button', { name: 'Save account' }).click();
  await expect(page.getByText('Slow mornings and long walks.')).toHaveCount(0);
  await expect(page.getByText('@satya.dev')).toBeVisible();
});
