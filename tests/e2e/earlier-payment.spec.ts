import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('records a missed payment before a later split and makes the net balance from the bills explicit', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  const create = page.getByRole('dialog');
  await create.getByLabel('Group name').fill('Earlier payment');
  await create.getByLabel('Friends’ names').fill('Rahul');
  await create.getByRole('button', { name: 'Create group' }).click();

  for (const [description, amount, payer] of [['Lunch', '40', 'Rahul'], ['Dinner', '240', 'You']]) {
    await page.getByRole('button', { name: 'Add expense', exact: true }).click();
    const bill = page.getByRole('dialog');
    await bill.getByLabel('Amount (INR)').fill(amount);
    await bill.getByLabel('Description').fill(description);
    await bill.getByLabel('Paid by').selectOption({ label: payer });
    await bill.getByRole('button', { name: /^Save ₹/ }).click();
    await expect(bill).toBeHidden();
  }

  await page.getByRole('link', { name: 'Balances' }).click();
  await expect(page.getByRole('button', { name: /Rahul Owes ₹100/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Record earlier payment' })).toBeVisible();

  // The older bill can open the same workflow with its next-bill cutoff selected.
  await page.getByRole('link', { name: 'Expenses' }).click();
  await page.getByRole('button', { name: /Lunch/ }).click();
  const details = page.getByRole('dialog');
  await expect(details.getByText('Paid before Dinner?')).toBeVisible();
  await details.getByRole('button', { name: 'Record earlier payment before Dinner', exact: true }).click();
  const earlier = page.getByRole('dialog', { name: 'Record earlier payment' });
  await expect(earlier.getByLabel('Paid before')).toHaveValue(/.+/);
  await expect(earlier.getByLabel('Paid before').locator('option:checked')).toContainText('Dinner');
  await earlier.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('link', { name: 'Balances' }).click();
  await page.getByRole('button', { name: 'Record earlier payment' }).click();
  const payment = page.getByRole('dialog', { name: 'Record earlier payment' });
  await expect(payment.getByLabel('Paid before').locator('option:checked')).toContainText('Dinner');
  await expect(payment.getByRole('heading', { name: /You.*Rahul.*₹20/ })).toBeVisible();
  await expect(payment.getByText('Now: You’re owed ₹100')).toBeVisible();
  await expect(payment.getByText('After recording: You’re owed ₹120')).toBeVisible();
  expect(await payment.getByLabel('Payment date').evaluate(input => ({
    min: (input as HTMLInputElement).min, max: (input as HTMLInputElement).max,
  }))).toEqual({ min: expect.any(String), max: expect.any(String) });
  await payment.getByRole('button', { name: 'Record earlier payment' }).click();
  await expect(payment).toBeHidden();
  await expect(page.getByRole('button', { name: /Rahul Owes ₹120/ })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: /Rahul Owes ₹120/ })).toBeVisible();
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  await page.getByRole('button', { name: /You paid Rahul/ }).click();
  await expect(page.getByRole('dialog').getByText(/Paid before Dinner/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
