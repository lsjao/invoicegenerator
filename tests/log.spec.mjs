// End-to-end: the daily log in the app. Names and properties come from the imported setup file at run time,
// so no real names are written in this file.
import { test, expect } from '@playwright/test';
import { SETUP_FILE } from './lib.mjs';

const PW = process.env.INVOICE_PW;
test.skip(!PW, 'INVOICE_PW is not set');
test.describe.configure({ mode: 'serial' });
let page, A, B, C, S1, S2; const errors = [];

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('/index.html');
  await page.fill('#lockPw', PW); await page.fill('#lockPw2', PW); await page.click('#lockGo');
  await expect(page.locator('body.unlocked')).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => window.IM.openExport());
  await page.setInputFiles('#xpImport', SETUP_FILE);
  await page.fill('#pwInput', PW); await page.click('#pwDialog button[value=ok]'); await page.click('#askOk');
  await expect(page.locator('#toast')).toContainText('Setup imported', { timeout: 60000 });
  // three saved people with a day rate and a first name nobody else shares, and two saved properties
  const pick = await page.evaluate(() => {
    const first = s => s.name.split(' ')[0].toLowerCase();
    const subs = window.IM.db.subs.filter(s => +s.rate && window.IM.db.subs.filter(o => first(o) === first(s)).length === 1);
    const sites = window.IM.db.sites.filter(s => /^\d{2,3}[A-Z]{2}$/.test(s.code));
    return { subs: subs.slice(0, 3).map(s => ({ name: s.name, first: s.name.split(' ')[0], rate: +s.rate })), sites: sites.slice(0, 2).map(s => s.code) };
  });
  [A, B, C] = pick.subs; [S1, S2] = pick.sites;
});

const logText = () => `For the week of December 14, 2026:
🎈Monday:
✅${S1.toLowerCase()}:
- ${A.first}
- ${B.first} 4h
✅${S2.toLowerCase()}:
- ${B.first} 4h
Tuesday:
✅${S1.toLowerCase()}:
- ${A.first} (left 15.30)
- ${B.first} -1h
- ${C.first}
Wednesday:
✅${S2.toLowerCase()}:
- ${A.first}

${A.first} - 3 days
${B.first} - 2 days
${C.first} - 2 days`;

test('a pasted daily log shows the comparison table before anything is created', async () => {
  const before = await page.evaluate(() => window.IM.db.invoices.length);
  await page.click('.rail [data-tab=create]'); await page.click('[data-mode=paste]');
  await page.fill('#pasteBox', logText());
  await page.click('#extractBtn');
  const table = page.locator('.log-table');
  await expect(table).toBeVisible();
  await expect(page.locator('#extractResult')).toContainText('Daily log read');
  await expect(page.locator('#logWeek')).toHaveValue('2026-12-14');
  await expect(table.locator('tbody tr')).toHaveCount(3);
  const rowA = table.locator('tbody tr', { hasText: A.name }), rowB = table.locator('tbody tr', { hasText: B.name }), rowC = table.locator('tbody tr', { hasText: C.name });
  await expect(rowA).toContainText('Agrees');
  await expect(rowB).toContainText('Agrees');
  await expect(rowB).toContainText('1h missing');
  await expect(rowC).toHaveClass(/log-diff/);          // mismatch rows are tinted
  await expect(rowC).toContainText('−1 d');
  await expect(rowA).not.toHaveClass(/log-diff/);
  expect(await page.evaluate(() => window.IM.db.invoices.length)).toBe(before);   // nothing created yet
  await page.locator('#extractResult').screenshot({ path: 'test-results/screens/log-check.png' });
});

test('creating from the log makes one invoice per person in hours, with missing hours taken off', async () => {
  const before = await page.evaluate(() => window.IM.db.invoices.length);
  await page.click('#logCreate');
  await expect(page.locator('.batch-item')).toHaveCount(3);
  await page.click('#batchQueue');
  await expect.poll(() => page.evaluate(() => window.IM.db.invoices.length)).toBe(before + 3);
  const made = await page.evaluate(() => window.IM.db.invoices.slice(-3).map(i => ({ name: i.from.name, number: i.number, total: window.IM.H.totals(i).total, items: i.items })));
  expect(made.map(m => m.number)).toEqual(['INV-0152', 'INV-0153', 'INV-0154']);
  const by = n => made.find(m => m.name === n);
  const hourly = r => r / 8;
  expect(by(A.name).total).toBe(24 * hourly(A.rate));
  expect(by(B.name).total).toBe(16 * hourly(B.rate) - 20);
  expect(by(C.name).total).toBe(8 * hourly(C.rate));
  const b = by(B.name).items;
  expect(b.filter(i => i.missing)).toHaveLength(1);
  expect(b.find(i => i.missing)).toMatchObject({ qty: 1, price: -20, date: '2026-12-15', site: S1 });
  expect(b.filter(i => !i.missing).map(i => i.qty).sort()).toEqual([4, 4, 8]);
  expect(by(A.name).items.map(i => i.date).sort()).toEqual(['2026-12-14', '2026-12-15', '2026-12-16']);
  expect(by(A.name).items.find(i => i.date === '2026-12-15').label).toContain('left 15.30');
});

test('changing the week re-reads the log for that week', async () => {
  await page.fill('#pasteBox', logText().replace('For the week of December 14, 2026:\n', ''));
  await page.click('#extractBtn');
  await page.fill('#logWeek', '2026-12-21'); await page.press('#logWeek', 'Tab');
  await expect(page.locator('#logWeek')).toHaveValue('2026-12-21');
  await expect(page.locator('#extractResult')).toContainText('week set here');
});

test('the plain daily roster still works as before', async () => {
  await page.evaluate(() => { const d = document.querySelector('#sampleRoster').closest('details'); if (d) d.open = true; });   // the sample buttons sit in Format help
  await page.click('#sampleRoster');
  await page.click('#extractBtn');
  await expect(page.locator('.log-table')).toHaveCount(0);
  await expect(page.locator('.batch-item').first()).toBeVisible();
  expect(errors).toEqual([]);
});
