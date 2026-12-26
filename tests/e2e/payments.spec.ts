import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata' });

test('voids a repayment with a visible reason and restores the balances', async ({ page }) => {
  await page.goto('/?group=goa&tab=balances');
  await expect(page.getByRole('button', { name: /Rahul Owes ₹500/ })).toBeVisible();

  await page.getByRole('button', { name: 'Record payment' }).first().click();
  const payment = page.getByRole('dialog', { name: 'Record payment' });
  await payment.getByLabel('Amount paid (INR)').fill('200');
  await payment.getByRole('button', { name: 'Record payment' }).click();
  await expect(payment).toBeHidden();
  await expect(page.getByRole('button', { name: /Rahul Owes ₹300/ })).toBeVisible();

  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  await page.getByRole('button', { name: /Rahul paid You/ }).click();
  const details = page.getByRole('dialog');
  await expect(details.getByRole('heading', { name: /Payment · ₹200/ })).toBeVisible();
  await details.getByRole('button', { name: 'Void payment' }).click();
  const confirm = page.getByRole('dialog', { name: 'Void payment' });
  await expect(confirm.getByText('Void the ₹200 payment from Rahul to You?')).toBeVisible();
  await confirm.getByLabel('Reason').fill('Entered twice');
  await confirm.getByRole('button', { name: 'Void payment' }).click();
  await expect(confirm).toBeHidden();

  const row = page.getByRole('button', { name: /Rahul paid You/ });
  await expect(row).toContainText('Voided');
  await row.click();
  const voided = page.getByRole('dialog');
  await expect(voided.getByText(/Voided by You: Entered twice/)).toBeVisible();
  await expect(voided.getByRole('button', { name: 'Void payment' })).toHaveCount(0);
  await voided.getByRole('button', { name: 'Close' }).click();

  await page.goto('/?group=goa&tab=balances');
  await expect(page.getByRole('button', { name: /Rahul Owes ₹500/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /You Gets back ₹1,000/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: /Rahul Owes ₹500/ })).toBeVisible();
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  await expect(page.getByRole('button', { name: /Rahul paid You/ })).toContainText('Voided');
});
