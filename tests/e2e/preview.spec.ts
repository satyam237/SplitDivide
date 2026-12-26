import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('a creator can edit details and confirm deletion from group settings', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New group' }).click();
  await page.getByLabel('Group name').fill('Trip');
  await page.getByRole('button', { name: 'Create group' }).click();
  const settings = page.getByRole('button', { name: 'Group settings' });
  await settings.click();
  await page.getByLabel('Group name').fill('Mountain trip');
  await page.getByLabel('Description').fill('Weekend in the hills');
  const image = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
  await page.getByLabel('Group photo').setInputFiles({ name: 'trip.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') });
  await expect(page.getByRole('button', { name: 'Change photo' })).toBeVisible();
  await page.getByRole('switch', { name: 'Round new expenses' }).check();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('heading', { name: 'Mountain trip' })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Weekend in the hills')).toBeVisible();
  await expect(page.locator('.group-head img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  await settings.click();
  await expect(page.getByRole('switch', { name: 'Round new expenses' })).toBeChecked();
  await page.getByRole('button', { name: 'Delete group' }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete group' });
  await expect(confirm.getByRole('button', { name: 'Delete group' })).toBeDisabled();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await settings.click();
  await page.getByRole('button', { name: 'Delete group' }).click();
  await confirm.getByRole('checkbox').check();
  await confirm.getByRole('button', { name: 'Delete group' }).click();
  await expect(page).toHaveURL(/view=groups/);
  await page.reload();
  await expect(page.getByRole('link', { name: /Mountain trip/ })).toHaveCount(0);
});

test('shared routes are disabled in the default local preview', async ({ request }) => {
  const response = await request.get('/api/shared/ledger');
  expect(response.status()).toBe(404);
  expect(response.headers()['cache-control']).toContain('no-store');
});

test('create a group and split a bill from a phone; refresh keeps shares', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New group' }).click();
  await page.getByLabel('Group name').fill('Goa');
  await page.getByPlaceholder('Rahul, Priya').fill('Rahul, Priya');
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: 'Goa', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add expense' }).click();
  await page.getByLabel('Amount (INR)').fill('3000');
  await page.getByLabel('Description').fill('Hotel');
  await expect(page.getByText('₹1,000', { exact: true })).toHaveCount(3);
  await page.getByRole('button', { name: 'Save ₹3,000' }).click();
  await expect(page.getByRole('button', { name: /Hotel/ })).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'Balances' }).click();
  await expect(page.getByText('₹2,000', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Owes', { exact: true })).toHaveCount(2);
});

test('recording a repayment changes balances but not spending', async ({ page }) => {
  await page.goto('/?group=goa&tab=balances');
  await page.getByRole('button', { name: 'Record payment' }).first().click();
  await page.getByLabel('Amount paid (INR)').fill('200');
  await page.getByRole('dialog').getByRole('button', { name: 'Record payment' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(/₹6,000 spent/)).toBeVisible();
  await expect(page.getByText('₹800', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('₹300', { exact: true }).first()).toBeVisible();
});

for (const width of [320, 390, 430, 768, 1280]) {
  test(`overview fits ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Your groups' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add expense' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
