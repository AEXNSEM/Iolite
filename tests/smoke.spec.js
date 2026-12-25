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
    for (const id of ['lib-btn', 'lib-view', 'lib-drawer', 'fl-src', 'lib-store', 'gen-go', 'qgen-go', 'lv-ref']) {
      await expect(page.locator('#' + id)).toHaveCount(1);
    }
  });

  test('expected globals are defined', async ({ page }) => {
    await openApp(page);
    const types = await page.evaluate(() => ({
      src: typeof window.ioliteSrc,
      store: typeof window.ioliteStore,
      digest: typeof window.ioliteDigest,
      learn: typeof window.ioliteLearn,
      libio: typeof window.ioliteLibIO,
      normSlides: typeof window.normSlides
    }));
    expect(types.src).toBe('object');
    expect(types.store).not.toBe('undefined');
    expect(types.digest).not.toBe('undefined');
    expect(types.learn).toBe('object');
    expect(types.libio).toBe('object');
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

  test('ioliteLearn pure helpers', async ({ page }) => {
    await openApp(page);
    const r = await page.evaluate(() => {
      const L = window.ioliteLearn;
      const es = [];
      for (let i = 0; i < 305; i++) es.push({ key: 'k' + i, used: i });
      const ev = L.pickEvict(es, 300);
      return {
        nq: L.normQuery('Slide 12: Mantle Convection'),
        nqP: L.normQuery('p. 4   Fault Types', true),
        freshEdge: L.isFresh(100, 200, 100),
        freshIn: L.isFresh(100, 199, 100),
        evLen: ev.length,
        evOld: ev.includes('k0') && ev.includes('k4'),
        evNew: ev.includes('k304'),
        ra5: L.retryAfterMs('5', 0),
        raEmpty: L.retryAfterMs('', 0),
        raBig: L.retryAfterMs('9999', 0),
        wt: L.wikiTitle('Mantle (geology)')
      };
    });
    expect(r.nq).toBe('mantle convection');
    expect(r.nqP).toBe('Fault Types');
    expect(r.freshEdge).toBe(false);
    expect(r.freshIn).toBe(true);
    expect(r.evLen).toBe(5);
    expect(r.evOld).toBe(true);
    expect(r.evNew).toBe(false);
    expect(r.ra5).toBe(5000);
    expect(r.raEmpty).toBe(30000);
    expect(r.raBig).toBe(120000);
    expect(r.wt).toBe('Mantle_(geology)');
  });

  test('learn lookup shows a stubbed Wikipedia summary', async ({ page }) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Content-Type': 'application/json' };
    await page.route('**/en.wikipedia.org/**', route => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors, body: '' });
      const u = req.url();
      if (u.includes('/api/rest_v1/page/summary/')) {
        return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ type: 'standard', title: 'Mantle (geology)', description: 'Layer inside a planetary body', extract: 'The mantle is a layer inside a planetary body.', thumbnail: { source: 'https://upload.wikimedia.org/mantle.png' }, content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Mantle_(geology)' } } }) });
      }
      return route.fulfill({ status: 200, headers: cors, body: JSON.stringify(['mantle', [], [''], ['']]) });
    });
    await openApp(page);
    await page.evaluate(() => window.ioliteLearn.lookup('mantle'));
    await expect(page.locator('#lm-panel')).toContainText('Mantle (geology)', { timeout: 10000 });
    await expect(page.locator('#lm-panel')).toContainText('The mantle is a layer inside a planetary body.');
    await expect(page.locator('#lm-card a')).toHaveAttribute('href', 'https://en.wikipedia.org/wiki/Mantle_(geology)');
  });

  test('question bank: browse manifest, answer MCQ and reveal theory', async ({ page }) => {
    await openApp(page);
    await page.locator('#app-nav [data-nav="qbank"]').click();
    await expect(page.locator('#qb-view')).not.toHaveClass(/\bhidden\b/);
    const subj = page.locator('#qb-list .qb-subj', { hasText: 'core-mathematics' });
    await expect(subj).toHaveCount(1);
    await subj.click();
    await expect(page.locator('details.qb-card')).toHaveCount(2);
    const mcq = page.locator('details.qb-card[data-type="mcq"]');
    await mcq.locator('summary').click();
    await expect(page.locator('#qb-view')).not.toContainText('Drops the minus sign');
    await expect(page.locator('#qb-view')).not.toContainText('Sum = -b/a');
    await mcq.locator('[data-opt="c"]').click();
    await expect(mcq).toContainText('Sum = -b/a');
    await expect(mcq).toContainText('Correct');
    const th = page.locator('details.qb-card[data-type="theory"]');
    await th.locator('summary').click();
    await expect(page.locator('#qb-view')).not.toContainText('Correct factorisation');
    await th.locator('.qb-reveal').first().click();
    await expect(th).toContainText('Correct factorisation');
  });

  test('library storage diagnostics controls exist in #lib-store', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('#lib-store #lib-diag')).toHaveCount(1);
    await expect(page.locator('#lib-store #lib-sweep')).toHaveCount(1);
    await expect(page.locator('#lib-store #lib-diag-out')).toHaveCount(1);
  });

  test('library export/import controls exist', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('#lib-export')).toHaveCount(1);
    await expect(page.locator('#lib-import')).toHaveCount(1);
    await expect(page.locator('#lib-import-file')).toHaveCount(1);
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
