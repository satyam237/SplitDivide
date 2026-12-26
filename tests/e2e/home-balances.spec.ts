import { expect, test } from '@playwright/test';

test('home highlights the largest payments and drafts an email only for the collection', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  const highlights = page.getByRole('region', { name: 'Balance highlights' });
  const collect = highlights.getByRole('article').filter({ hasText: 'Largest to collect' });
  const pay = highlights.getByRole('article').filter({ hasText: 'Largest to pay' });
  await expect(collect).toContainText('Priya');
  await expect(collect).toContainText('₹500');
  await expect(pay).toContainText('Nisha');
  await expect(pay).toContainText('₹550');
  await expect(pay.getByRole('link', { name: 'Nudge by email' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  const href = await collect.getByRole('link', { name: 'Nudge by email' }).getAttribute('href');
  const draft = new URL(href!);
  expect(draft.protocol).toBe('mailto:');
  expect(draft.pathname).toBe('');
  expect(draft.searchParams.get('body')).toContain('₹500 (INR) in Goa getaway');

  await page.getByRole('button', { name: 'Hide summary amounts' }).click();
  await expect(highlights).toHaveCount(0);
  await page.getByRole('button', { name: 'Show summary amounts' }).click();

  await collect.getByRole('link', { name: 'View balances for Goa getaway' }).click();
  await expect(page.getByRole('link', { name: 'Balances', exact: true })).toHaveAttribute('aria-current', 'page');
});
