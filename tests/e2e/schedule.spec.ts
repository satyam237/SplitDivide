import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 320, height: 568 }, timezoneId: 'Asia/Kolkata' });

test('a recurring bill stays a private draft until reviewed and can be skipped or cancelled', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-01-31T04:00:00Z'));
  await page.goto('/?view=personal');
  const panel = page.getByRole('region', { name: 'Reminders and recurring bills' });
  await panel.getByText('Reminders & recurring bills').click();
  await panel.getByRole('button', { name: 'Schedule a bill' }).click();
  await panel.getByLabel('Group expense').selectOption({ index: 1 });
  await panel.getByLabel('First due date').fill('2026-01-31');
  await panel.getByRole('button', { name: 'Save schedule' }).click();
  await expect(panel.getByText('Due today')).toBeVisible();
  await page.reload();
  await panel.getByText('Reminders & recurring bills').click();
  await panel.getByRole('button', { name: 'Review draft' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add expense' });
  await expect(dialog.getByLabel('Description')).not.toHaveValue('');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(panel.getByText('Due today')).toBeVisible();
  await panel.getByRole('button', { name: 'Skip once' }).click();
  await expect(panel.locator('time[datetime="2026-02-28"]')).toBeVisible();
  await panel.getByRole('button', { name: 'Skip once' }).click();
  await expect(panel.locator('time[datetime="2026-03-31"]')).toBeVisible();
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export calendar' }).click();
  expect((await download).suggestedFilename()).toBe('splitdvide-reminders.ics');
  await panel.getByRole('button', { name: 'Cancel schedule' }).click();
  await expect(panel.getByRole('button', { name: 'Review draft' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

test('a personal loan reminder opens the matching record and disappears when settled', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-04-18T12:00:00Z'));
  await page.goto('/?view=personal');
  await page.getByRole('button', { name: 'Add record' }).first().click();
  const form = page.getByRole('dialog', { name: 'New record' });
  await form.getByRole('button', { name: 'I lent' }).click();
  await form.getByLabel('Person').fill('Aman');
  await form.getByLabel('Amount (INR)').fill('500');
  await form.getByLabel('Reason').fill('Train');
  await form.getByLabel('Due date (optional)').fill('2026-04-17');
  await form.getByRole('button', { name: 'Add record' }).click();
  const panel = page.getByRole('region', { name: 'Reminders and recurring bills' });
  await panel.getByText('Reminders & recurring bills').click();
  await expect(panel.getByText('Overdue')).toBeVisible();
  await panel.getByRole('button', { name: 'View record' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Mark received' }).click();
  await expect(panel.getByText('Overdue')).toHaveCount(0);
});
