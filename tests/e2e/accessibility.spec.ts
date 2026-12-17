import { expect, test, devices, type Page } from '@playwright/test';

async function audit(page: Page) {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const name = (el: Element) => (el.getAttribute('aria-label') ?? '').trim() ||
      (el.getAttribute('aria-labelledby') ? document.getElementById(el.getAttribute('aria-labelledby')!)?.textContent?.trim() ?? '' : '') ||
      (el.textContent ?? '').trim() || (el.getAttribute('title') ?? '').trim();
    const unnamed = [...document.querySelectorAll('button, a[href], [role="button"]')]
      .filter(el => visible(el) && !name(el)).map(el => el.outerHTML.slice(0, 140));
    const unlabeledFields = [...document.querySelectorAll('input:not([type="hidden"]), select, textarea')]
      .filter(el => visible(el) || el.matches('input[type="file"]'))
      .filter(el => !(el.getAttribute('aria-label') ?? '').trim() &&
        !(el.getAttribute('aria-labelledby') ?? '').trim() &&
        !('labels' in el && (el as HTMLInputElement).labels && (el as HTMLInputElement).labels!.length > 0) &&
        !(el.getAttribute('title') ?? '').trim())
      .map(el => el.outerHTML.slice(0, 140));
    const missingAlts = [...document.querySelectorAll('img')]
      .filter(el => !el.hasAttribute('alt')).map(el => el.outerHTML.slice(0, 120));
    const ids = [...document.querySelectorAll('[id]')].map(el => el.id);
    const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
    return {
      headings: document.querySelectorAll('h1').length,
      unnamed, unlabeledFields, missingAlts, duplicates,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    };
  });
}

test('primary screens have accessible names, landmarks and no overflow', async ({ page }) => {
  for (const path of ['/', '/?group=goa&tab=balances', '/?view=activity', '/?view=personal', '/?view=social&tab=friends', '/?view=you']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    const result = await audit(page);
    expect(result.unnamed, `${path} unnamed controls`).toEqual([]);
    expect(result.unlabeledFields, `${path} unlabeled fields`).toEqual([]);
    expect(result.missingAlts, `${path} images missing alt`).toEqual([]);
    expect(result.duplicates, `${path} duplicate ids`).toEqual([]);
    expect(result.overflow, `${path} horizontal overflow`).toBe(false);
  }
});

for (const [label, device] of [['iPhone', devices['iPhone 13']], ['Android', devices['Pixel 7']]] as const) {
  test(`${label} touch flow stays usable`, async ({ browser }) => {
    const context = await browser.newContext({ ...device });
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Hi,/ })).toBeVisible();
    await page.getByRole('button', { name: 'Add expense' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add expense' });
    await dialog.getByLabel('Amount (INR)').fill('250');
    await dialog.getByLabel('Description').fill('Device check');
    const save = dialog.getByRole('button', { name: 'Save ₹250' });
    await expect(save).toBeInViewport();
    const target = await save.boundingBox();
    expect(target && target.height).toBeGreaterThanOrEqual(44);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('link', { name: 'Personal', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Personal', level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await context.close();
  });
}
