import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function editHotel(page: Page) {
  await page.getByRole('button', { name: /Hotel stay/ }).click();
  await page.getByRole('button', { name: 'Edit expense' }).click();
  return page.getByRole('dialog', { name: 'Edit expense' });
}

test('a paid bill updates all shares in place, including already open details, without a reload', async ({ page, context }) => {
  await page.goto('/?group=goa&tab=balances');
  await page.getByRole('button', { name: 'Record payment' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Record payment' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const other = await context.newPage();
  await other.goto('/?group=goa');
  await other.getByRole('button', { name: /Hotel stay/ }).click();
  const details = other.getByRole('dialog');
  await expect(details.getByText('₹1,000', { exact: true })).toHaveCount(3);

  await page.getByRole('link', { name: 'Expenses' }).click();
  const draft = await editHotel(page);
  await expect(draft.getByRole('combobox', { name: 'Group', exact: true })).toBeDisabled();
  await expect(draft.getByLabel('Date')).not.toHaveValue('');
  await draft.getByRole('button', { name: 'Exact amounts' }).click();
  await draft.getByLabel('You share').fill('850');
  await draft.getByLabel('Rahul share').fill('1200');
  await draft.getByLabel('Priya share').fill('950');
  await draft.getByRole('button', { name: 'Save changes' }).click();
  await expect(draft).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Hotel stay/ })).toHaveCount(1);
  await expect(page.getByText(/₹6,000 spent/)).toBeVisible();
  const updates = page.getByRole('region', { name: 'Expense updates' });
  await expect(updates).toContainText('Your share: ₹1,000 → ₹850 (−₹150)');
  await expect(updates).toContainText('Group balance at edit: +₹150 · You’re owed ₹650');
  await updates.getByText('What changed').click();
  await expect(updates.getByText(/Rahul: ₹1,000 → ₹1,200/)).toBeVisible();

  for (const [name, value] of [['You', '₹850'], ['Rahul', '₹1,200'], ['Priya', '₹950']]) {
    await expect(details.getByRole('listitem').filter({ hasText: name })).toContainText(value);
  }
  await page.getByRole('link', { name: 'Balances' }).click();
  await expect(page.getByRole('button', { name: /Rahul Owes/ })).toContainText('₹200');
  await expect(page.getByRole('button', { name: /Priya Owes/ })).toContainText('₹450');
  await page.reload();
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  await expect(updates).toContainText('You edited Hotel stay');
  await expect(page.getByRole('button', { name: /Rahul paid You/ })).toContainText('₹500');
  await updates.getByRole('button', { name: 'View expense' }).click();
  await expect(page.getByRole('dialog')).toContainText('Exact split');
});

test('a stale split draft cannot overwrite a newer edit', async ({ page, context }) => {
  await page.goto('/?group=goa');
  const first = await editHotel(page);
  await first.getByLabel('Amount (INR)').fill('3100');
  const other = await context.newPage();
  await other.goto('/?view=activity');
  const second = await editHotel(other);
  await second.getByLabel('Amount (INR)').fill('3300');
  await second.getByRole('button', { name: 'Save changes' }).click();
  await expect(first.getByRole('alert')).toContainText('This group changed');
  await expect(first.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await expect(first.getByLabel('Amount (INR)')).toHaveValue('3100');
  await first.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: /Hotel stay/ })).toContainText('₹3,300');
});
