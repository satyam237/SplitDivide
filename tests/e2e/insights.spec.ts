import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 320, height: 720 }, timezoneId: 'Asia/Kolkata' });

test('monthly spending and group activity filters work on a phone', async ({ page }) => {
  await page.goto('/?view=activity');
  await page.getByRole('button', { name: /Monthly spending/ }).click();
  const report = page.getByRole('region', { name: 'Monthly spending' });
  await expect(report.getByRole('button', { name: /spending for/i })).toHaveCount(6);
  await report.getByRole('button', { name: 'Previous month' }).click();
  await report.getByRole('button', { name: 'Next month' }).click();
  await page.getByRole('searchbox', { name: 'Search activity' }).fill('airport');
  await page.getByRole('button', { name: /Filters/ }).click();
  await page.getByLabel('Group', { exact: true }).selectOption('goa');
  await page.getByLabel('Person', { exact: true }).selectOption('Rahul');
  await page.getByLabel('Category', { exact: true }).selectOption('Travel');
  await expect(page.locator('.activity-row')).toHaveCount(1);
  await page.getByRole('button', { name: /Airport cab/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByLabel('Category', { exact: true }).selectOption('Stay');
  await expect(page.getByText('No matching activity.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.locator('.activity-row')).toHaveCount(6);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('searching personal records leaves all-time totals intact', async ({ page }) => {
  await page.goto('/?view=personal');
  await page.getByRole('button', { name: 'Add record' }).first().click();
  const form = page.getByRole('dialog', { name: 'New record' });
  await form.getByLabel('Amount (INR)').fill('138.13');
  await form.getByLabel('Reason').fill('Station taxi');
  await form.getByLabel('Category').selectOption('Travel');
  await form.getByRole('button', { name: 'Add record' }).click();
  const search = page.getByRole('searchbox', { name: 'Search personal records' });
  await search.fill('coffee');
  await expect(page.getByText('No matching personal records.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Personal totals' })).toContainText('₹138.13');
  await search.fill('taxi');
  await expect(page.getByRole('button', { name: /Station taxi/ })).toBeVisible();
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  await page.getByRole('button', { name: /Monthly spending/ }).click();
  await expect(page.getByRole('region', { name: 'Monthly spending' })).toContainText('₹138.13');
});
