// The daily-log reader, with made-up names. Real data is only ever used by the browser test against your own file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBrowserScripts, invoiceTotal } from './lib.mjs';

const win = loadBrowserScripts('js/hours.js', 'js/parser.js', 'js/logparser.js');
const { LogParser, InvoiceParser: P } = win;
const plain = o => JSON.parse(JSON.stringify(o));
const db = {
  subs: [{ name: 'Anna Kowal', rate: 160 }, { name: 'John Smith', rate: 130 }, { name: 'Peter Novak', rate: 200 }, { name: 'Mark Fisher', rate: 160 }, { name: 'Ivan Petrov', rate: 160 }, { name: 'Zoe Hart', rate: 160 }],
  sites: [{ code: '19MR' }, { code: '122GR' }, { code: '38WS' }, { code: 'Maintenance' }],
  clients: [],
};
const log = readFileSync('tests/fixtures/log-sample.txt', 'utf8');
const res = plain(LogParser.parse(log, db, { week: '2026-11-30' }));
const row = n => res.compare.find(r => r.person === n);

test('recognises the log format and not the plain roster', () => {
  assert.equal(LogParser.looksLikeLog(log), true);
  assert.equal(LogParser.looksLikeLog('for the week of october 19\nMonday:\n19mr\nAndrej\n\nTuesday:\n19mr\nAndrej'), false);
});

test('reads days, properties and hours through emoji and bullets', () => {
  assert.equal(res.week, '2026-11-30');
  const e = (p, d, s) => res.entries.find(x => x.person === p && x.date === d && x.site === s);
  assert.equal(e('Anna Kowal', '2026-11-30', '19MR').hours, 8);            // a name alone is a full day
  assert.equal(e('Ivan Petrov', '2026-11-30', '122GR').hours, 2);          // "Ivan 2h"
  assert.equal(e('Anna Kowal', '2026-12-01', '38WS').hours, 5);
  assert.equal(e('Anna Kowal', '2026-12-01', '122GR').hours, 3);           // 5h + 3h on one day is a full day
  assert.deepEqual(e('Peter Novak', '2026-11-30', '122GR').notes, ['window']);
  assert.deepEqual(e('John Smith', '2026-12-02', '38GR').notes, ['left 15.30']);
  assert.equal(e('Peter Novak', '2026-12-02', '38GR').hours, 8);           // "Peter -1h": a full day ...
  assert.equal(e('Peter Novak', '2026-12-02', '38GR').missing, 1);         // ... with 1 hour missing
});

test('first names resolve to saved people', () => {
  assert.deepEqual(res.matches.filter(m => m.how === 'short').map(m => [m.written, m.name]).sort(), [['Anna', 'Anna Kowal'], ['Ivan', 'Ivan Petrov'], ['John', 'John Smith'], ['Mark', 'Mark Fisher'], ['Peter', 'Peter Novak'], ['Zoe', 'Zoe Hart']].sort());
  assert.equal(res.matches.find(m => m.written === 'Dmitri').how, 'new');
});

test('summary lines and a fixed amount are read', () => {
  assert.equal(res.summary.length, 6);
  assert.equal(row('Anna Kowal').summaryHours, 16);
  assert.equal(res.amounts.length, 1);
  assert.equal(res.amounts[0].amount, 550);
  assert.equal(res.amounts[0].person, 'Ivan Petrov');
});

test('comparison flags every mismatch kind and passes the matches', () => {
  assert.equal(row('Anna Kowal').status, 'match');     // 8 + 5 + 3 = 16h = 2 days
  assert.equal(row('John Smith').status, 'match');
  assert.equal(row('Peter Novak').status, 'match');    // hours match; the missing hour is shown in the notes
  assert.equal(row('Ivan Petrov').status, 'differs');  // log 2h, summary 1 day
  assert.equal(row('Ivan Petrov').diffHours, -6);
  assert.equal(row('Mark Fisher').status, 'differs');
  assert.equal(row('Dmitri').status, 'logonly');
  assert.equal(row('Zoe Hart').status, 'summaryonly');
  assert.equal(res.mismatches, 4);
  assert.ok(row('Peter Novak').notes.some(n => n.includes('1h missing')));
  assert.ok(row('Ivan Petrov').notes.some(n => n.includes('Fixed amount £550')));
});

test('money: logged pay uses the saved day rate per hour, minus missing hours, plus fixed amounts', () => {
  assert.equal(row('Anna Kowal').logPay, 320);          // 16h x £20
  assert.equal(row('John Smith').logPay, 260);          // 16h x £16.25
  assert.equal(row('Peter Novak').logPay, 16 * 25 - 20);
  assert.equal(row('Ivan Petrov').logPay, 2 * 20 + 550);
  assert.equal(row('Ivan Petrov').summaryPay, 8 * 20 + 550);
  assert.equal(row('Dmitri').logPay, null);             // not a saved person, no rate
});

test('warnings: likely typo, unsaved property, extra work without hours', () => {
  assert.ok(res.warnings.some(w => w.includes('38gr') && w.includes('38WS')));
  assert.ok(res.warnings.some(w => w.includes('Mark Fisher') && w.includes('+sink 64railway')));
});

test('the by-person text feeds the normal paste and gives the same totals', () => {
  const { segments } = P.splitBatch(res.text, db);
  const totals = {};
  for (const seg of segments) {
    const r = plain(P.parse(res.text.split('\n')[0] + '\n' + seg, db));
    totals[r.from.name] = r;
  }
  const t = n => invoiceTotal({ items: totals[n].items }).total;
  const rated = (n, rate) => { totals[n].items.forEach(it => { if (!it.price && !it.lump && !it.missing) it.price = rate / 8; }); return t(n); };
  assert.equal(rated('Anna Kowal', 160), 320);
  assert.equal(rated('John Smith', 130), 260);
  assert.equal(rated('Peter Novak', 200), 380);
  assert.equal(rated('Ivan Petrov', 160), 590);
  const peter = totals['Peter Novak'].items;
  assert.ok(peter.some(it => it.missing && it.qty === 1 && it.price === -20 && it.date === '2026-12-02'));
  const ivan = totals['Ivan Petrov'].items;
  assert.ok(ivan.some(it => it.lump && it.price === 550 && it.qty === 1 && it.date === ''));
  assert.ok(ivan.some(it => it.qty === 2 && it.date === '2026-11-30'));
});

test('week comes from the text when it says so, otherwise from the week given', () => {
  assert.equal(LogParser.parse('for the week of Dec 7 2026\n' + log, db, { week: '2026-11-30' }).week, '2026-12-07');
  assert.equal(LogParser.parse(log, db, { week: '2026-12-09' }).week, '2026-12-07');   // any day in the week gives its Monday
  assert.equal(LogParser.parse(log, db, { week: '2026-12-09', force: true }).week, '2026-12-07');
  assert.equal(LogParser.parse('for the week of Dec 7 2026\n' + log, db, { week: '2026-11-30', force: true }).week, '2026-11-30');
});

test('WhatsApp export prefixes, bold marks and blank noise are ignored', () => {
  const wa = '[16/12/2026, 09:14] Vadim: *Monday:*\n[16/12/2026, 09:14] Vadim: ✅19mr:\n[16/12/2026, 09:14] Vadim: - Anna\n[16/12/2026, 09:15] Vadim: Tuesday:\n[16/12/2026, 09:15] Vadim: 19mr:\n[16/12/2026, 09:15] Vadim: - Anna 4h';
  const r = plain(LogParser.parse(wa, db, { week: '2026-11-30' }));
  assert.deepEqual(r.entries.map(e => [e.person, e.date, e.site, e.hours]), [['Anna Kowal', '2026-11-30', '19MR', 8], ['Anna Kowal', '2026-12-01', '19MR', 4]]);
});
