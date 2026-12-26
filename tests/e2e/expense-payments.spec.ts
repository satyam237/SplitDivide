import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('marks only the selected expense share paid and restores the balance when reopened', async ({ page }) => {
  await page.goto('/?group=flat');
  const details = page.getByRole('dialog');
  const repayments = details.getByRole('region', { name: 'Share payments' });
  const openGroceries = () => page.getByRole('button', { name: /^Weekly groceries/ }).click();
  const close = () => details.getByRole('button', { name: 'Close' }).click();
  const mine = repayments.getByRole('listitem').filter({ hasText: 'You → Nisha' });
  const aman = repayments.getByRole('listitem').filter({ hasText: 'Aman → Nisha' });
  const balance = page.locator('.group-head .balance');

  await expect(balance).toContainText('₹770');
  await openGroceries();
  await expect(mine.getByText('Unpaid', { exact: true })).toBeVisible();
  await expect(mine).toContainText('₹440');
  await expect(aman.getByRole('button')).toHaveCount(0);
  await mine.getByRole('button', { name: 'Mark paid: You to Nisha' }).click();
  await expect(mine.getByText('Paid', { exact: true })).toBeVisible();
  await expect(aman.getByText('Unpaid', { exact: true })).toBeVisible();
  await close();
  await expect(balance).toContainText('₹330');
  await expect(page.getByRole('button', { name: /^You paid Nisha/ })).toHaveCount(1);

  await page.reload();
  await openGroceries();
  await mine.getByRole('button', { name: 'Mark unpaid: You to Nisha' }).click();
  await expect(mine.getByText('Unpaid', { exact: true })).toBeVisible();
  await close();
  await expect(balance).toContainText('₹770');
  await expect(page.getByRole('button', { name: /^You paid Nisha/ })).toContainText('Voided');
});
