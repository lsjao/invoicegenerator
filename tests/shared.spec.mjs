// End to end: the admin connects and makes a link, Vadim sends a log from his phone, the admin loads it.
// People, rates and properties come from the imported setup file at run time (no real names in this file).
import { test, expect } from '@playwright/test';
import { SETUP_FILE, ADMIN_TOKEN } from './lib.mjs';

const PW = process.env.INVOICE_PW;
test.skip(!PW, 'INVOICE_PW is not set');
test.describe.configure({ mode: 'serial' });

let admin, vadim, link, A, B, C, S1, S2, monday; const errors = [];
const money = n => '£' + n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const mondayOfToday = () => { const d = new Date(); const dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test.beforeAll(async ({ browser }) => {
  monday = mondayOfToday();
  admin = await browser.newPage({ viewport: { width: 1366, height: 800 } });
  admin.on('pageerror', e => errors.push('admin pageerror: ' + e.message));
  await admin.goto('/index.html');
  await admin.fill('#lockPw', PW); await admin.fill('#lockPw2', PW); await admin.click('#lockGo');
  await expect(admin.locator('body.unlocked')).toBeVisible({ timeout: 30000 });
  await admin.evaluate(() => window.IM.openExport());
  await admin.setInputFiles('#xpImport', SETUP_FILE);
  await admin.fill('#pwInput', PW); await admin.click('#pwDialog button[value=ok]'); await admin.click('#askOk');
  await expect(admin.locator('#toast')).toContainText('Setup imported', { timeout: 60000 });
  const pick = await admin.evaluate(() => {
    const first = s => s.name.split(' ')[0].toLowerCase();
    const subs = window.IM.db.subs.filter(s => +s.rate && window.IM.db.subs.filter(o => first(o) === first(s)).length === 1).slice(0, 3);
    const sites = window.IM.db.sites.filter(s => /^\d{2,3}[A-Z]{2}$/.test(s.code)).slice(0, 2);
    return { subs: subs.map(s => ({ name: s.name, first: s.name.split(' ')[0], rate: +s.rate })), sites: sites.map(s => s.code) };
  });
  [A, B, C] = pick.subs; [S1, S2] = pick.sites;
});

test('the admin connects, publishes the directory and makes a link for Vadim', async () => {
  await admin.click('.rail [data-tab=settings]');
  await admin.click('#setTabs [data-set=shared]');
  await admin.fill('#shTok', 'not-a-real-token-xxxxxxxxxxxxxxxx');
  await admin.click('#shConnect');
  await expect(admin.locator('#shStatus')).toContainText('not accepted');
  await admin.fill('#shTok', ADMIN_TOKEN);
  await admin.click('#shConnect');
  await expect(admin.locator('#shStatus')).toContainText('Connected as Admin 1');
  await expect(admin.locator('#shAdmin')).toBeVisible();
  await admin.click('#shPublish');
  await expect(admin.locator('#shPubStatus')).toContainText(/Published \d+ people and \d+ properties/);
  await admin.fill('#shLabel', 'Vadim phone');
  await admin.click('#shMake');
  link = await admin.locator('#shLink').inputValue();
  expect(link).toMatch(/\/log#t=[A-Za-z0-9_-]{40,}$/);
  await expect(admin.locator('#shTokens')).toContainText('Vadim phone');
  await admin.screenshot({ path: 'test-results/screens/shared-settings.png' });
});

test('Vadim opens the link on his phone, pastes the log, sees what it adds up to and sends it', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  vadim = await ctx.newPage();
  vadim.on('pageerror', e => errors.push('vadim pageerror: ' + e.message));
  const requests = []; vadim.on('request', r => requests.push(r.url()));
  await vadim.goto(link);
  await expect(vadim.locator('#vWho')).toHaveText('Vadim phone');
  await expect(vadim.locator('#vEntry')).toBeVisible();
  expect(await vadim.evaluate(() => location.hash)).toBe('');                       // the secret is out of the address bar
  const log = `Monday:\n${S1.toLowerCase()}:\n- ${A.first}\n${S2.toLowerCase()}:\n- ${B.first} 4h\n- ${C.first}\nTuesday:\n${S1.toLowerCase()}:\n- ${A.first}\n- ${B.first} 4h\n- Dmitri`;
  await vadim.fill('#vText', log);
  await vadim.click('#vCheck');
  const rows = vadim.locator('#vResult .v-table tbody tr');
  await expect(rows).toHaveCount(4);
  await expect(vadim.locator('#vResult')).toContainText(money(2 * A.rate));            // two full days
  await expect(vadim.locator('#vResult')).toContainText(money(B.rate));                // 4h + 4h is one day
  await expect(vadim.locator('#vResult')).toContainText(money(C.rate));
  await expect(vadim.locator('#vResult')).toContainText('not on the list');            // Dmitri
  await vadim.screenshot({ path: 'test-results/screens/vadim-check.png', fullPage: true });
  await vadim.click('#vSend');
  await expect(vadim.locator('#vMsg')).toContainText('Sent. Thank you');
  const card = vadim.locator('.v-week-card', { hasText: 'Week starting' }).first();
  await expect(card).toContainText(money(2 * A.rate));
  await expect(vadim.locator('#vWeeks')).toContainText('This week and the last two');
  await vadim.screenshot({ path: 'test-results/screens/vadim-sent.png', fullPage: true });
  expect(await vadim.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  // nothing but this site's own files and /api was requested
  const origin = new URL(link).origin;
  expect(requests.filter(u => !u.startsWith(origin))).toEqual([]);
});

test('Vadim stays signed in after a reload and can change what he sent', async () => {
  await vadim.reload();
  await expect(vadim.locator('#vWho')).toHaveText('Vadim phone');
  await expect(vadim.locator('.v-week-card').first()).toContainText(money(2 * A.rate));
  await vadim.locator('[data-edit]').first().click();
  expect(await vadim.inputValue('#vText')).toContain(`- ${A.first}`);
});

test('Vadim cannot reach anything private', async () => {
  const stored = await vadim.evaluate(() => Object.keys(localStorage));
  expect(stored).toEqual(['imlog.token']);                                          // no invoice data in his browser
  const r = await vadim.evaluate(async () => {
    const t = localStorage.getItem('imlog.token'), h = { authorization: 'Bearer ' + t };
    const dir = await (await fetch('/api/directory', { headers: h })).json();
    return { tokens: (await fetch('/api/tokens', { headers: h })).status, put: (await fetch('/api/directory', { method: 'PUT', headers: h, body: '{}' })).status, dirKeys: [...new Set(dir.directory.people.flatMap(Object.keys))], siteKeys: [...new Set(dir.directory.sites.flatMap(Object.keys))] };
  });
  expect(r.tokens).toBe(403); expect(r.put).toBe(403);
  expect(r.dirKeys.sort()).toEqual(['aliases', 'name', 'rate']);                    // no bank details, nothing else
  expect(r.siteKeys.sort()).toEqual(['aliases', 'code', 'name']);
});

test('the admin loads what Vadim sent into the Week page and the comparison opens', async () => {
  await admin.click('.rail [data-tab=create]');
  const bar = admin.locator('#sharedBar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('Vadim');
  await admin.click('#shbLoad');
  await expect(admin.locator('.log-table')).toBeVisible();
  await expect(admin.locator('#logWeek')).toHaveValue(monday);
  await expect(admin.locator('.log-table tbody tr')).toHaveCount(4);
  await expect(admin.locator('.log-table')).toContainText(A.name);
  await admin.screenshot({ path: 'test-results/screens/shared-week.png', fullPage: true });
});

test('revoking the link signs Vadim out at once', async () => {
  await admin.click('.rail [data-tab=settings]');
  await admin.click('#setTabs [data-set=shared]');
  await admin.locator('[data-revoke]').first().click();
  await admin.click('#askOk');
  await expect(admin.locator('#shTokens')).toContainText('Revoked');
  await vadim.reload();
  await expect(vadim.locator('#vMsg')).toContainText('not valid any more');
  await expect(vadim.locator('#vEntry')).toBeHidden();
  expect(errors).toEqual([]);
});
