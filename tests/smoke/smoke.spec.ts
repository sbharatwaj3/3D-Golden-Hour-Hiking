import { expect, test } from '@playwright/test';
import type { App } from '../../src/app';

declare global {
  interface Window {
    app: App;
  }
}

test('a hiker can start, walk, take a photo, export it and come back later', async ({ page }) => {
  const problems: string[] = [];
  const outside: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('request', (r) => {
    if (!/^(http:\/\/127\.0\.0\.1:5173|blob:|data:)/.test(r.url())) outside.push(r.url());
  });

  await page.goto('/');
  await page.waitForFunction(() => window.app?.ready);
  await expect(page.getByRole('heading', { name: 'Golden Hour Trails' })).toBeVisible();
  await page.getByRole('button', { name: /New hike/ }).first().click();
  await page.getByLabel('World seed').fill('smoke-test-1');
  await page.evaluate(() => {
    window.app.settings.quality = 'low';
    (window.app.settings as { photoSize: number }).photoSize = 480;
    window.app.engine.setQuality('low');
  });
  await page.getByRole('button', { name: 'Start walking' }).click();
  await page.waitForFunction(() => window.app.game && !window.app.game.settling, null, { timeout: 90_000 });

  // Walk with the keyboard.
  const start = await page.evaluate(() => window.app.game!.save.walked);
  await page.keyboard.down('KeyW');
  await page.waitForFunction((s) => window.app.game!.save.walked > s + 0.5, start, { timeout: 60_000 });
  await page.keyboard.up('KeyW');

  // A pretend gamepad raises the camera with its left trigger.
  await page.evaluate(() => {
    const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: i === 6, touched: i === 6, value: i === 6 ? 1 : 0 }));
    navigator.getGamepads = () => [{ connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons } as unknown as Gamepad, null, null, null];
  });
  await page.waitForFunction(() => window.app.game!.cameraUp, null, { timeout: 30_000 });
  await page.evaluate(() => {
    navigator.getGamepads = () => [null, null, null, null];
  });

  await page.waitForTimeout(1500);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.app.game!.photos.length === 1 && !window.app.game!.busy, null, { timeout: 90_000 });
  const photo = await page.evaluate(() => {
    const p = window.app.game!.photos[0]!;
    return { total: p.card.total, feedback: p.feedback, width: p.width, thumb: p.thumb.length };
  });
  expect(photo.total).toBeGreaterThan(0);
  expect(photo.total).toBeLessThanOrEqual(100);
  expect(photo.feedback.length).toBeGreaterThan(10);
  expect(photo.width).toBe(480);
  expect(photo.thumb).toBeGreaterThan(2000);

  // Album, export and the other pages open.
  await page.evaluate(() => window.app.screens.photo(window.app.game!.photos[0]!));
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: /1080 x 1350/ }).click();
  expect((await waiting).suggestedFilename()).toMatch(/1080x1350\.png$/);
  for (const [tab, text] of [['Map', 'places found'], ['Journal', 'First frame'], ['Shop', 'Lantern 50'], ['Weather radio', 'never wrong'], ['Settings', 'Picture quality']] as const) {
    await page.getByRole('navigation').getByRole('button', { name: tab, exact: true }).click();
    await expect(page.getByText(text).first()).toBeVisible();
  }

  // Leave, and find the hike and its photo again.
  await page.getByRole('navigation').getByRole('button', { name: 'Save and leave' }).click();
  await page.getByRole('button', { name: 'Save and go to title' }).click();
  await expect(page.getByRole('button', { name: /Morning walker/ })).toContainText('1 photos');

  expect(outside).toEqual([]);
  expect(problems.filter((p) => !/pointer lock|exited the lock/i.test(p))).toEqual([]);
});
