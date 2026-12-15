// Home: the week in three steps, the week's people with day cells, and Friday's slip.
import { test, expect } from '@playwright/test';
import { SETUP_FILE } from './lib.mjs';

const PW = process.env.INVOICE_PW;
test.skip(!PW, 'INVOICE_PW is not set');
test.describe.configure({ mode: 'serial' });
let page, exp; const errors = [];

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
  // what Home should show: the latest pay Friday that has work in it, and what is unpaid for it
  exp = await page.evaluate(() => {
    const { db, canonSub, canonSite, fileName } = window.IM, C = window.PayCalc;
    const rows = C.build(db, { canonSub, canonSite, fileName });
    const friday = C.latestWeek(rows), week = C.addDays(friday, -4);
    const tp = C.toPay(rows, friday, { unpaidOnly: true });
    const people = [...C.weekInvoices(db.invoices, week, canonSub).values()].map(w => ({ name: w.name, hours: w.hours }));
    return { friday, week, grand: C.money(tp.grand), payers: tp.groups.length, people };
  });
  await page.click('.rail [data-tab=home]');
});

test('Home opens on the latest Friday, with three steps and a payment slip that match the Pay table', async () => {
  const d = new Date(exp.friday + 'T00:00:00Z');
  await expect(page.locator('#pageTitle')).toContainText(String(d.getUTCDate()));
  await expect(page.locator('.home-step')).toHaveCount(3);
  await expect(page.locator('.home-step').nth(0)).toContainText('No log for this week yet');
  await expect(page.locator('.home-step').nth(2)).toContainText(exp.grand);
  await expect(page.locator('.slip-total')).toContainText(exp.grand);
  await expect(page.locator('.slip-list li')).toHaveCount(exp.payers);
  await page.screenshot({ path: 'test-results/screens/home.png', fullPage: true });
  await page.click('#slipPay');
  await expect(page.locator('#pageTitle')).toHaveText('Pay');
  await expect(page.locator('.pay-grand td.r')).toHaveText(exp.grand);
});

test('the week ledger shows each person with seven day cells, part days marked', async () => {
  await page.click('.rail [data-tab=home]');
  const rows = page.locator('.home-table tbody tr');
  expect(await rows.count()).toBe(exp.people.length);
  await expect(rows.first().locator('.dc')).toHaveCount(7);
  expect(await page.locator('.home-table .dc.part').count()).toBeGreaterThan(0);        // the 30 Nov week has part days
  await expect(page.locator('.home-table thead .dch')).toContainText('M');
});

test('a log checked on the Week page lights up step 1 and compares with the invoices in step 2', async () => {
  const two = exp.people.slice(0, 2).map(p => p.name);
  const d = new Date(exp.week + 'T00:00:00Z');
  const monthName = d.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' });
  const site = await page.evaluate(() => window.IM.db.sites.find(s => /^\d{2,3}[A-Z]{2}$/.test(s.code)).code);
  await page.click('.rail [data-tab=create]'); await page.click('[data-mode=paste]');
  await page.fill('#pasteBox', `For the week of ${monthName} ${d.getUTCDate()}, ${d.getUTCFullYear()}:\nMonday:\n${site}:\n- ${two[0]}\n- ${two[1]}\nTuesday:\n${site}:\n- ${two[0]}\n`);
  await page.click('#extractBtn');
  await expect(page.locator('.log-table')).toBeVisible();
  await page.click('.rail [data-tab=home]');
  await expect(page.locator('.home-step').nth(0)).toContainText('2 people');
  await expect(page.locator('.home-step').nth(1)).toContainText('differ');
  await expect(page.locator('.home-table tbody tr.log-diff').first()).toContainText('Invoice has');
  // the step's button takes you to the right place
  await page.locator('.home-step').nth(1).getByRole('button').click();
  await expect(page.locator('#pageTitle')).toHaveText('Pay');
  await expect(page.locator('[data-payview=reconcile]')).toHaveClass(/active/);
  expect(errors).toEqual([]);
});
