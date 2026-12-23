'use strict';

const { test, expect } = require('@playwright/test');

const BASE_URL = 'http://localhost:8080/index.html';
const IGNORE = /UnifrakturMaguntia|buildFontPaths|getPathGenerator|downloadable font|fonts\.g|firebase|gstatic|net::ERR|Failed to load resource/;

async function openApp(page) {
  const errors = [];
  page.on('pageerror', err => {
    const msg = String((err && err.message) || err);
    if (!IGNORE.test(msg)) errors.push(msg);
  });
  page.on('console', msg => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (!IGNORE.test(text)) errors.push(text);
  });
  await page.goto(BASE_URL, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  return errors;
}

test.describe('desktop 1280x800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.describe.configure({ timeout: 20000 });

  test('no unhandled page errors after load', async ({ page }) => {
    const errors = await openApp(page);
    expect(errors).toEqual([]);
  });

  test('core element ids exist', async ({ page }) => {
    await openApp(page);
    for (const id of ['lib-btn', 'lib-view', 'lib-drawer', 'fl-src', 'lib-store', 'gen-go', 'qgen-go']) {
      await expect(page.locator('#' + id)).toHaveCount(1);
    }
  });

  test('expected globals are defined', async ({ page }) => {
    await openApp(page);
    const types = await page.evaluate(() => ({
      src: typeof window.ioliteSrc,
      store: typeof window.ioliteStore,
      digest: typeof window.ioliteDigest,
      normSlides: typeof window.normSlides
    }));
    expect(types.src).toBe('object');
    expect(types.store).not.toBe('undefined');
    expect(types.digest).not.toBe('undefined');
    expect(types.normSlides).not.toBe('undefined');
  });

  test('ioliteStore.selfTest passes', async ({ page }) => {
    await openApp(page);
    const result = await page.evaluate(async () => {
      if (!window.ioliteStore || typeof window.ioliteStore.selfTest !== 'function') {
        return { threw: 'selfTest is missing' };
      }
      try {
        return { value: await window.ioliteStore.selfTest() };
      } catch (e) {
        return { threw: String((e && e.message) || e) };
      }
    });
    expect(result.threw).toBeUndefined();
    if (result.value !== undefined) expect(result.value).toBeTruthy();
  });

  test('sidebar switches library view on and off', async ({ page }) => {
    await openApp(page);
    const sidebar = page.locator('#app-nav');
    await sidebar.locator('[data-nav="library"]').click();
    await expect(page.locator('#lib-view')).not.toHaveClass(/\bhidden\b/);
    await sidebar.locator('[data-nav="flash"]').click();
    await expect(page.locator('#lib-view')).toHaveClass(/\bhidden\b/);
  });
});

test.describe('mobile 390x800', () => {
  test.use({ viewport: { width: 390, height: 800 } });
  test.describe.configure({ timeout: 20000 });

  test('bottom navigation is visible', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('#bottom-nav')).toBeVisible();
  });
});
