import { expect, test, type Locator } from '@playwright/test';

const balancesUrl = '/?group=goa&tab=balances';

async function expectTotal(dialog: Locator, label: string, amount: string) {
  const row = dialog.locator('dl').getByText(label, { exact: true }).locator('..');
  await expect(row.getByText(amount, { exact: true })).toBeVisible();
}

test('member explanations open by keyboard and return focus to the originating row', async ({ page }) => {
  await page.goto(balancesUrl);
  await page.getByRole('link', { name: 'Members' }).focus();
  await page.keyboard.press('Tab');

  const viewer = page.getByRole('button', { name: /You Gets back ₹1,000/ });
  await expect(viewer).toBeFocused();
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'Your balance' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
  await expectTotal(dialog, 'Net', '+₹1,000');
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('region', { name: 'Balance breakdown' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(viewer).toBeFocused();

  await page.keyboard.press('Tab');
  const rahul = page.getByRole('button', { name: /Rahul Owes ₹500/ });
  await expect(rahul).toBeFocused();
  await page.keyboard.press('Space');
  const rahulDialog = page.getByRole('dialog', { name: 'Balance for Rahul' });
  await expect(rahulDialog).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(rahulDialog).toHaveCount(0);
  await expect(rahul).toBeFocused();
});

test('the viewer can trace a running balance to the original expense', async ({ page }) => {
  await page.goto(balancesUrl);
  await page.getByRole('button', { name: /You Gets back ₹1,000/ }).click();
  const table = page.getByRole('table', { name: /Member ledger for You/ });
  await expect(table.getByRole('columnheader')).toHaveText(['Entry', 'Paid', 'Share', 'Change', 'Balance']);
  const rows = table.locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Airport cab');
  await expect(rows.first()).toContainText('Paid by Priya');
  await expect(rows.first().getByRole('cell')).toHaveText(['₹0', '₹500', '-₹500', /₹1,000\s*Gets back/]);
  await expect(rows.last().getByRole('cell')).toHaveText(['₹3,000', '₹1,000', '+₹2,000', /₹2,000\s*Gets back/]);
  const hotel = table.getByRole('button', { name: /Hotel stay/ });
  await hotel.press('Enter');
  const details = page.getByRole('dialog', { name: 'Details' });
  await expect(details.getByRole('heading', { name: /Hotel stay/ })).toBeVisible();
  await details.getByRole('button', { name: 'Close' }).click();
  await expect(hotel).toBeFocused();
});

test.describe('320 px touch viewport', () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test('Goa explanations show dated impacts before and after a partial payment', async ({ page }) => {
    await page.goto(balancesUrl);
    await page.getByRole('button', { name: /Rahul Owes ₹500/ }).tap();
    const rahul = page.getByRole('dialog', { name: 'Balance for Rahul' });
    const close = (dialog: Locator) => dialog.getByRole('button', { name: 'Close' }).tap();
    const history = (dialog: Locator, title: string) => dialog.getByRole('row').filter({ hasText: title });

    await expectTotal(rahul, 'Paid', '₹1,500');
    await expectTotal(rahul, 'Share', '₹2,000');
    await expectTotal(rahul, 'Sent', '₹0');
    await expectTotal(rahul, 'Received', '₹0');
    await expectTotal(rahul, 'Net', '-₹500');
    await expect(rahul.getByRole('rowheader')).toHaveCount(3);
    await expect(rahul.getByRole('columnheader')).toHaveText(['Entry', 'Change', 'Balance']);
    for (const [title, impact] of [['Airport cab', '-₹500'], ['Beachside lunch', '+₹1,000'], ['Hotel stay', '-₹1,000']]) {
      const item = history(rahul, title);
      await expect(item.getByText(impact, { exact: true })).toBeVisible();
      await expect(item.locator('time')).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}$/);
    }
    await expect(history(rahul, 'Beachside lunch')).toContainText('Paid ₹1,500 · Share ₹500');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect(await rahul.getByRole('region').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await close(rahul);

    await page.getByRole('button', { name: 'Record payment' }).first().tap();
    const payment = page.getByRole('dialog', { name: 'Record payment' });
    await expect(payment.getByRole('heading', { name: /Rahul → You/ })).toBeVisible();
    await payment.getByLabel('Amount paid (INR)').fill('200');
    await expect(payment.getByText(/Remaining on this suggestion: ₹300/)).toBeVisible();
    await payment.getByRole('button', { name: 'Record payment' }).tap();
    await expect(payment).toHaveCount(0);
    await page.reload();

    await expect(page.getByText(/₹6,000 spent/)).toBeVisible();
    await page.getByRole('button', { name: /Rahul Owes ₹300/ }).tap();
    await expectTotal(rahul, 'Sent', '₹200');
    await expectTotal(rahul, 'Net', '-₹300');
    await expect(rahul.getByRole('rowheader')).toHaveCount(4);
    const sent = history(rahul, 'Payment sent');
    await expect(sent).toContainText('Rahul → You');
    await expect(sent.getByText('+₹200', { exact: true })).toBeVisible();
    await expect(sent.locator('time')).toHaveText('Today');
    await expect(sent.getByRole('cell').last()).toHaveText(/₹300\s*Owes/);
    await expect(history(rahul, 'Beachside lunch').getByRole('cell').last()).toContainText('Settled up');
    await close(rahul);

    await page.getByRole('button', { name: /You Gets back ₹800/ }).tap();
    const viewer = page.getByRole('dialog', { name: 'Your balance' });
    await expectTotal(viewer, 'Received', '₹200');
    await expectTotal(viewer, 'Net', '+₹800');
    await expect(history(viewer, 'Payment received').getByText('-₹200', { exact: true })).toBeVisible();
    await close(viewer);

    await page.getByRole('button', { name: /Priya Owes ₹500/ }).tap();
    const priya = page.getByRole('dialog', { name: 'Balance for Priya' });
    await expectTotal(priya, 'Net', '-₹500');
    await expect(priya.getByRole('rowheader')).toHaveCount(3);
  });
});
