import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata' });

const expense = (page: Page, description: string) => page.getByRole('button', { name: new RegExp(`^${description} `) });

test('edits and voids an expense with visible history and recalculated balances', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-04-18T12:00:00Z'));
  await page.goto('/?group=flat');
  await expect(page.getByText(/₹2,310 spent/)).toBeVisible();

  await expense(page, 'Weekly groceries').click();
  const details = page.getByRole('dialog');
  await details.getByRole('button', { name: 'Edit expense' }).click();
  const draft = page.getByRole('dialog', { name: 'Edit expense' });
  await expect(draft.getByLabel('Description')).toHaveValue('Weekly groceries');
  await expect(draft.getByLabel('Amount (INR)')).toHaveValue('1320');
  await expect(draft.getByLabel('Group')).toBeDisabled();
  await expect(draft.getByText('Saving keeps the current version in the expense history.')).toBeVisible();
  await draft.getByLabel('Amount (INR)').fill('1400');
  await draft.getByRole('button', { name: 'Save changes' }).click();
  await expect(draft).toBeHidden();
  await expect(page.getByText(/₹2,390 spent/)).toBeVisible();

  await expense(page, 'Weekly groceries').click();
  const revised = page.getByRole('dialog');
  const history = revised.getByRole('region', { name: 'Change history' });
  await expect(history.getByRole('listitem')).toHaveCount(2);
  await expect(history.getByText('Changed amount ₹1,320 → ₹1,400', { exact: false })).toBeVisible();
  await revised.getByRole('button', { name: 'Void expense' }).click();
  const confirm = page.getByRole('dialog', { name: 'Void expense' });
  await expect(confirm.getByText('Void Weekly groceries (₹1,400)?')).toBeVisible();
  await confirm.getByLabel('Reason').fill('Entered twice');
  await confirm.getByRole('button', { name: 'Void expense' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByText(/₹990 spent/)).toBeVisible();

  await expense(page, 'Weekly groceries').click();
  const voided = page.getByRole('dialog');
  await expect(voided.getByText(/Voided by You: Entered twice/)).toBeVisible();
  await expect(voided.getByRole('region', { name: 'Change history' }).getByRole('listitem')).toHaveCount(3);
  await expect(voided.getByRole('button', { name: 'Edit expense' })).toHaveCount(0);
  await expect(voided.getByRole('button', { name: 'Repeat expense' })).toBeVisible();
  await voided.getByRole('button', { name: 'Close' }).click();

  await page.reload();
  await expect(page.getByText(/₹990 spent/)).toBeVisible();
  await expect(expense(page, 'Weekly groceries')).toContainText('Voided');
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  await expect(page.getByText('Corrected', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Voided', { exact: true }).first()).toBeVisible();
});
