// The Invoices page: grouped by week, a bar that stays in view, and the one-go fix for old unpaid invoices.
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
  await page.click('.rail [data-tab=queue]');
});

test('invoices are grouped by the week of the work; the latest weeks are open and older ones collapse', async () => {
  const heads = page.locator('.q-gh');
  expect(await heads.count()).toBeGreaterThan(3);
  await expect(heads.first()).toHaveAttribute('aria-expanded', 'true');
  await expect(heads.nth(3)).toHaveAttribute('aria-expanded', 'false');
  const rowsBefore = await page.locator('#queueList li[data-id]').count();
  await heads.nth(3).click();
  await expect(page.locator('.q-gh').nth(3)).toHaveAttribute('aria-expanded', 'true');
  expect(await page.locator('#queueList li[data-id]').count()).toBeGreaterThan(rowsBefore);
  // every invoice the old flat list showed is still reachable: open all weeks and count
  const total = await page.evaluate(() => window.IM.db.invoices.filter(i => !i.archived).length);
  for (let i = 0; i < await page.locator('.q-gh').count(); i++) { const h = page.locator('.q-gh').nth(i); if ((await h.getAttribute('aria-expanded')) === 'false') await h.click(); }
  expect(await page.locator('#queueList li[data-id]').count()).toBe(total);
  expect(errors).toEqual([]);
});

test('the bulk bar stays in view and says what is selected', async () => {
  const bar = page.locator('#bulkBar');
  await expect(bar).toBeVisible();
  await expect(page.locator('#bulkInfo')).toContainText('selected');
  await page.evaluate(() => window.scrollTo(0, 0));
  const box = await bar.boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(800);                                // inside the first screen, not at the foot of a long list
  await page.screenshot({ path: 'test-results/screens/invoices-grouped.png' });
});

test('old unpaid invoices can be marked paid in one go, and undone', async () => {
  const before = await page.evaluate(() => {
    const { db, H, P } = window.IM; const d = new Date(); const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const cutoff = P.addDays(P.mondayOf(iso), -14);
    const old = db.invoices.filter(i => !i.legacy && !i.paid && i.date < cutoff);
    return { n: old.length, sum: old.reduce((s, i) => s + H.totals(i).total, 0), ids: old.map(i => i.id), unpaid: db.invoices.filter(i => !i.legacy && !i.paid).length };
  });
  expect(before.n).toBeGreaterThan(10);
  const note = page.locator('#oldUnpaid');
  await expect(note).toBeVisible();
  await expect(note).toContainText(`${before.n} invoices`);
  await page.click('#markOld');
  await expect(page.locator('#askDialog')).toContainText(`Mark ${before.n} invoices`);
  await page.click('#askOk');
  await expect(note).toContainText(`Marked ${before.n} invoices as paid`);
  const after = await page.evaluate(ids => ids.map(id => { const i = window.IM.db.invoices.find(x => x.id === id); return [i.paid, i.paidDate === i.date]; }), before.ids);
  expect(after.every(([p, same]) => p && same)).toBe(true);
  await expect(page.locator('#queueBand .band-item.lead')).toContainText(String(before.unpaid - before.n));
  await page.click('#undoOld');
  const undone = await page.evaluate(ids => ids.every(id => { const i = window.IM.db.invoices.find(x => x.id === id); return i.paid === false && i.paidDate === undefined; }), before.ids);
  expect(undone).toBe(true);
  await expect(note).toContainText(`${before.n} invoices`);                           // the notice offers them again
  expect(errors).toEqual([]);
});
