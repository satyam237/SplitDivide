import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('group rounding is a default, not a retroactive change or a mandatory split', async ({ page }) => {
  await page.goto('/?group=goa');
  const dialog = page.getByRole('dialog');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const toggle = dialog.getByRole('switch', { name: 'Round new expenses' });
  const amounts = dialog.locator('.participant > span');

  await button('Group settings').click();
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await button('Round up').click();
  await button('Save settings').click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await button('Add expense').click();
  await expect(button('Round up')).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByLabel('Amount (INR)').fill('100');
  await dialog.getByLabel('Description').fill('Museum entry');
  await expect(amounts).toHaveText(['₹32', '₹34', '₹34']);
  await button('No rounding').click();
  await expect(amounts).toHaveText(['₹33.34', '₹33.33', '₹33.33']);
  await button('Round down').click();
  await expect(amounts).toHaveText(['₹34', '₹33', '₹33']);
  await button('Save ₹100').click();
  await expect(dialog).toBeHidden();
  await button('Add expense').click();
  await expect(button('Round up')).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('combobox', { name: 'Group' }).selectOption('flat');
  await expect(button('No rounding')).toHaveAttribute('aria-pressed', 'true');
  await button('Close').click();

  await button('Group settings').click();
  await toggle.uncheck();
  await button('Save settings').click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await button('Add expense').click();
  await expect(button('No rounding')).toHaveAttribute('aria-pressed', 'true');
  await button('Close').click();

  await page.getByRole('button', { name: /^Museum entry/ }).click();
  await expect(dialog).toContainText('Rounded down');
  await expect(dialog.getByLabel('Shares').getByRole('listitem')).toHaveText(['You ₹34', 'Rahul ₹33', 'Priya ₹33']);
  await button('Edit expense').click();
  await expect(button('Round down')).toHaveAttribute('aria-pressed', 'true');
  await button('Round up').click();
  await expect(amounts).toHaveText(['₹32', '₹34', '₹34']);
  await button('Save changes').click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: /^Museum entry/ }).click();
  await expect(dialog.getByLabel('Change history')).toContainText('rounding up');
  await expect(dialog.getByLabel('Shares').getByRole('listitem')).toHaveText(['You ₹32', 'Rahul ₹34', 'Priya ₹34']);
});

test('rounded percentage inputs survive editing and rounding cannot collect more than the bill', async ({ page }) => {
  await page.goto('/?group=goa');
  await page.getByRole('button', { name: 'Add expense' }).click();
  const dialog = page.getByRole('dialog');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  await dialog.getByLabel('Amount (INR)').fill('1');
  await dialog.getByLabel('Description').fill('Coffee split');
  await button('Round up').click();
  await expect(dialog.getByText(/Rounding up would exceed/)).toBeVisible();
  await button('Save ₹1').click();
  await expect(dialog.getByRole('alert')).toContainText('exceed the bill');

  await dialog.getByLabel('Amount (INR)').fill('100');
  await button('Percentages').click();
  await dialog.getByLabel('You percentage').fill('25.5');
  await dialog.getByLabel('Rahul percentage').fill('35.2');
  await dialog.getByLabel('Priya percentage').fill('39.3');
  await expect(dialog.locator('.participant > small')).toHaveText(['₹24', '₹36', '₹40']);
  await button('Save ₹100').click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: /Coffee split/ }).click();
  await button('Edit expense').click();
  await expect(dialog.getByLabel('Rahul percentage')).toHaveValue('35.2');
  await button('No rounding').click();
  await expect(dialog.locator('.participant > small')).toHaveText(['₹25.5', '₹35.2', '₹39.3']);
});
