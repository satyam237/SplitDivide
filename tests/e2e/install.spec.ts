import { expect, test } from '@playwright/test';

test('the app advertises installable icons and can prompt from account settings', async ({ page, request }) => {
  await page.goto('/?view=you');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', /\/manifest\.webmanifest/);
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest).toMatchObject({ start_url: '/', scope: '/', display: 'standalone' });
  for (const size of [192, 512]) {
    const path = `/install-${size}.png`;
    expect(manifest.icons).toContainEqual({ src: path, sizes: `${size}x${size}`, type: 'image/png' });
    const png = await (await request.get(path)).body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
  }
  await expect(page.getByRole('heading', { name: 'Install Splitdvide' })).toBeVisible();
  await page.evaluate(() => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => {
        document.body.dataset.prompted = 'yes';
        window.dispatchEvent(new Event('appinstalled'));
      },
    });
    window.dispatchEvent(event);
  });
  await page.getByRole('button', { name: 'Install app' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-prompted', 'yes');
  await expect(page.getByRole('button', { name: 'Install app' })).toHaveCount(0);
});

test('offline navigation never replays private data and API requests stay network-only', async ({ page, context }) => {
  await page.goto('/?view=personal');
  await expect(page.getByRole('heading', { name: 'Personal', exact: true })).toBeVisible();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  try {
    await page.goto('/?view=personal&invite=private-test-token');
    await expect(page.getByRole('heading', { name: 'You’re offline' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('private-test-token');
    expect(await page.evaluate(() => fetch('/api/shared/social').then(() => false, () => true))).toBe(true);
    expect(await page.evaluate(() => caches.keys())).toEqual([]);
  } finally {
    await context.setOffline(false);
  }
  await page.getByRole('link', { name: 'Try again' }).click();
  await expect(page.getByRole('region', { name: 'Balance overview' })).toBeVisible();
});
