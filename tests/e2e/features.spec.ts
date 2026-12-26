import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata' });

test('supports currencies, natural drafts, percentage splits, multiple payers, member removal and CSV', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New group' }).click();
  await page.getByLabel('Group name').fill('USD Trip');
  await page.getByPlaceholder('Rahul, Priya').fill('Rahul, Priya, Dev');
  await page.getByLabel('Currency').selectOption('USD');
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: 'USD Trip', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Add expense' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add expense' });
  await dialog.getByText('Describe the expense').click();
  await dialog.getByLabel('Expense sentence').fill('Rahul paid $90 for dinner, split with Priya');
  await dialog.getByRole('button', { name: 'Parse draft' }).click();
  await expect(dialog.getByLabel('Amount (USD)')).toHaveValue('90');
  await expect(dialog.getByLabel('Description')).toHaveValue('dinner');
  await expect(dialog.getByLabel('Paid by').locator('option:checked')).toHaveText('Rahul');
  const participant = (name: string) => dialog.locator('.participant').filter({ hasText: name }).first();
  await expect(participant('Rahul').locator('input[type=checkbox]')).toBeChecked();
  await expect(participant('Priya').locator('input[type=checkbox]')).toBeChecked();
  await expect(participant('You').locator('input[type=checkbox]')).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Percentages' }).click();
  await dialog.getByLabel('Rahul percentage').fill('60');
  await dialog.getByLabel('Priya percentage').fill('40');
  await expect(dialog.getByText('$54', { exact: true })).toBeVisible();
  await expect(dialog.getByText('$36', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Save $90' }).click();
  await expect(page.getByRole('button', { name: /dinner/ })).toBeVisible();

  await page.getByRole('button', { name: /dinner/ }).click();
  const detail = page.getByRole('dialog');
  await expect(detail).toContainText('Percentage split');
  await expect(detail.getByLabel('Shares')).toContainText('$54');
  await expect(detail.getByLabel('Shares')).toContainText('$36');
  await detail.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: 'Add expense' }).click();
  const second = page.getByRole('dialog', { name: 'Add expense' });
  await second.getByLabel('Amount (USD)').fill('100');
  await second.getByLabel('Description').fill('Multi pay');
  const split = second.getByRole('group', { name: 'Split between', exact: true });
  await expect(split.getByRole('button')).toHaveText([
    'Equally', 'Exact amounts', 'Percentages', 'Shares', 'No rounding', 'Round up', 'Round down',
  ]);
  const participantCheckbox = (name: string) => split.getByRole('checkbox', { name, exact: true });
  for (const name of ['You', 'Rahul', 'Priya', 'Dev']) {
    await expect(participantCheckbox(name)).toBeChecked();
  }
  await participantCheckbox('Priya').uncheck();
  await participantCheckbox('Dev').uncheck();
  await second.getByRole('switch', { name: 'Split payment across multiple payers' }).check();
  await second.getByLabel('Satyam paid').fill('40');
  await second.getByLabel('Rahul paid').fill('60');
  await second.getByRole('button', { name: 'Save $100' }).click();
  await expect(page.getByRole('button', { name: /Multi pay/ })).toBeVisible();
  await page.getByRole('button', { name: /Multi pay/ }).click();
  const multi = page.getByRole('dialog');
  await expect(multi).toContainText('You and Rahul paid $100');
  await expect(multi.getByLabel('Payers')).toContainText('$60');
  const shares = multi.getByLabel('Shares').getByRole('listitem');
  await expect(shares).toHaveCount(2);
  await expect(shares.filter({ hasText: 'You $50' })).toBeVisible();
  await expect(shares.filter({ hasText: 'Rahul $50' })).toBeVisible();
  await multi.getByRole('button', { name: 'Close', exact: true }).click();

  await page.goto('/?view=activity');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toBe('splitdvide-activity.csv');

  await page.getByRole('link', { name: 'Social', exact: true }).click();
  await page.getByRole('link', { name: 'Groups', exact: true }).click();
  await page.getByRole('link', { name: /USD Trip/ }).click();
  await page.getByRole('link', { name: 'Members', exact: true }).click();
  await page.getByRole('button', { name: 'Remove Dev' }).click();
  await page.getByRole('dialog', { name: 'Remove member' }).getByRole('button', { name: 'Remove member' }).click();
  await expect(page.getByText(/Removed members: Dev/)).toBeVisible();
  await page.getByRole('button', { name: 'Remove Rahul' }).click();
  const blocked = page.getByRole('dialog', { name: 'Remove member' });
  await blocked.getByRole('button', { name: 'Remove member' }).click();
  await expect(blocked.getByRole('alert')).toBeVisible();
  await blocked.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove Rahul' })).toBeVisible();
});

test('resolves pronouns, creates one-off guests and assigns percentage amounts', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New group' }).click();
  await page.getByLabel('Group name').fill('Coffee group');
  await page.getByPlaceholder('Rahul, Priya').fill('Rahul, Harsh');
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: 'Coffee group', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Add expense' }).click();
  const equal = page.getByRole('dialog', { name: 'Add expense' });
  await equal.getByText('Describe the expense').click();
  await equal.getByLabel('Expense sentence').fill('Rahul paid 940 for coffee, to be split equally among Me, Him, Ayan and Harsh!');
  await equal.getByRole('button', { name: 'Parse draft' }).click();
  await expect(equal.getByLabel('Amount (INR)')).toHaveValue('940');
  await expect(equal.getByLabel('Description')).toHaveValue('coffee');
  const participant = (name: string) => equal.locator('.participant').filter({ hasText: name }).first();
  await expect(participant('You').locator('input[type=checkbox]')).toBeChecked();
  await expect(participant('Rahul').locator('input[type=checkbox]')).toBeChecked();
  await expect(participant('Harsh').locator('input[type=checkbox]')).toBeChecked();
  await expect(equal.locator('.guest input[placeholder="Name"]')).toHaveValue('Ayan');
  await expect(equal.getByLabel('Ayan share')).toHaveValue('₹235');
  await expect(equal.getByText('₹235', { exact: true })).toHaveCount(3);
  await expect(equal.getByText(/Added as one-off: Ayan/)).toBeVisible();
  await equal.getByRole('button', { name: 'Save ₹940' }).click();
  await expect(page.getByRole('button', { name: /coffee/ })).toBeVisible();
  await page.getByRole('button', { name: /coffee/ }).click();
  const equalDetail = page.getByRole('dialog');
  await expect(equalDetail.getByLabel('Shares')).toContainText('₹235');
  await expect(equalDetail).toContainText('Ayan');
  await expect(equalDetail).toContainText('fronted by Rahul');
  await equalDetail.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: 'Add expense' }).click();
  const percent = page.getByRole('dialog', { name: 'Add expense' });
  await percent.getByText('Describe the expense').click();
  await percent.getByLabel('Expense sentence').fill('Rahul paid 1,000 for cab, split with Me 50%, Him 25%, Ayan 10% and Harsh 15%');
  await percent.getByRole('button', { name: 'Parse draft' }).click();
  await expect(percent.getByLabel('Amount (INR)')).toHaveValue('1000');
  await expect(percent.getByRole('button', { name: 'Exact amounts' })).toHaveAttribute('aria-pressed', 'true');
  await expect(percent.getByLabel('You share')).toHaveValue('500');
  await expect(percent.getByLabel('Rahul share')).toHaveValue('250');
  await expect(percent.getByLabel('Harsh share')).toHaveValue('150');
  await expect(percent.getByLabel('Ayan share')).toHaveValue('100');
  await expect(percent.getByText(/Applied percentages/)).toBeVisible();
  await percent.getByRole('button', { name: 'Save ₹1,000' }).click();
  await expect(page.getByRole('button', { name: /cab/ })).toBeVisible();
});

test('profile icon toggles account settings and home', async ({ page }) => {
  await page.goto('/');
  await page.locator('.mobile-head').getByRole('link', { name: 'Local profile' }).click();
  await expect(page.getByRole('heading', { name: 'You' })).toBeVisible();
  await page.locator('.mobile-head').getByRole('link', { name: 'Back to home' }).click();
  await expect(page.getByRole('heading', { name: /Hi,/ })).toBeVisible();
});
