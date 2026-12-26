import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata' });

test('adds, reloads, edits and removes a private expense without creating a debt', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/?view=personal');
  const totals = page.getByRole('region', { name: 'Personal totals' });
  const expenses = page.getByRole('region', { name: 'Personal expenses' });
  await page.getByRole('button', { name: 'Add record' }).first().click();
  const form = page.getByRole('dialog', { name: 'New record' });
  await expect(form.getByRole('button', { name: 'I spent' })).toHaveAttribute('aria-pressed', 'true');
  await expect(form.getByLabel('Person', { exact: true })).toHaveCount(0);
  await expect(form.getByLabel('Due date (optional)')).toHaveCount(0);
  await form.getByLabel('Amount (INR)').fill('125.51');
  await form.getByLabel('Reason').fill('Station taxi');
  await form.getByLabel('Category').selectOption('Travel');
  await form.getByRole('button', { name: 'Add record' }).click();
  await expect(totals.getByText('₹125.51')).toBeVisible();
  await expect(totals.getByText('Nothing pending')).toHaveCount(2);
  await page.reload();
  const row = expenses.getByRole('button', { name: /Station taxi/ });
  await expect(row).toContainText('Travel');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await row.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: /Mark paid|Mark received|Reopen/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Edit record' }).click();
  await dialog.getByLabel('Amount (INR)').fill('130');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(totals.getByText('₹130')).toBeVisible();
  await row.click();
  await dialog.getByRole('button', { name: 'Delete record' }).click();
  await dialog.getByRole('button', { name: 'Delete record' }).click();
  await expect(expenses.getByText('No personal expenses yet.')).toBeVisible();
  await expect(totals.getByText('₹0', { exact: true })).toHaveCount(3);
});

test('tracks money lent and owed privately, then opens account settings from the profile icon', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-04-18T12:00:00Z'));
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Personal', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'You', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Personal', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Personal', level: 1 })).toBeVisible();
  const totals = page.getByRole('region', { name: 'Personal totals' });
  await expect(totals).toContainText('To collect');
  await expect(totals).toContainText('To pay');
  const lent = page.locator('.personal-section').filter({ has: page.getByRole('heading', { name: 'Money lent' }) });
  const owed = page.locator('.personal-section').filter({ has: page.getByRole('heading', { name: 'Money owed' }) });

  await page.getByRole('button', { name: 'Add record' }).first().click();
  const form = page.getByRole('dialog', { name: 'New record' });
  await form.getByRole('button', { name: 'I lent' }).click();
  await form.getByLabel('Person').fill('Aman');
  await form.getByLabel('Amount (INR)').fill('500');
  await form.getByLabel('Reason').fill('Netflix subscription');
  await form.getByLabel('Category').selectOption('Subscription');
  await form.getByLabel('Tag (optional)').fill('Netflix');
  await form.getByRole('button', { name: 'Add record' }).click();
  await expect(form).toBeHidden();
  await expect(totals.getByText('₹500')).toBeVisible();
  await expect(lent.getByRole('button', { name: /Aman/ })).toContainText('To collect');

  await lent.getByRole('button', { name: /Aman/ }).click();
  const detail = page.getByRole('dialog', { name: 'Record details' });
  await expect(detail.getByText('Netflix subscription')).toBeVisible();
  await detail.getByRole('button', { name: 'Mark received' }).click();
  await expect(detail).toBeHidden();
  await expect(totals.getByText('Nothing pending')).toHaveCount(2);
  await expect(lent.getByRole('button', { name: /Aman/ })).toContainText('Settled');

  await owed.getByRole('button', { name: 'Add one' }).click();
  const owedForm = page.getByRole('dialog', { name: 'New record' });
  await expect(owedForm.getByRole('button', { name: 'I owe' })).toHaveAttribute('aria-pressed', 'true');
  await owedForm.getByLabel('Person').fill('Riya');
  await owedForm.getByLabel('Amount (INR)').fill('300');
  await owedForm.getByLabel('Reason').fill('Concert ticket');
  await owedForm.getByLabel('Category').selectOption('Other');
  await owedForm.getByRole('button', { name: 'Add record' }).click();
  await expect(owed.getByRole('button', { name: /Riya/ })).toContainText('To pay');
  await expect(totals.getByText('₹300')).toBeVisible();
  await owed.getByRole('button', { name: /Riya/ }).click();
  await page.getByRole('dialog', { name: 'Record details' }).getByRole('button', { name: 'Mark paid' }).click();
  await expect(totals.getByText('Nothing pending')).toHaveCount(2);

  await lent.getByRole('button', { name: /Aman/ }).click();
  await page.getByRole('dialog', { name: 'Record details' }).getByRole('button', { name: 'Edit record' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit record' });
  await edit.getByLabel('Amount (INR)').fill('650');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(lent.getByRole('button', { name: /Aman/ })).toContainText('₹650');
  await lent.getByRole('button', { name: /Aman/ }).click();
  await page.getByRole('dialog', { name: 'Record details' }).getByRole('button', { name: 'Delete record' }).click();
  await page.getByRole('dialog', { name: 'Delete record' }).getByRole('button', { name: 'Delete record' }).click();
  await expect(lent.getByText('Nothing lent tracked yet.')).toBeVisible();

  await page.reload();
  await expect(owed.getByRole('button', { name: /Riya/ })).toContainText('Settled');

  await page.locator('.mobile-head').getByRole('link', { name: 'Local profile' }).click();
  await expect(page.getByRole('heading', { name: 'You' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change display name' })).toBeVisible();
  await page.getByRole('link', { name: 'Personal', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Personal', level: 1 })).toBeVisible();
});
