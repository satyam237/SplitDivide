import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('editing a paid bill updates every share and shows the amount difference', async ({ page }) => {
  await page.goto('/?group=goa&tab=balances');
  await page.getByRole('button', { name: 'Record payment' }).first().click();
  await page.getByLabel('Amount paid (INR)').fill('200');
  await page.getByRole('dialog').getByRole('button', { name: 'Record payment' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('link', { name: 'Expenses', exact: true }).click();

  await page.getByRole('button', { name: /^Hotel stay / }).click();
  const details = page.getByRole('dialog');
  await details.getByRole('button', { name: 'Edit expense' }).click();
  const draft = page.getByRole('dialog', { name: 'Edit expense' });
  await draft.getByLabel('Amount (INR)').fill('3300');
  await draft.getByRole('button', { name: 'Save changes' }).click();
  await expect(draft).toBeHidden();
  await expect(page.getByRole('button', { name: /^Hotel stay / })).toContainText('₹3,300');

  const notice = page.getByRole('region', { name: 'Expense updates' });
  await expect(notice).toContainText('You edited Hotel stay');
  await expect(notice).toContainText('Bill: ₹3,000 → ₹3,300 (+₹300)');
  await expect(notice).toContainText('Your share: ₹1,000 → ₹1,100 (+₹100)');
  await expect(notice).toContainText('Your balance impact: +₹200');
  await notice.getByText('View split changes').click();
  await expect(notice.getByLabel('Share changes')).toContainText('Rahul: ₹1,000 → ₹1,100 (+₹100)');
  await expect(notice).toContainText('Recorded payments are unchanged.');

  await notice.getByRole('button', { name: 'Dismiss update for Hotel stay' }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Expense updates' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Hotel stay / })).toContainText('₹3,300');
});
