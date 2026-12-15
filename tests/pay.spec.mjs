// End-to-end: the Pay tab on the real setup file. Totals are checked against the invoices themselves.
import { test, expect } from '@playwright/test';
import { SETUP_FILE } from './lib.mjs';

const PW = process.env.INVOICE_PW;
test.skip(!PW, 'INVOICE_PW is not set');
test.describe.configure({ mode: 'serial' });
let page, ctx; const errors = [];

test.beforeAll(async ({ browser }) => {
  ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('/index.html');
  await page.fill('#lockPw', PW); await page.fill('#lockPw2', PW); await page.click('#lockGo');
  await expect(page.locator('body.unlocked')).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => window.IM.openExport());
  await page.setInputFiles('#xpImport', SETUP_FILE);
  await page.fill('#pwInput', PW); await page.click('#pwDialog button[value=ok]'); await page.click('#askOk');
  await expect(page.locator('#toast')).toContainText('Setup imported', { timeout: 60000 });
});

test('every invoice is split into pay-week rows that add up to its total', async () => {
  const r = await page.evaluate(() => {
    const { db, H, canonSub, canonSite, fileName } = window.IM;
    const rows = window.PayCalc.build(db, { canonSub, canonSite, fileName, includePast: true });
    const bad = [];
    for (const inv of db.invoices) {
      const sum = rows.filter(x => x.invId === inv.id).reduce((s, x) => s + x.total, 0);
      if (Math.abs(sum - H.totals(inv).total) > 1e-9) bad.push([inv.number || inv.id, sum, H.totals(inv).total]);
    }
    return { bad, invoices: db.invoices.length, rows: rows.length, weekdays: [...new Set(rows.map(x => new Date(x.payWeek + 'T00:00:00Z').getUTCDay()))] };
  });
  expect(r.bad).toEqual([]);
  expect(r.rows).toBeGreaterThan(r.invoices);        // some invoices have several properties or pay weeks
  expect(r.weekdays).toEqual([5]);                   // every pay week is a Friday
});

test('the Pay tab shows To pay grouped by contact with a grand total that matches the rows', async () => {
  await page.click('.rail [data-tab=pay]');
  await page.locator('#payUnpaid').uncheck();
  await expect(page.locator('.pay-table')).toBeVisible();
  const shown = await page.locator('.pay-grand td.r').innerText();
  const expected = await page.evaluate(() => {
    const { db, canonSub, canonSite, fileName } = window.IM;
    const rows = window.PayCalc.build(db, { canonSub, canonSite, fileName });
    const fri = window.Pay.state.friday;
    return window.PayCalc.money(rows.filter(r => r.payWeek === fri).reduce((s, r) => s + r.total, 0));
  });
  expect(shown).toBe(expected);
  await expect(page.locator('.pay-sub').first()).toContainText('total');
  await page.screenshot({ path: 'test-results/screens/pay-topay.png' });
});

test('Without £ sign removes the pound sign from the table and the copied text', async () => {
  await page.locator('#payNoPound').check();
  expect(await page.locator('#payWrap').innerText()).not.toContain('£');
  await page.click('#payCopy');
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text.split(/\r?\n/)[0]).toBe('Date Issued\tContact\tProperty\tTo Pay this Week');
  expect(text).not.toContain('£');
  expect(text.split(/\r?\n/).pop()).toMatch(/^\tGrand total\t\t[\d,]+\.\d\d$/);
  await page.locator('#payNoPound').uncheck();
  await page.click('#payCopy');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('£');
});

test('Invoice rows table lists one row per invoice per property with decimal days and the PDF file name', async () => {
  await page.click('[data-payview=rows]');
  await expect(page.locator('.pay-table thead')).toContainText('No. of Days');
  const first = await page.locator('.pay-table tbody tr').first().innerText();
  expect(first).toMatch(/INV-\d{4} - .+\.pdf/);
  await page.click('#payCopy');
  const tsv = await page.evaluate(() => navigator.clipboard.readText());
  expect(tsv.split(/\r?\n/)[0]).toBe('Date Issued\tDate Paid\tContact\tProperty\tRate\tNo. of Days\tTotal\tInvoice Link');
  expect(tsv.split(/\r?\n/).every(l => l.split('\t').length === 8)).toBe(true);
  await page.screenshot({ path: 'test-results/screens/pay-rows.png' });
});

test('a PDF of the table downloads', async () => {
  const dl = page.waitForEvent('download', { timeout: 60000 });
  await page.click('#payPdf');
  const d = await dl;
  expect(d.suggestedFilename()).toMatch(/^Pay rows \d{4}-\d{2}-\d{2}\.pdf$/);
});

test('Reconcile shows the last checked log, with mismatch rows tinted', async () => {
  await page.click('[data-payview=reconcile]');
  await expect(page.locator('#payWrap')).toContainText('Paste the week');
  const pick = await page.evaluate(() => {
    const first = s => s.name.split(' ')[0].toLowerCase();
    const subs = window.IM.db.subs.filter(s => +s.rate && window.IM.db.subs.filter(o => first(o) === first(s)).length === 1).slice(0, 2);
    const site = window.IM.db.sites.find(s => /^\d{2,3}[A-Z]{2}$/.test(s.code)).code;
    return { a: subs[0].name.split(' ')[0], b: subs[1].name.split(' ')[0], site };
  });
  await page.click('.rail [data-tab=create]'); await page.click('[data-mode=paste]');
  await page.fill('#pasteBox', `For the week of December 14, 2026:\nMonday:\n${pick.site}:\n- ${pick.a}\n- ${pick.b}\nTuesday:\n${pick.site}:\n- ${pick.a}\n\n${pick.a} - 2 days\n${pick.b} - 2 days`);
  await page.click('#extractBtn');
  await expect(page.locator('.log-table')).toBeVisible();
  await page.click('.rail [data-tab=pay]');
  await page.click('[data-payview=reconcile]');
  await expect(page.locator('.pay-table tbody tr')).toHaveCount(2);
  await expect(page.locator('.pay-table tr.log-diff')).toHaveCount(2);        // one differs from the summary, and neither has an invoice yet
  await page.click('#payCopy');
  const tsv = await page.evaluate(() => navigator.clipboard.readText());
  expect(tsv.split(/\r?\n/)[0]).toBe('Subcontractor\tSummary\tTotal\tLog per day\tLogged £\tDifference\tSeparate\tTotal\tInvoiced\tInvoice total\tInvoices\tCheck\tNotes');
  await page.screenshot({ path: 'test-results/screens/pay-reconcile.png' });
  expect(errors).toEqual([]);
});

test('Reconcile also checks the invoices: not invoiced yet, agrees, then a day short after the log changes', async () => {
  const pick = await page.evaluate(() => {
    const first = s => s.name.split(' ')[0].toLowerCase();
    const subs = window.IM.db.subs.filter(s => +s.rate && window.IM.db.subs.filter(o => first(o) === first(s)).length === 1).slice(0, 2);
    return { a: subs[0], b: subs[1], site: window.IM.db.sites.find(s => /^\d{2,3}[A-Z]{2}$/.test(s.code)).code };
  });
  const A = pick.a.name.split(' ')[0], B = pick.b.name.split(' ')[0];
  const log1 = `For the week of December 14, 2026:\nMonday:\n${pick.site}:\n- ${A}\n- ${B}\nTuesday:\n${pick.site}:\n- ${A}\n\n${A} - 2 days\n${B} - 1 day`;
  await page.click('.rail [data-tab=create]'); await page.click('[data-mode=paste]');
  await page.fill('#pasteBox', log1); await page.click('#extractBtn');
  await expect(page.locator('.log-table')).toBeVisible();
  // nothing invoiced for that week yet
  await page.click('.rail [data-tab=pay]'); await page.click('[data-payview=reconcile]');
  await expect(page.locator('.pay-table tbody tr', { hasText: pick.a.name })).toContainText('Not invoiced yet');
  await expect(page.locator('.pay-table tbody tr', { hasText: pick.b.name })).toContainText('Not invoiced yet');
  // make the invoices from the log
  await page.click('.rail [data-tab=create]');
  await page.click('#logCreate');
  await expect(page.locator('.batch-item')).toHaveCount(2);
  await page.click('#batchQueue');
  await expect.poll(() => page.evaluate(() => window.IM.db.invoices.filter(i => !i.legacy && i.items.some(it => it.date === '2026-12-14')).length)).toBe(2);
  await page.click('.rail [data-tab=pay]'); await page.click('[data-payview=reconcile]');
  const rowA = page.locator('.pay-table tbody tr', { hasText: pick.a.name }), rowB = page.locator('.pay-table tbody tr', { hasText: pick.b.name });
  await expect(rowA).toContainText('Agrees');
  await expect(rowA.locator('a[data-inv]')).toHaveCount(1);
  await expect(rowA).not.toHaveClass(/log-diff/);
  await expect(rowB).not.toContainText('Not invoiced yet');
  await page.screenshot({ path: 'test-results/screens/pay-reconcile-invoices.png' });
  // the log changes: B worked the Tuesday as well, so the invoice is now a day short
  await page.click('.rail [data-tab=create]');
  await page.fill('#pasteBox', log1.replace(`- ${A}\n\n`, `- ${A}\n- ${B}\n\n`).replace(`${B} - 1 day`, `${B} - 2 days`));
  await page.click('#extractBtn');
  await expect(page.locator('.log-table')).toBeVisible();
  await page.click('.rail [data-tab=pay]'); await page.click('[data-payview=reconcile]');
  await expect(page.locator('.pay-table tbody tr', { hasText: pick.b.name })).toContainText('Invoice is 1 day short');
  await expect(page.locator('.pay-table tbody tr', { hasText: pick.b.name })).toHaveClass(/log-diff/);
  await expect(page.locator('.pay-table tbody tr', { hasText: pick.a.name })).toContainText('Agrees');
  await page.click('#payCopy');
  const tsv = await page.evaluate(() => navigator.clipboard.readText());
  expect(tsv).toContain('Invoice is'.length ? 'Invoice differs: −1 day' : '');
  expect(errors).toEqual([]);
});
