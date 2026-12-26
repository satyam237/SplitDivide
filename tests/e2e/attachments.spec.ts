import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata' });

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');

test('attaches receipts to one expense, previews them and keeps them after reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  const group = page.getByRole('dialog', { name: 'New group' });
  await group.getByLabel('Group name').fill('Receipt test');
  await group.getByPlaceholder('Rahul, Priya').fill('Rahul');
  await group.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: 'Receipt test' })).toBeVisible();

  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  const draft = page.getByRole('dialog', { name: 'Add expense' });
  await draft.getByLabel('Amount (INR)').fill('100');
  await draft.getByLabel('Description').fill('Dinner');
  const picker = draft.getByLabel('Add photo or PDF');

  // A file with the wrong bytes is rejected even if its name looks like an image.
  await picker.setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
  await expect(draft.getByRole('alert')).toContainText('JPG, PNG, WebP, GIF or PDF');
  await expect(draft.getByRole('list')).toHaveCount(0);

  await picker.setInputFiles([
    { name: 'hotel.png', mimeType: 'image/png', buffer: png },
    { name: 'bill.pdf', mimeType: 'application/pdf', buffer: pdf },
  ]);
  await expect(draft.getByText('hotel.png')).toBeVisible();
  await expect(draft.getByText('bill.pdf')).toBeVisible();
  await draft.getByRole('button', { name: 'Save ₹100' }).click();
  await expect(draft).toBeHidden();

  await page.reload();
  await page.getByRole('button', { name: /^Dinner / }).click();
  const details = page.getByRole('dialog');
  const receipts = details.getByRole('region', { name: 'Receipts' });
  await expect(receipts.getByRole('listitem').filter({ hasText: 'hotel.png' })).toBeVisible();
  await expect(receipts.getByRole('listitem').filter({ hasText: 'bill.pdf' })).toBeVisible();

  await receipts.getByRole('button', { name: 'View hotel.png' }).click();
  const image = receipts.getByRole('img', { name: 'hotel.png' });
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute('src', /^blob:/);
  await expect(receipts.getByRole('link', { name: 'Download' })).toHaveAttribute('download', 'hotel.png');

  await receipts.getByRole('button', { name: 'View bill.pdf' }).click();
  await expect(receipts.locator('iframe[title="bill.pdf"]')).toBeVisible();
  await expect(receipts.getByRole('link', { name: 'Open in new tab' })).toBeVisible();
  await details.getByRole('button', { name: 'Close' }).click();

  // Editing removes one receipt and records the change in history.
  await page.getByRole('button', { name: /^Dinner / }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Edit expense' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit expense' });
  await expect(edit.getByText('hotel.png')).toBeVisible();
  await edit.getByRole('button', { name: 'Remove hotel.png' }).click();
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();

  await page.reload();
  await page.getByRole('button', { name: /^Dinner / }).click();
  const revised = page.getByRole('dialog');
  await expect(revised.getByRole('region', { name: 'Receipts' }).getByText('bill.pdf')).toBeVisible();
  await expect(revised.getByRole('region', { name: 'Receipts' }).getByText('hotel.png')).toHaveCount(0);
  await expect(revised.getByRole('region', { name: 'Change history' })).toContainText('receipts');
  await revised.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: /^Dinner / })).toContainText('Receipt');

  // Deletion clears both the current PDF and the JPEG/PNG in edit history.
  await page.getByRole('button', { name: 'Group settings' }).click();
  await page.getByRole('button', { name: 'Delete group' }).click();
  await page.getByRole('dialog').getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Delete group' }).click();
  await expect(page).toHaveURL(/view=groups/);
  expect(await page.evaluate(() => new Promise<number>((resolve, reject) => {
    const db = indexedDB.open('splitdvide-attachments');
    db.onerror = () => reject(db.error);
    db.onsuccess = () => {
      const count = db.result.transaction('files').objectStore('files').count();
      count.onsuccess = () => resolve(count.result);
      count.onerror = () => reject(count.error);
      db.result.close();
    };
  }))).toBe(0);
});
