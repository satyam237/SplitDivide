import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata' });

test('shares an expense with a one-off person and tracks their payment', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  const groupForm = page.getByRole('dialog', { name: 'New group' });
  await groupForm.getByLabel('Group name').fill('Neighbourhood');
  await groupForm.getByPlaceholder('Rahul, Priya').fill('Rahul, Priya');
  await groupForm.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: 'Neighbourhood' })).toBeVisible();

  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  const draft = page.getByRole('dialog', { name: 'Add expense' });
  await draft.getByLabel('Amount (INR)').fill('100');
  await draft.getByLabel('Description').fill('Group dinner');
  await draft.getByRole('button', { name: 'Add one-off person' }).click();
  await draft.getByLabel('Name').fill('Dev');
  await expect(draft.getByLabel('Dev share')).toHaveValue('₹25');
  await expect(draft.locator('.participant').filter({ hasText: 'Rahul' })).toContainText('₹25');
  await draft.getByRole('button', { name: 'Save ₹100' }).click();
  await expect(draft).toBeHidden();

  await page.reload();
  await page.getByRole('button', { name: /^Group dinner / }).click();
  const details = page.getByRole('dialog');
  await expect(details.getByRole('list', { name: 'Shares' }).getByRole('listitem'))
    .toHaveText(['You ₹25', 'Rahul ₹25', 'Priya ₹25']);
  const oneOff = details.getByRole('region', { name: 'One-off people' });
  await expect(oneOff.getByText('Dev')).toBeVisible();
  await expect(oneOff.getByText('Not paid yet')).toBeVisible();
  await expect(oneOff.getByRole('button', { name: 'Mark paid' })).toBeVisible();

  await oneOff.getByRole('button', { name: 'Mark paid' }).click();
  await expect(oneOff.getByText('Paid back')).toBeVisible();
  await expect(oneOff.getByRole('button', { name: 'Mark unpaid' })).toBeVisible();
  await details.getByRole('button', { name: 'Close' }).click();

  await page.reload();
  await page.getByRole('button', { name: /^Group dinner / }).click();
  const reloaded = page.getByRole('dialog');
  await expect(reloaded.getByRole('region', { name: 'One-off people' }).getByText('Paid back')).toBeVisible();
  await reloaded.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('link', { name: 'Balances', exact: true }).click();
  const balances = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Member balances' }) });
  for (const [name, position, amount] of [
    ['You', 'Gets back', '₹50'], ['Rahul', 'Owes', '₹25'], ['Priya', 'Owes', '₹25'],
  ]) {
    const row = balances.getByText(name, { exact: true }).locator('..');
    await expect(row.getByText(position, { exact: true })).toBeVisible();
    await expect(row.getByText(amount, { exact: true })).toBeVisible();
  }
});
