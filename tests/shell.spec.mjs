// The new shell: sidebar navigation, page titles, summary bands, and the phone layout.
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { SETUP_FILE } from './lib.mjs';

const PW = process.env.INVOICE_PW;
test.skip(!PW, 'INVOICE_PW is not set');
test.describe.configure({ mode: 'serial' });
let page; const errors = [];
const TABS = [['home', 'Friday'], ['create', 'Week'], ['queue', 'Invoices'], ['pay', 'Pay'], ['subs', 'People'], ['props', 'Properties'], ['timesheet', 'Timesheet'], ['sheet', 'Weekly sheet'], ['dash', 'Dashboard'], ['settings', 'Settings']];
const go = async tab => {
  if (tab === 'sheet') await page.click('.tab-link[data-tab=sheet]:visible'); else await page.click(`.rail [data-tab=${tab}]`);
};

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1366, height: 800 } });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('/index.html');
  await page.fill('#lockPw', PW); await page.fill('#lockPw2', PW); await page.click('#lockGo');
  await expect(page.locator('body.unlocked')).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => window.IM.openExport());
  await page.setInputFiles('#xpImport', SETUP_FILE);
  await page.fill('#pwInput', PW); await page.click('#pwDialog button[value=ok]'); await page.click('#askOk');
  await expect(page.locator('#toast')).toContainText('Setup imported', { timeout: 60000 });
  mkdirSync('test-results/screens', { recursive: true });
});

test('laptop: every page has its title, the rail marks where you are, and nothing overflows sideways', async () => {
  await page.setViewportSize({ width: 1366, height: 800 });
  for (const [tab, title] of TABS) {
    await go(tab);
    if (tab === 'home') await expect(page.locator('#pageTitle')).toHaveText(/^Friday [0-9]{1,2} [A-Z][a-z]+$/); else await expect(page.locator('#pageTitle')).toHaveText(title);   // Home is named for its Friday
    const active = await page.locator('.rail .tab.active').getAttribute('data-tab');
    expect(active).toBe(tab === 'sheet' ? 'timesheet' : tab);        // Sheets covers both sheet views
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), tab).toBe(true);
    await page.waitForTimeout(150);
    await page.screenshot({ path: `test-results/screens/laptop-${tab}.png` });
  }
});

test('summary bands show real totals on Invoices and Pay', async () => {
  await go('queue');
  const band = await page.locator('#queueBand').innerText();
  const unpaid = await page.evaluate(() => { const { db, H } = window.IM; return db.invoices.filter(i => !i.legacy && !i.paid).reduce((s, i) => s + H.totals(i).total, 0); });
  expect(band).toContain('£' + unpaid.toLocaleString('en-GB', { minimumFractionDigits: 2 }));
  await go('pay');
  await expect(page.locator('#payBand .band-item.lead')).toBeVisible();
});

test('phone: the menu opens and closes, pages switch, and nothing overflows sideways', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#menuBtn');
  await expect(page.locator('#rail')).toHaveClass(/open/);
  await page.click('.rail [data-tab=pay]');
  await expect(page.locator('#rail')).not.toHaveClass(/open/);
  await expect(page.locator('#mbarTitle')).toHaveText('Pay');
  for (const [tab] of TABS) {
    if (tab === 'sheet') { await page.click('.tab-link[data-tab=sheet]:visible'); }
    else { await page.click('#menuBtn'); await page.click(`.rail [data-tab=${tab}]`); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), tab).toBe(true);
    await page.waitForTimeout(150);
    await page.screenshot({ path: `test-results/screens/phone-${tab}.png` });
  }
  await page.click('#menuBtn'); await page.keyboard.press('Escape');
  await expect(page.locator('#rail')).not.toHaveClass(/open/);
  expect(errors).toEqual([]);
});
