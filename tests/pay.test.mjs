// The weekly payment summary calculations, with made-up people.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBrowserScripts, invoiceTotal } from './lib.mjs';

const win = loadBrowserScripts('js/hours.js', 'js/parser.js', 'js/logparser.js', 'js/pay.js');
const { PayCalc: C, LogParser } = win;
const plain = o => JSON.parse(JSON.stringify(o));
const lab = (date, site, qty = 8, price = 20) => ({ date, site, label: 'Labour', qty, price, vat: 'none' });
const mk = (id, number, name, date, items, extra = {}) => ({ id, number, date, paid: false, paidDate: '', legacy: false, from: { name }, items, ...extra });
const invoices = [
  mk('a', 'INV-0001', 'Anna Kowal', '2026-12-04', [
    lab('2026-11-30', '19MR'), lab('2026-12-01', '19MR'), lab('2026-12-02', '19MR'), lab('2026-12-03', '19MR'), lab('2026-12-04', '19MR'),
    lab('2026-12-05', '19MR'),                                                                    // a Saturday: paid the next Friday
    { date: '2026-12-04', site: '', label: 'Missing hours', qty: 1, price: -20, vat: 'none', missing: true }]),
  mk('b', 'INV-0002', 'John Smith', '2026-12-04', [
    { date: '', week: '2026-11-30', site: '38WS', label: 'Labour', qty: 32, price: 16.25, vat: 'none' },
    { date: '', site: '64RW', label: 'Fixed amount', qty: 1, price: 550, vat: 'none', lump: true }]),
  mk('c', 'INV-0003', 'Peter Novak', '2026-12-04', [lab('2026-12-03', '122GR', 8, 25)], { paid: true, paidDate: '2026-12-05' }),
  mk('d', '', 'Peter Novak', '2026-03-02', [{ date: '', site: '7ED', label: 'Labour', qty: 1, price: 480, vat: 'none', lump: true }], { legacy: true }),
];
const db = { invoices };
const rows = plain(C.build(db));

test('Monday to Friday pay that Friday, Saturday and Sunday pay the next Friday', () => {
  assert.equal(C.payFriday('2026-12-07'), '2026-12-11');
  assert.equal(C.payFriday('2026-12-11'), '2026-12-11');
  assert.equal(C.payFriday('2026-12-12'), '2026-12-18');
  assert.equal(C.payFriday('2026-12-13'), '2026-12-18');
});

test('one row per invoice per pay week and property; weekend work moves to the next Friday', () => {
  const a = rows.filter(r => r.number === 'INV-0001');
  assert.equal(a.length, 2);
  const w1 = a.find(r => r.payWeek === '2026-12-04'), w2 = a.find(r => r.payWeek === '2026-12-11');
  assert.equal(w1.days, 5); assert.equal(w1.hours, 40);
  assert.equal(w1.total, 780);            // 5 days x £160, less the missing hour (£20) that sits on the same day
  assert.equal(w1.property, '19MR');
  assert.equal(w2.days, 1); assert.equal(w2.total, 160);
  assert.equal(w1.rate, 160);
});

test('whole-week lines and fixed amounts follow the invoice; days are decimals', () => {
  const b = rows.filter(r => r.number === 'INV-0002');
  assert.deepEqual(b.map(r => [r.payWeek, r.property, r.days, r.total]).sort(), [['2026-12-04', '38WS', 4, 520], ['2026-12-04', '64RW', 0, 550]].sort());
  assert.equal(b.find(r => r.property === '38WS').rate, 130);
  assert.equal(b.find(r => r.property === '64RW').rate, null);
});

test('rows add up to each invoice total, nothing lost or counted twice', () => {
  for (const inv of invoices.filter(i => !i.legacy)) {
    const sum = rows.filter(r => r.invId === inv.id).reduce((s, r) => s + r.total, 0);
    assert.equal(sum, invoiceTotal(inv).total, inv.number);
  }
});

test('past records are left out unless asked for', () => {
  assert.equal(rows.some(r => r.legacy), false);
  const all = plain(C.build(db, { includePast: true }));
  assert.equal(all.filter(r => r.legacy).length, 1);
});

test('To pay: grouped by contact with contact totals and a grand total; unpaid filter', () => {
  const tp = plain(C.toPay(rows, '2026-12-04'));
  assert.deepEqual(tp.groups.map(g => [g.contact, g.total]), [['Anna Kowal', 780], ['John Smith', 1070], ['Peter Novak', 200]]);
  assert.equal(tp.grand, 2050);
  const unpaid = plain(C.toPay(rows, '2026-12-04', { unpaidOnly: true }));
  assert.deepEqual(unpaid.groups.map(g => g.contact), ['Anna Kowal', 'John Smith']);
  assert.equal(unpaid.grand, 1850);
});

test('tab text: with and without the pound sign, negatives in brackets', () => {
  const tp = C.toPay(rows, '2026-12-04', { unpaidOnly: true });
  const t = C.tsvToPay(tp, true).split('\n');
  assert.equal(t[0], 'Date Issued\tContact\tProperty\tTo Pay this Week');
  assert.equal(t[1], '04/12/2026\tAnna Kowal\t19MR\t£780.00');
  assert.equal(t[2], '\tAnna Kowal total\t\t£780.00');
  assert.equal(t[t.length - 1], '\tGrand total\t\t£1,850.00');
  assert.equal(C.tsvToPay(tp, false).split('\n').pop(), '\tGrand total\t\t1,850.00');
  assert.equal(C.money(-160), '(£160.00)');
  assert.equal(C.money(-160, false), '(160.00)');
  const r = C.tsvRows(plain(C.toPay(rows, '2026-12-04')).groups.flatMap(g => g.rows)).split('\n');
  assert.equal(r[0], 'Date Issued\tDate Paid\tContact\tProperty\tRate\tNo. of Days\tTotal\tInvoice Link');
  assert.equal(r[1], '04/12/2026\t\tAnna Kowal\t19MR\t£160.00\t5\t£780.00\tINV-0001');
});

test('Reconcile: summary, log, difference, separate amount and notes per person', () => {
  const ldb = { subs: [{ name: 'Anna Kowal', rate: 160 }, { name: 'Ivan Petrov', rate: 160 }], sites: [{ code: '19MR' }, { code: '122GR' }], clients: [] };
  const log = LogParser.parse(readFileSync('tests/fixtures/log-sample.txt', 'utf8'), ldb, { week: '2026-11-30' });
  const rec = plain(C.reconcile(plain(log)));
  const ivan = rec.find(r => r.person === 'Ivan Petrov');
  assert.equal(ivan.mismatch, true);
  assert.equal(ivan.summary, '1 day');
  assert.equal(ivan.summaryPay, 160);
  assert.equal(ivan.logged, 40);
  assert.equal(ivan.diff, -120);
  assert.equal(ivan.separate, 550);
  assert.equal(ivan.total, 590);
  assert.equal(ivan.perDay, 'Mon 0.25');
  const anna = rec.find(r => r.person === 'Anna Kowal');
  assert.equal(anna.mismatch, false);
  assert.equal(anna.summary, '2 days');
  assert.equal(anna.perDay, 'Mon 1, Tue 1');
  const t = C.tsvReconcile(rec, false).split('\n');
  assert.equal(t[0], 'Subcontractor\tSummary\tTotal\tLog per day\tLogged £\tDifference\tSeparate\tTotal\tInvoiced\tInvoice total\tInvoices\tCheck\tNotes');
});

/* ---------- Reconcile against the invoices already made ---------- */
const rdb = { subs: [{ name: 'Anna Kowal', rate: 160 }, { name: 'John Smith', rate: 130 }, { name: 'Peter Novak', rate: 200 }], sites: [{ code: '19MR' }], clients: [] };
const rlog = plain(LogParser.parse('Monday:\n19mr:\n- Anna\n- John\n- Peter\nTuesday:\n19mr:\n- Anna\n- John\n\nAnna - 2 days\nJohn - 2 days\nPeter - 1 day', rdb, { week: '2026-11-30' }));
const inv2 = [
  mk('r1', 'INV-0201', 'Anna Kowal', '2026-12-04', [lab('2026-11-30', '19MR'), lab('2026-12-01', '19MR')]),                                   // agrees
  mk('r2', 'INV-0202', 'Anna Kowal', '2026-12-11', [lab('2026-12-07', '19MR')]),                                                              // another week: left out
  mk('r3', 'INV-0203', 'John Smith', '2026-12-04', [lab('2026-11-30', '19MR', 8, 16.25), { date: '', site: '64RW', label: 'Fixed amount', qty: 1, price: 50, vat: 'none', lump: true }]),   // a day short, plus a fixed amount
  mk('r4', 'INV-0204', 'Kate Green', '2026-12-04', [lab('2026-12-02', '19MR')]),                                                              // not in the log
  mk('r5', '', 'Peter Novak', '2026-03-02', [{ date: '', site: '7ED', label: 'Labour', qty: 1, price: 480, vat: 'none', lump: true }], { legacy: true }),   // past record: ignored
];
const rec2 = plain(C.reconcile(rlog, { invoices: inv2, canonSub: x => x }));
const rrow = n => rec2.find(r => r.person === n);

test('Reconcile: an invoice that agrees with the log is marked, other weeks and past records are left out', () => {
  const a = rrow('Anna Kowal');
  assert.equal(a.invoice.status, 'match');
  assert.deepEqual(a.invoice.numbers, ['INV-0201']);
  assert.equal(a.invoice.hours, 16); assert.equal(a.invoice.pay, 320);
  assert.equal(a.mismatch, false);
});

test('Reconcile: an invoice a day short shows the difference in days and money, and counts the fixed amount', () => {
  const j = rrow('John Smith');
  assert.equal(j.invoice.status, 'differs');
  assert.equal(j.invoice.hours, 8);
  assert.equal(j.invoice.diffHours, -8);
  assert.equal(j.invoice.pay, 130 + 50);               // a day at £130 plus the fixed £50 that follows the invoice
  assert.equal(j.invoice.diffPay, 180 - 260);          // against what the log is worth (2 days at £130)
  assert.equal(j.mismatch, true);
  assert.equal(C.checkText(j), 'Invoice differs: −1 day');
});

test('Reconcile: someone in the log with no invoice, and an invoice for someone not in the log', () => {
  const p = rrow('Peter Novak');
  assert.equal(p.invoice.status, 'none'); assert.equal(C.checkText(p), 'Not invoiced yet'); assert.equal(p.mismatch, true);
  const k = rrow('Kate Green');
  assert.equal(k.invoice.status, 'only'); assert.equal(k.status, 'invonly'); assert.equal(k.mismatch, true);
  assert.equal(rec2.length, 4);
});

test('Reconcile: without invoices it behaves as before, and the text export carries the invoice columns', () => {
  const plainRec = plain(C.reconcile(rlog));
  assert.equal(plainRec.every(r => r.invoice === null), true);
  const t = C.tsvReconcile(rec2, true).split('\n');
  const jl = t.find(l => l.startsWith('John Smith')).split('\t');
  assert.equal(jl[8], '1 day'); assert.equal(jl[9], '£180.00'); assert.equal(jl[10], 'INV-0203'); assert.equal(jl[11], 'Invoice differs: −1 day');
  assert.equal(t.find(l => l.startsWith('Anna Kowal')).split('\t')[11], 'Agrees');
});

/* ---------- Adjustments belong to the Friday of the work they adjust ---------- */
const adjInv = [
  mk('j1', 'INV-0301', 'Anna Kowal', '2026-12-11', [
    lab('2026-11-30', '19MR'), lab('2026-12-01', '19MR'), lab('2026-12-04', '19MR'),
    { date: '2026-12-09', site: '', label: 'Hour Deductions', qty: 4, price: -20, vat: 'none', missing: true },      // typed the week after the work
    { date: '2026-12-11', site: '19MR', label: 'Additional Hours', qty: 2, price: 20, vat: 'none' },                // an extra hour line, also dated later
  ]),
];
test('Pay: an adjustment dated later is paid with the week it adjusts', () => {
  const r = plain(C.build({ invoices: adjInv }));
  assert.deepEqual([...new Set(r.map(x => x.payWeek))], ['2026-12-04']);
  assert.equal(r.reduce((s, x) => s + x.total, 0), invoiceTotal(adjInv[0]).total);            // nothing lost
  assert.equal(C.workFriday(adjInv[0]), '2026-12-04');
  assert.equal(C.workMonday(adjInv[0]), '2026-11-30');
});

test('Reconcile: the adjustment counts in its own work week and not in the week it was typed', () => {
  const w1 = C.weekInvoices(adjInv, '2026-11-30').get('anna kowal');
  assert.equal(w1.pay, 3 * 160 - 80 + 2 * 20);                                                 // three days, 4h deducted, 2h added
  assert.equal(w1.hours, 3 * 8 + 2);                                                            // the extra hours count as hours worked
  assert.equal(C.weekInvoices(adjInv, '2026-12-07').size, 0);                                   // the week it was typed in: nothing
});
