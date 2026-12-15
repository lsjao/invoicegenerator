// The property map. The map tiles and the postcode service are mocked: tests never touch the real internet.
import { test, expect } from '@playwright/test';
import { SETUP_FILE } from './lib.mjs';

const PW = process.env.INVOICE_PW;
test.skip(!PW, 'INVOICE_PW is not set');
test.describe.configure({ mode: 'serial' });
let page; const errors = [], external = [], geoBodies = [];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
// a stable made-up place for each postcode, around Rugby, with every ninth one "not found"
const fake = q => { let h = 0; for (const c of q) h = (h * 31 + c.charCodeAt(0)) % 9973; return h % 9 === 0 ? null : { latitude: 52.30 + (h % 100) / 1000, longitude: -1.35 + ((h >> 3) % 120) / 1000 }; };

test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('request', r => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && u.protocol.startsWith('http')) external.push(u.hostname); });
  await page.route('https://tile.openstreetmap.org/**', route => route.fulfill({ contentType: 'image/png', body: PNG }));
  await page.route('https://api.postcodes.io/postcodes', async route => {
    const body = JSON.parse(route.request().postData() || '{}'); geoBodies.push(body);
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ status: 200, result: (body.postcodes || []).map(q => ({ query: q, result: fake(q) })) }) });
  });
  await page.goto('/index.html');
  await page.fill('#lockPw', PW); await page.fill('#lockPw2', PW); await page.click('#lockGo');
  await expect(page.locator('body.unlocked')).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => window.IM.openExport());
  await page.setInputFiles('#xpImport', SETUP_FILE);
  await page.fill('#pwInput', PW); await page.click('#pwDialog button[value=ok]'); await page.click('#askOk');
  await expect(page.locator('#toast')).toContainText('Setup imported', { timeout: 60000 });
  await page.click('.rail [data-tab=props]');
});

test('the map offers to find locations, and says what it sends before sending anything', async () => {
  await page.click('[data-pv=map]');
  await expect(page.locator('#propMap')).toBeVisible();
  await expect(page.locator('#propListWrap')).toBeHidden();
  const need = await page.evaluate(() => window.PropMap.model().need.length);
  expect(need).toBeGreaterThan(5);
  await expect(page.locator('#pmFind')).toContainText(`Find ${need} locations`);
  await expect(page.locator('#pmMissing')).toContainText('Sends only the postcodes');
  expect(geoBodies.length).toBe(0);                                                         // nothing sent yet
  expect(external.filter(h => h === 'api.postcodes.io')).toEqual([]);
});

test('finding locations sends postcodes only, saves the coordinates, and puts spend on the map', async () => {
  await page.click('#pmFind');
  await expect(page.locator('#pmNote')).toContainText(/Found \d+ locations/);
  expect(geoBodies.length).toBe(1);
  expect(Object.keys(geoBodies[0])).toEqual(['postcodes']);
  expect(geoBodies[0].postcodes.every(p => /^[A-Z]{1,2}[0-9][A-Z0-9]? ?[0-9][A-Z]{2}$/.test(p))).toBe(true);   // only postcodes, no names or amounts
  const m = await page.evaluate(() => { const x = window.PropMap.model(); return { dots: x.withLoc.filter(y => y.band !== 'none').length, high: x.withLoc.filter(y => y.band === 'high').length, mid: x.withLoc.filter(y => y.band === 'mid').length, low: x.withLoc.filter(y => y.band === 'low').length, saved: window.IM.db.sites.filter(s => Number.isFinite(+s.lat) && s.lat !== '').length, hi: x.hiCut, lo: x.loCut }; });
  expect(m.dots).toBeGreaterThan(3);
  await expect(page.locator('.pm-dot')).toHaveCount(m.dots);
  expect(m.high).toBeGreaterThan(0); expect(m.low).toBeGreaterThan(0);
  expect(m.high + m.mid + m.low).toBe(m.dots);
  await expect(page.locator('.pm-high')).toHaveCount(m.high);
  await expect(page.locator('.pm-label')).toHaveCount(m.high);                              // the high spenders are named on the map
  await expect(page.locator('#pmLegend')).toContainText('High');
  await expect(page.locator('#pmFind')).toHaveCount(0);                                    // nothing left to ask for, even the ones the service did not recognise
  await expect(page.locator('#pmMissing')).toContainText('Postcode not recognised');
  expect(m.hi).toBeGreaterThan(m.lo);
  expect(m.saved).toBeGreaterThan(5);
  await page.screenshot({ path: 'test-results/screens/map.png' });
});

test('a property is a click away: the highest spender opens its figures, then its details', async () => {
  const top = await page.evaluate(() => { const x = window.PropMap.model().withLoc.filter(y => y.band !== 'none').sort((a, b) => b.st.amt - a.st.amt)[0]; return { code: x.s.code, amt: window.IM.gbp(x.st.amt) }; });
  await expect(page.locator('.pm-row').first()).toContainText(top.code);
  await page.locator('.pm-row').first().click();
  const pop = page.locator('.pm-pop');
  await expect(pop).toBeVisible();
  await expect(pop).toContainText(top.code);
  await expect(pop).toContainText(top.amt);
  await page.click('[data-pmopen]');
  await expect(page.locator('#propMapWrap')).toBeHidden();
  await expect(page.locator('#propDetail')).toBeVisible();
  await expect(page.locator('#propDetail')).toContainText(top.code);
});

test('the coordinates are kept: opening the map again asks the postcode service for nothing', async () => {
  await page.click('[data-pv=map]');
  await expect(page.locator('.pm-dot').first()).toBeVisible();
  expect(geoBodies.length).toBe(1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.check('#pmUnused');
  const all = await page.evaluate(() => window.PropMap.model().withLoc.length);
  await expect(page.locator('.pm-dot')).toHaveCount(all);                                    // properties with no spend appear as hollow dots
  // only the map tiles and the postcode service were ever contacted outside this site
  expect([...new Set(external)].sort()).toEqual(['api.postcodes.io', 'tile.openstreetmap.org']);
  expect(errors).toEqual([]);
});
