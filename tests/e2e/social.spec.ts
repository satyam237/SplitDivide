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

test('Social replaces Groups with Groups and Friends tabs and encrypted friend chat', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Social', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Social', exact: true })).toBeVisible();

  const sections = page.getByRole('navigation', { name: 'Social sections' });
  await expect(sections.getByRole('link', { name: 'Groups', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('main').getByRole('link', { name: /^Goa getaway / })).toBeVisible();

  await sections.getByRole('link', { name: 'Friends', exact: true }).click();
  const nisha = page.getByRole('main').getByRole('link', { name: /Nisha/ });
  await expect(nisha).toContainText('2 common groups');
  await page.getByRole('main').getByRole('link', { name: /Rahul/ }).click();

  await expect(page.getByRole('heading', { name: 'Rahul', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Profile information' })).toBeVisible();
  await expect(page.getByText('@rahul_s')).toBeVisible();
  await expect(page.getByText('+91 90000 00001')).toBeVisible();
  await expect(page.locator('.private-badge')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Common groups' })).toBeVisible();
  await expect(page.locator('.friend-sections').getByRole('link', { name: /Goa getaway/ })).toBeVisible();

  const secret = 'Marina at seven, keep it quiet.';
  await page.getByLabel('Message Rahul').fill(secret);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText(secret, { exact: true })).toBeVisible();

  const stored = await page.evaluate(() => Object.keys(localStorage).map(key => [key, localStorage.getItem(key)]));
  expect(JSON.stringify(stored)).not.toContain('Marina at seven');

  await page.reload();
  await expect(page.getByText(secret, { exact: true })).toBeVisible();
  await page.getByText('Encryption details').click();
  await expect(page.getByText('Safety code:')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('account settings save profile fields and control what friends can see', async ({ page }) => {
  await page.goto('/?view=you');
  await expect(page.getByText('Finish account setup')).toBeVisible();
  await page.getByRole('button', { name: /contact details & privacy/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Account' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Username', { exact: true }).fill('satya.dev');
  await dialog.getByLabel('Email address', { exact: true }).fill('satyam@example.test');
  await dialog.getByLabel('Phone number', { exact: true }).fill('+91 90000 00009');
  await dialog.getByRole('switch', { name: 'Name visible to others', exact: true }).check();
  await dialog.getByRole('switch', { name: 'Username visible to others', exact: true }).check();
  await dialog.getByRole('switch', { name: 'Email address visible to others', exact: true }).check();
  await dialog.getByRole('button', { name: 'Save account' }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByText('Finish account setup')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Public profile preview' })).toBeVisible();
  await expect(page.getByText('@satya.dev')).toBeVisible();
  await expect(page.getByText('satyam@example.test')).toBeVisible();
  await expect(page.locator('.private-badge')).toHaveCount(1);
  await expect(page.getByText('+91 90000 00009')).toHaveCount(0);

  await page.reload();
  await expect(page.getByText('@satya.dev')).toBeVisible();
  await page.getByRole('button', { name: /contact details & privacy/ }).click();
  await expect(page.getByRole('dialog', { name: 'Account' }).getByLabel('Username', { exact: true })).toHaveValue('satya.dev');
});
