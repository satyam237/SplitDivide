import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true });

test('leader previews and confirms the route, records both directions and can void after switching back', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  await page.getByLabel('Group name').fill('Leader trip');
  await page.getByLabel('Friends’ names').fill('Rahul, Priya, Dev');
  await page.getByRole('button', { name: 'Create group' }).click();
  const dialog = page.getByRole('dialog');
  for (const [label, amount, payer] of [['Stay', '1000', 'You'], ['Food', '1500', 'Priya'], ['Cab', '500', 'Dev']]) {
    await page.getByRole('button', { name: 'Add expense', exact: true }).click();
    await dialog.getByLabel('Description').fill(label);
    await dialog.getByLabel('Amount (INR)').fill(amount);
    await dialog.getByLabel('Paid by').selectOption({ label: payer });
    await dialog.getByRole('button', { name: /^Save ₹/ }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('link', { name: 'Balances' }).click();
  const settlement = page.getByRole('region', { name: 'Settlement' });
  await expect(settlement.getByText('Direct payments')).toBeVisible();
  await settlement.getByRole('button', { name: 'Settle through me' }).click();
  await expect(dialog.getByText('₹1,000', { exact: true })).toBeVisible();
  await expect(dialog.getByText(/You keep ₹250/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(settlement.getByText('Direct payments')).toBeVisible();
  await settlement.getByRole('button', { name: 'Settle through me' }).click();
  await dialog.getByRole('button', { name: 'Confirm settle through me' }).click();
  await expect(settlement.getByText('Settling through you')).toBeVisible();
  await page.reload();
  await expect(settlement.getByText('Settling through you')).toBeVisible();
  await expect(settlement.getByRole('button', { name: 'Record payment' })).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  async function record(person: string, amount: string) {
    await settlement.locator('.transfer').filter({ hasText: person }).getByRole('button', { name: 'Record payment' }).click();
    await dialog.getByLabel('Amount paid (INR)').fill(amount);
    await dialog.getByRole('button', { name: 'Record payment' }).click();
    await expect(dialog).toBeHidden();
  }
  await record('Rahul', '500.01');
  await expect(settlement.getByText('₹249.99 left')).toBeVisible();
  await expect(settlement.getByText('Paid ₹500.01 on this route')).toBeVisible();
  await record('Priya', '750');
  await expect(settlement.getByText('Priya · Settled')).toBeVisible();
  await expect(settlement.getByText(/You keep ₹250/)).toBeVisible();
  await record('Dev', '250');
  await record('Rahul', '249.99');
  await expect(settlement.getByText('All settled')).toBeVisible();
  await settlement.getByRole('button', { name: 'Switch to direct' }).click();
  await dialog.getByRole('button', { name: 'Confirm direct payments' }).click();
  await expect(settlement.getByText('All settled')).toBeVisible();
  await page.getByRole('link', { name: 'Expenses' }).click();
  await page.getByRole('button', { name: /You paid Priya/ }).click();
  await expect(dialog.getByText('Recorded through the group leader.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Void payment' }).click();
  await dialog.getByLabel('Reason').fill('Bank reversed payout');
  await dialog.getByRole('button', { name: 'Void payment' }).click();
  await page.getByRole('link', { name: 'Balances' }).click();
  await expect(settlement.getByText('Direct payments')).toBeVisible();
  await expect(settlement.getByText('₹750', { exact: true })).toBeVisible();
  await expect(page.getByText(/₹3,000 spent/)).toBeVisible();
});
