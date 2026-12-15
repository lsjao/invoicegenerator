// End-to-end: import the real setup file, check hours migration, paste, missing hours, export and re-import.
import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { SETUP_FILE } from './lib.mjs';

const PW = process.env.INVOICE_PW;
test.skip(!PW, 'INVOICE_PW is not set');
const baseline = JSON.parse(readFileSync('data/baseline-totals.json', 'utf8'));

test.describe.configure({ mode: 'serial' });
let page; const errors = [];

async function importFile(path) {
  await page.evaluate(() => window.IM.openExport());
  await page.setInputFiles('#xpImport', path);
  await page.fill('#pwInput', PW);
  await page.click('#pwDialog button[value=ok]');
  await page.click('#askOk');
  await expect(page.locator('#toast')).toContainText('Setup imported', { timeout: 60000 });
}
const snapshot = () => page.evaluate(() => window.IM.db.invoices.map(i => ({ id: i.id, number: i.number, ...window.IM.H.totals(i), schema: window.IM.db.schema, items: i.items })));

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('/index.html');
  await page.fill('#lockPw', PW); await page.fill('#lockPw2', PW); await page.click('#lockGo');
  await expect(page.locator('body.unlocked')).toBeVisible({ timeout: 30000 });
});

test('importing the 12 Dec setup file keeps every invoice total identical after the hours migration', async () => {
  await importFile(SETUP_FILE);
  const now = await snapshot();
  expect(now.length).toBe(baseline.length);
  for (const b of baseline) {
    const n = now.find(x => x.id === b.id);
    expect(n, b.id).toBeTruthy();
    expect(n.total, `${b.number || b.id} total`).toBe(b.total);
    expect(n.sub, `${b.number || b.id} subtotal`).toBe(b.sub);
    expect(n.number).toBe(b.number || '');
  }
  expect(now[0].schema).toBe(2);
});

test('labour lines are in hours at an hourly price', async () => {
  const r = await page.evaluate(() => {
    const inv = window.IM.db.invoices.find(i => i.number === 'INV-0147');
    const labour = window.IM.db.invoices.flatMap(i => i.items).filter(it => it.price === 20 && it.qty === 8).length;
    const andrei = window.IM.db.invoices.find(i => i.number === 'INV-0144');
    return { labour, andrei: andrei.items.map(it => [it.qty, it.price]) };
  });
  expect(r.labour).toBeGreaterThan(100);
  expect(r.andrei.some(([q, p]) => p === 16.25)).toBe(true);   // £130 a day is £16.25 an hour
});

test('quick paste by person gives hours, price per hour and the same total', async () => {
  await page.click('.rail [data-tab=create]');
  await page.click('[data-mode=paste]');
  await page.fill('#pasteBox', `For the week of November 30, 2026:\n\nAndrei Gogoi\n4 x 38WS (Monday 30/11/26, Tuesday 01/12/26, Wednesday 02/12/26, Thursday 03/12/26)`);
  await page.click('#extractBtn');
  await page.click('[data-mode=form]');
  const rows = page.locator('#itemsBody tr');
  await expect(rows).toHaveCount(4);
  await expect(rows.first().locator('[data-f=qty]')).toHaveValue('8');
  await expect(rows.first().locator('[data-f=price]')).toHaveValue('16.25');
  await expect(page.locator('#formTotal')).toContainText('£520.00');
  await expect(page.locator('#formTotal')).toContainText('32h worked = 4 days');
});

test('missing hours take £20 an hour off and count no days', async () => {
  await page.click('#addMissing');
  const row = page.locator('#itemsBody tr').last();
  await row.locator('[data-f=qty]').fill('4');
  await expect(row.locator('.amt')).toHaveText('(80.00)');
  await expect(page.locator('#formTotal')).toContainText('£440.00');
  await expect(page.locator('#formTotal')).toContainText('4h missing');
  await expect(page.locator('#formTotal')).toContainText('32h worked = 4 days');
});

test('invoice preview shows hours and price per hour; queue numbering and duplicate check still work', async () => {
  await page.click('#newInvoice').catch(() => {});
  if (await page.locator('#askOk').isVisible()) await page.click('#askOk');
  await page.click('[data-mode=paste]');
  const text = `For the week of December 14, 2026:\n\nAndrei Gogoi\n4 x 38WS (Monday 14/12/26, Tuesday 15/12/26, Wednesday 16/12/26, Thursday 17/12/26)`;
  await page.fill('#pasteBox', text);
  await page.click('#extractBtn');
  await expect(page.locator('#preview')).toContainText('Price per hour');
  await expect(page.locator('#preview')).toContainText('Total GBP520.00');
  await page.click('[data-gostep=finish]');
  const count = await page.evaluate(() => window.IM.db.invoices.length);
  await page.click('#addToQueue');
  await expect.poll(() => page.evaluate(() => window.IM.db.invoices.length)).toBe(count + 1);
  const added = await page.evaluate(() => { const i = window.IM.db.invoices[window.IM.db.invoices.length - 1]; return { number: i.number, total: window.IM.H.totals(i).total, qty: i.items.map(x => x.qty), price: i.items.map(x => x.price) }; });
  expect(added.number).toBe('INV-0152');
  expect(added.total).toBe(520);
  expect(added.qty).toEqual([8, 8, 8, 8]);
  expect(added.price).toEqual([16.25, 16.25, 16.25, 16.25]);
  // same days again: duplicate dialog offers the choices, nothing is added until chosen
  await page.click('.rail [data-tab=create]');
  await page.click('#newInvoice'); if (await page.locator('#askOk').isVisible()) await page.click('#askOk');
  await page.click('[data-mode=paste]');
  await page.fill('#pasteBox', text);
  await page.click('#extractBtn');
  await page.click('[data-gostep=finish]');
  await page.click('#addToQueue');
  await expect(page.locator('#dupDialog')).toBeVisible();
  await expect(page.locator('#dupText')).toContainText('INV-0152 already has');
  await page.click('#dupDialog [data-close=cancel]');
  expect(await page.evaluate(() => window.IM.db.invoices.length)).toBe(count + 1);
});

test('every tab draws without errors and shows hours and decimal days', async () => {
  mkdirSync('test-results/screens', { recursive: true });
  for (const tab of ['create', 'queue', 'pay', 'subs', 'props', 'timesheet', 'sheet', 'dash', 'settings']) {
    // Timesheet and Weekly sheet share one rail item ("Sheets"); each has a switch at the top of its view
    if (tab === 'sheet') await page.click('.tab-link[data-tab=sheet]:visible'); else await page.click(`.rail [data-tab=${tab}]`);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `test-results/screens/${tab}.png`, fullPage: false });
  }
  await page.click('.rail [data-tab=timesheet]');
  // Roman's INV-0146 week: 0.25+0.375+0.875+0.125+0.5+0.125 days = 2.25 days; chips show hours for part days
  await page.click('#tsPrev'); await page.click('#tsPrev');   // the week of 29 Nov
  await expect(page.locator('#tsWeek')).toContainText('122GR 2h');
  await expect(page.locator('#tsWeek')).toContainText('2.375');   // Jurijs: decimal days
  expect(errors).toEqual([]);
});

test('export then re-import the new shape changes nothing', async () => {
  const before = await snapshot();
  const text = await page.evaluate(() => window.Vault.exportBackup(window.IM.db));
  mkdirSync('data', { recursive: true });
  writeFileSync('data/roundtrip-setup.json', text);
  expect(JSON.parse(text).v).toBe(2);
  await importFile('data/roundtrip-setup.json');
  const after = await snapshot();
  expect(after).toEqual(before);
  expect(errors).toEqual([]);
});
