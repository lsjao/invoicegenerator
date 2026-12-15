// The Dashboard: one line of filters, four figures that compare with the period before, one main chart.
import { test, expect } from '@playwright/test';
import { SETUP_FILE } from './lib.mjs';

const PW = process.env.INVOICE_PW;
test.skip(!PW, 'INVOICE_PW is not set');
test.describe.configure({ mode: 'serial' });
let page; const errors = [];

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1366, height: 800 } });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await page.goto('/index.html');
  await page.fill('#lockPw', PW); await page.fill('#lockPw2', PW); await page.click('#lockGo');
  await expect(page.locator('body.unlocked')).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => window.IM.openExport());
  await page.setInputFiles('#xpImport', SETUP_FILE);
  await page.fill('#pwInput', PW); await page.click('#pwDialog button[value=ok]'); await page.click('#askOk');
  await expect(page.locator('#toast')).toContainText('Setup imported', { timeout: 60000 });
  await page.click('.rail [data-tab=dash]');
});

test('four figures, and the filters sit on one line', async () => {
  await expect(page.locator('#kpis .band-item')).toHaveCount(4);
  const total = await page.evaluate(() => window.Dashboard.allRows().reduce((s, r) => s + r.gross, 0));
  await expect(page.locator('#kpis .band-item.lead')).toContainText('£' + total.toLocaleString('en-GB', { minimumFractionDigits: 2 }));
  const box = await page.locator('.dash-filters').boundingBox();
  expect(box.height).toBeLessThan(60);                                           // one row, not a card of five stacked labels
  await page.screenshot({ path: 'test-results/screens/dashboard.png', fullPage: true });
});

test('a period shows what it compares with, worked out from the rows', async () => {
  await page.selectOption('#fPeriod', 'lastmonth');
  const exp = await page.evaluate(() => {
    const now = new Date(), iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const a = iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), b = iso(new Date(now.getFullYear(), now.getMonth(), 0));
    const pa = iso(new Date(now.getFullYear(), now.getMonth() - 2, 1)), pb = iso(new Date(now.getFullYear(), now.getMonth() - 1, 0));
    const rows = window.Dashboard.allRows();
    const sum = (x, y) => rows.filter(r => r.date >= x && r.date <= y).reduce((s, r) => s + r.gross, 0);
    return { cur: sum(a, b), prev: sum(pa, pb) };
  });
  const lead = page.locator('#kpis .band-item.lead');
  await expect(lead).toContainText('£' + exp.cur.toLocaleString('en-GB', { minimumFractionDigits: 2 }));
  await expect(lead).toContainText('vs the month before');
  const diff = exp.cur - exp.prev;
  if (diff) await expect(lead).toContainText((diff > 0 ? '+' : '−') + '£' + Math.abs(diff).toLocaleString('en-GB', { minimumFractionDigits: 2 }));
  await page.selectOption('#fPeriod', 'all');
});

test('one main chart with the latest week in gold; the waiting list is short and the rest is in Invoices', async () => {
  await expect(page.locator('.vbar.cur')).toHaveCount(1);
  expect(await page.locator('#payTable tbody tr').count()).toBeLessThanOrEqual(6);
  const btn = page.locator('#payAll');
  await expect(btn).toContainText('See all');
  await btn.click();
  await expect(page.locator('#pageTitle')).toHaveText('Invoices');
  await page.click('.rail [data-tab=dash]');
});

test('ranked lists show eight rows, then all on request; calendar and lines share one panel', async () => {
  const subs = page.locator('#chSub .hbar');
  expect(await subs.count()).toBe(8);
  await page.click('[data-expand=chSub]');
  expect(await subs.count()).toBeGreaterThan(8);
  await page.click('[data-expand=chSub]');
  expect(await subs.count()).toBe(8);
  await expect(page.locator('#calendar')).toBeVisible();
  await expect(page.locator('#lineTable')).toBeHidden();
  await page.click('[data-dt=lines]');
  await expect(page.locator('#lineTable')).toBeVisible();
  await expect(page.locator('#calendar')).toBeHidden();
  await expect(page.locator('#lineCount')).toContainText('lines');
  expect(errors).toEqual([]);
});

test('adjustment lines sit on the Friday of the work they adjust, and no money moves', async () => {
  const r = await page.evaluate(() => {
    const rows = window.Dashboard.allRows(), C = window.PayCalc, { db, canonSub, canonSite, fileName, H } = window.IM;
    const pick = (num, label) => rows.filter(x => x.inv.number === num && new RegExp(label, 'i').test(x.it.label)).map(x => x.date);
    const pay = C.build(db, { canonSub, canonSite, fileName }).filter(x => ['INV-0123', 'INV-0129'].includes(x.number)).map(x => [x.number, x.payWeek]);
    return { ded: pick('INV-0123', 'deduction'), add: pick('INV-0129', 'additional'), corr: pick('INV-0129', 'correction'), pay, total: db.invoices.filter(i => i.number === 'INV-0123').map(i => H.totals(i).total) };
  });
  expect(r.ded).toEqual(['2026-11-13']);              // typed 19 Nov, for the week of 9 Nov
  expect(r.add).toEqual(['2026-11-20']);              // typed 27 Nov, for the week of 16 Nov
  expect(r.corr).toEqual(['2026-11-20']);
  expect([...new Set(r.pay.filter(x => x[0] === 'INV-0123').map(x => x[1]))]).toEqual(['2026-11-13']);
  expect([...new Set(r.pay.filter(x => x[0] === 'INV-0129').map(x => x[1]))]).toEqual(['2026-11-20']);
  expect(errors).toEqual([]);
});
