import { expect, test, type Page } from '@playwright/test';

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const areas = document.querySelectorAll('html, main, .main-nav, .sheet, .form-body, .tabs, .panel');
    return [...areas].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className || el.tagName);
  });
  expect(overflow).toEqual([]);
}

test('balance and quick actions stay clear of navigation across rotations and the rail breakpoint', async ({ page }) => {
  await page.goto('/');
  const balance = page.getByRole('region', { name: 'Balance overview' });
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(balance).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [[320, 568], [568, 320], [844, 390], [768, 1024], [1023, 768], [1024, 768], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await expectNoOverflow(page);
    await expect(page.getByRole('button', { name: 'Add expense' })).toBeInViewport({ ratio: 1 });
    const card = (await balance.boundingBox())!;
    const bar = (await nav.boundingBox())!;
    if (width < 1024) expect(card.y + card.height).toBeLessThanOrEqual(bar.y);
    else expect(card.x).toBeGreaterThanOrEqual(bar.x + bar.width);
  }
});

test('a draft stays usable when the keyboard shortens the viewport or the device rotates', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Add expense' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add expense' });
  const amount = dialog.getByLabel('Amount (INR)');
  await expect(amount).toBeFocused();
  await amount.fill('425');
  await dialog.getByLabel('Description').fill('Train tickets');
  for (const [width, height] of [[390, 300], [667, 375], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await expectNoOverflow(page);
    const save = dialog.getByRole('button', { name: /Save ₹425/ });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 1 });
    await amount.scrollIntoViewIfNeeded();
    await expect(amount).toBeInViewport({ ratio: 1 });
    await expect(amount).toHaveValue('425');
  }
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
});

test('group detail tabs stay accessible with enlarged text and reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/?group=goa');
  await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
  const tabs = page.getByRole('navigation', { name: 'Group details' });
  for (const name of ['Balances', 'Members', 'Expenses']) {
    const link = tabs.getByRole('link', { name });
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expectNoOverflow(page);
  }
});
