// Moving to a new address: first load, import of the setup file, the real headers, and no outside requests.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { SETUP_FILE } from './lib.mjs';

const PW = process.env.INVOICE_PW;
test.skip(!PW, 'INVOICE_PW is not set');
const baseline = JSON.parse(readFileSync('data/baseline-totals.json', 'utf8'));
test.describe.configure({ mode: 'serial' });

let page; const outside = [], errors = [];
test.beforeAll(async ({ browser, baseURL }) => {
  page = await browser.newPage();
  await page.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
  const origin = new URL(baseURL).origin;
  page.on('request', r => { const u = r.url(); if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')) outside.push(u); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
});

test('a brand new address offers "Import setup file" first', async () => {
  await page.goto('/index.html');
  const btn = page.locator('.lock-import-btn');
  await expect(btn).toBeVisible();
  await expect(btn).toContainText('Import setup file');
  await expect(page.locator('.lock-card')).toContainText('Your data is kept in each browser');
  await expect(page.locator('#lockGo')).toContainText('Create password');      // starting empty is still there, second
  await page.screenshot({ path: 'test-results/screens/first-load.png' });
});

test('importing the setup file on first load: wrong password is refused, right password opens everything', async () => {
  await page.setInputFiles('#lockFile', SETUP_FILE);
  await expect(page.locator('#lockImpName')).toContainText('invoice-maker-setup');
  await page.fill('#lockImpPw', 'not-the-password');
  await page.click('#lockImpGo');
  await expect(page.locator('#lockErr')).toContainText('Wrong password');
  await expect(page.locator('body.unlocked')).toHaveCount(0);
  await page.fill('#lockImpPw', PW);
  await page.click('#lockImpGo');
  await expect(page.locator('body.unlocked')).toBeVisible({ timeout: 60000 });
  const now = await page.evaluate(() => window.IM.db.invoices.map(i => ({ id: i.id, ...window.IM.H.totals(i), schema: window.IM.db.schema })));
  expect(now.length).toBe(baseline.length);
  for (const b of baseline) { const n = now.find(x => x.id === b.id); expect(n.total, b.number || b.id).toBe(b.total); }
  expect(now[0].schema).toBe(2);
});

test('after a reload the same password unlocks the imported data', async () => {
  await page.reload();
  await expect(page.locator('#lockPw')).toBeVisible();
  await expect(page.locator('.lock-import-btn')).toHaveCount(0);                 // data is here now: just unlock
  await page.fill('#lockPw', PW); await page.click('#lockGo');
  await expect(page.locator('body.unlocked')).toBeVisible({ timeout: 60000 });
  expect(await page.evaluate(() => window.IM.db.invoices.length)).toBe(baseline.length);
});

test('a wrong file is explained, not swallowed', async ({ browser, baseURL }) => {
  const p2 = await browser.newPage();
  await p2.goto(baseURL + '/index.html');
  await p2.setInputFiles('#lockFile', { name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
  await expect(p2.locator('#lockErr')).toContainText('not an Invoice Maker setup file');
  await p2.setInputFiles('#lockFile', { name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('not json') });
  await expect(p2.locator('#lockErr')).toContainText('could not be read');
  await p2.close();
});

test('the site is served with the security headers and nothing is blocked or fetched from outside', async ({}, info) => {
  if (info.project.name === 'dist') {
    const res = await page.request.get('/index.html');
    const h = res.headers();
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['content-security-policy']).toContain("default-src 'none'");
    expect(h['content-security-policy']).toContain("connect-src 'self'");
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['referrer-policy']).toBe('no-referrer');
    expect(h['cache-control']).toBe('no-cache');
    expect(h['x-robots-tag']).toContain('noindex');
    const html = await res.text();
    expect(html).toContain('http-equiv="Content-Security-Policy"');               // the meta tag stays as well
    expect(html).toContain('name="robots" content="noindex');
    const js = html.match(/src="(js\/app\.[0-9a-f]{10}\.js)"/);
    expect(js, 'hashed script name').toBeTruthy();
    const jsRes = await page.request.get('/' + js[1]);
    expect(jsRes.headers()['cache-control']).toContain('immutable');
  }
  for (const tab of ['queue', 'pay', 'subs', 'props', 'timesheet', 'dash', 'settings', 'create']) await page.click(`.rail [data-tab=${tab}]`);
  expect(await page.evaluate(() => window.__csp)).toEqual([]);
  expect(outside).toEqual([]);
});

test('an invoice PDF is made under the strict policy', async () => {
  await page.click('.rail [data-tab=queue]');
  const dl = page.waitForEvent('download', { timeout: 60000 });
  await page.locator('#queueList li[data-id]').first().getByRole('button', { name: 'PDF' }).click();
  const d = await dl;
  expect(d.suggestedFilename()).toMatch(/^INV-\d{4} - .+\.pdf$/);
  expect(await page.evaluate(() => window.__csp)).toEqual([]);
  expect(outside).toEqual([]);
  expect(errors).toEqual([]);
});
