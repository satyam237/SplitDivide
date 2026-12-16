import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata' });

const expense = (page: Page, description: string) => page.getByRole('button', { name: new RegExp(`^${description} `) });
const groupLink = (page: Page, group: string) => page.getByRole('main').getByRole('link', { name: new RegExp(`^${group} `) });
const participant = (scope: Locator | Page, name: string) => scope.getByRole('checkbox', { name, exact: true });

async function createGroup(page: Page, name: string, members: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New group' });
  await dialog.getByLabel('Group name').fill(name);
  await dialog.getByPlaceholder('Rahul, Priya').fill(members);
  await dialog.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

async function startExpense(page: Page, description: string, amount: string) {
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  const draft = page.getByRole('dialog', { name: 'Add expense' });
  await draft.getByLabel('Description').fill(description);
  await draft.getByLabel('Amount (INR)').fill(amount);
  return draft;
}

async function submitAndClose(dialog: Locator, label: string) {
  await dialog.getByRole('button', { name: label, exact: true }).click();
  await expect(dialog).toBeHidden();
}

test('rounds an equal split and validates an exact split when the payer is excluded', async ({ page }) => {
  await createGroup(page, 'Hill weekend', 'Rahul, Priya, Dev');
  const equal = await startExpense(page, 'Trail snacks', '100');
  await participant(equal, 'You').uncheck();
  // Move Rahul to the end of the selection order without changing his share.
  await participant(equal, 'Rahul').uncheck();
  await participant(equal, 'Rahul').check();
  await expect(equal.getByLabel('Paid by').locator('option:checked')).toHaveText('You');
  for (const [name, share] of [['Rahul', '₹33.34'], ['Priya', '₹33.33'], ['Dev', '₹33.33']]) {
    await expect(equal.locator('.participant').filter({ has: participant(page, name) })).toContainText(share);
  }
  await submitAndClose(equal, 'Save ₹100');

  const exact = await startExpense(page, 'Tea stop', '21.26');
  await participant(exact, 'You').uncheck();
  await participant(exact, 'Dev').uncheck();
  await exact.getByRole('button', { name: 'Exact amounts' }).click();
  await exact.getByLabel('Rahul share').fill('17.10');
  await exact.getByLabel('Priya share').fill('4.15');
  await expect(exact.getByRole('status')).toHaveText('₹0.01 left to split');
  await exact.getByRole('button', { name: 'Save ₹21.26' }).click();
  await expect(exact.getByRole('alert')).toHaveText('Shares must add up to the bill.');
  await exact.getByLabel('Priya share').fill('4.16');
  await expect(exact.getByRole('status')).toHaveText('₹0 left to split');
  await submitAndClose(exact, 'Save ₹21.26');

  await page.reload();
  await expect(page.getByText(/₹121\.26 spent/)).toBeVisible();
  for (const [description, summary, shares] of [
    ['Trail snacks', 'You paid ₹100 · Equal split', ['Rahul ₹33.34', 'Priya ₹33.33', 'Dev ₹33.33']],
    ['Tea stop', 'You paid ₹21.26 · Exact split', ['Rahul ₹17.1', 'Priya ₹4.16']],
  ] as const) {
    await expect(expense(page, description)).toHaveCount(1);
    await expense(page, description).click();
    const details = page.getByRole('dialog');
    await expect(details.getByText(summary, { exact: true })).toBeVisible();
    await expect(details.getByRole('listitem')).toHaveText([...shares]);
    await details.getByRole('button', { name: 'Close' }).click();
  }
  await page.getByRole('link', { name: 'Balances', exact: true }).click();
  const balances = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Member balances' }) });
  for (const [name, position, amount] of [
    ['You', 'Gets back', '₹121.26'], ['Rahul', 'Owes', '₹50.44'],
    ['Priya', 'Owes', '₹37.49'], ['Dev', 'Owes', '₹33.33'],
  ]) {
    const row = balances.getByText(name, { exact: true }).locator('..');
    await expect(row.getByText(position, { exact: true })).toBeVisible();
    await expect(row.getByText(amount, { exact: true })).toBeVisible();
  }
});

test('repeat opens an editable draft dated today and a matching bill requires Save anyway', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-04-18T12:00:00Z'));
  await createGroup(page, 'Museum day', 'Rahul, Priya');
  const original = await startExpense(page, 'Museum coffee', '45');
  await original.getByLabel('Date').fill('2026-04-17');
  await original.getByLabel('Paid by').selectOption({ label: 'Rahul' });
  await participant(original, 'Priya').uncheck();
  await submitAndClose(original, 'Save ₹45');

  const repeat = async () => {
    await expense(page, 'Museum coffee').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Repeat expense' }).click();
    return page.getByRole('dialog', { name: 'Add expense' });
  };
  const draft = await repeat();
  await expect(draft.getByLabel('Date')).toHaveValue('2026-04-18');
  await expect(draft.getByLabel('Amount (INR)')).toHaveValue('45');
  await expect(draft.getByLabel('Description')).toHaveValue('Museum coffee');
  await expect(draft.getByLabel('Paid by').locator('option:checked')).toHaveText('Rahul');
  await expect(participant(draft, 'You')).toBeChecked();
  await expect(participant(draft, 'Rahul')).toBeChecked();
  await expect(participant(draft, 'Priya')).not.toBeChecked();
  await expect(draft.getByRole('alert')).toHaveCount(0);
  await draft.getByRole('button', { name: 'Close' }).click();
  await expect(expense(page, 'Museum coffee')).toHaveCount(1);
  await expect(page.getByText(/₹45 spent/)).toBeVisible();

  const duplicate = await repeat();
  await duplicate.getByLabel('Date').fill('2026-04-17');
  await duplicate.getByLabel('Description').fill('  MUSEUM COFFEE  ');
  await expect(duplicate.getByRole('alert')).toContainText(/same name, payer, amount and date.*Museum day/);
  await duplicate.getByLabel('Amount (INR)').fill('46');
  await expect(duplicate.getByRole('alert')).toHaveCount(0);
  await duplicate.getByLabel('Amount (INR)').fill('45');
  await expect(duplicate.getByRole('alert')).toBeVisible();
  await submitAndClose(duplicate, 'Save anyway');
  await page.reload();
  await expect(expense(page, 'Museum coffee')).toHaveCount(1);
  await expect(expense(page, 'MUSEUM COFFEE')).toHaveCount(1);
  await expect(page.getByText(/₹90 spent/)).toBeVisible();
});

test('viewing the matching expense shows its saved shares without changing or saving the draft', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-04-18T12:00:00Z'));
  await page.goto('/?group=flat');
  const draft = await startExpense(page, '  WEEKLY GROCERIES  ', '1320.00');
  await draft.getByLabel('Paid by').selectOption({ label: 'Nisha' });
  await draft.getByLabel('Category').selectOption('Travel');
  await participant(draft, 'Nisha').uncheck();
  await draft.getByRole('button', { name: 'Exact amounts' }).click();
  await draft.getByLabel('You share').fill('1000');
  await draft.getByLabel('Aman share').fill('320');
  await expect(draft.getByRole('alert')).toContainText('already exists in Flat 302');

  const view = draft.getByRole('button', { name: 'View', exact: true });
  const details = draft.getByRole('region', { name: 'Matching saved expense' });
  await expect(view).toHaveAttribute('aria-expanded', 'false');
  await expect(details).toBeHidden();
  await view.press('Enter');
  const hide = draft.getByRole('button', { name: 'Hide details', exact: true });
  await expect(hide).toHaveAttribute('aria-expanded', 'true');
  await expect(hide).toBeFocused();
  await expect(details.getByRole('heading', { name: 'Weekly groceries' })).toBeVisible();
  await expect(details.getByText('Today', { exact: true })).toHaveAttribute('datetime', '2026-04-18');
  await expect(details.getByText('Nisha paid ₹1,320', { exact: true })).toBeVisible();
  await expect(details.getByRole('list', { name: 'Original participant shares' }).getByRole('listitem'))
    .toHaveText(['You ₹440', 'Nisha ₹440', 'Aman ₹440']);
  const saveAnyway = draft.getByRole('button', { name: 'Save anyway', exact: true });
  await expect(saveAnyway).toBeEnabled();

  await hide.press('Space');
  await expect(view).toHaveAttribute('aria-expanded', 'false');
  await expect(details).toBeHidden();
  await expect(draft.getByLabel('Description')).toHaveValue('  WEEKLY GROCERIES  ');
  await expect(draft.getByLabel('Amount (INR)')).toHaveValue('1320.00');
  await expect(draft.getByLabel('Date')).toHaveValue('2026-04-18');
  await expect(draft.getByLabel('Paid by').locator('option:checked')).toHaveText('Nisha');
  await expect(draft.getByLabel('Category')).toHaveValue('Travel');
  await expect(draft.getByRole('button', { name: 'Exact amounts' })).toHaveAttribute('aria-pressed', 'true');
  await expect(participant(draft, 'Nisha')).not.toBeChecked();
  await expect(draft.getByLabel('You share')).toHaveValue('1000');
  await expect(draft.getByLabel('Aman share')).toHaveValue('320');
  await expect(saveAnyway).toBeEnabled();

  await draft.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await expect(expense(page, 'Weekly groceries')).toHaveCount(1);
  await expect(expense(page, 'WEEKLY GROCERIES')).toHaveCount(0);
  await expect(page.getByText(/₹2,310 spent/)).toBeVisible();
});

test('removing samples preserves a created group and a sample with a user expense', async ({ page }) => {
  await createGroup(page, 'Cycling club', 'Mira');
  await submitAndClose(await startExpense(page, 'Bike rental', '80'), 'Save ₹80');
  await page.goto('/?view=groups');
  await groupLink(page, 'Goa getaway').click();
  await submitAndClose(await startExpense(page, 'Ferry ticket', '90'), 'Save ₹90');

  await page.getByRole('link', { name: 'You', exact: true }).click();
  await page.getByRole('button', { name: 'Remove sample groups' }).click();
  const cleanup = page.getByRole('dialog', { name: 'Remove sample groups' });
  await expect(cleanup.getByText(/Remove Flat 302, Dinner club\?/)).toBeVisible();
  await submitAndClose(cleanup, 'Remove samples');
  await expect(page.getByRole('button', { name: 'Remove sample groups' })).toHaveCount(0);

  await page.goto('/?view=groups');
  await expect(groupLink(page, 'Cycling club')).toBeVisible();
  await expect(groupLink(page, 'Goa getaway')).toBeVisible();
  await expect(groupLink(page, 'Flat 302')).toHaveCount(0);
  await expect(groupLink(page, 'Dinner club')).toHaveCount(0);
  await groupLink(page, 'Cycling club').click();
  await expect(expense(page, 'Bike rental')).toBeVisible();
  await expect(page.getByText(/₹80 spent/)).toBeVisible();
  await page.getByRole('link', { name: 'All groups' }).click();
  await groupLink(page, 'Goa getaway').click();
  await expect(expense(page, 'Ferry ticket')).toBeVisible();
  await expect(expense(page, 'Hotel stay')).toBeVisible();
  await expect(page.getByText(/₹6,090 spent/)).toBeVisible();
});
