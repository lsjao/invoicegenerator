// Hours migration must leave every invoice, total, date, number and status exactly as it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decryptSetup, invoiceTotal, loadBrowserScript } from './lib.mjs';

const { Hours } = loadBrowserScript('js/hours.js');
const before = await decryptSetup();
const plain = o => JSON.parse(JSON.stringify(o));   // the script runs in its own realm; compare plain objects
const after = plain(Hours.migrateDb(structuredClone(before)));

test('schema is marked 2 and nothing is added or dropped', () => {
  assert.equal(after.schema, 2);
  assert.equal(after.invoices.length, before.invoices.length);
  assert.deepEqual(after.invoices.map(i => i.id), before.invoices.map(i => i.id));
  assert.deepEqual(after.subs, before.subs);
  assert.deepEqual(after.sites, before.sites);
  assert.deepEqual(after.rates, before.rates);
  assert.deepEqual(after.clients, before.clients);
  assert.deepEqual(after.settings, before.settings);
});

test('every invoice total is identical to the penny and to the last bit', () => {
  before.invoices.forEach((inv, i) => {
    const a = invoiceTotal(inv), b = invoiceTotal(after.invoices[i]);
    assert.equal(b.total, a.total, `${inv.number || inv.id} total`);
    assert.equal(b.sub, a.sub, `${inv.number || inv.id} subtotal`);
    assert.equal(b.vat, a.vat, `${inv.number || inv.id} vat`);
  });
});

test('every line amount is unchanged', () => {
  before.invoices.forEach((inv, i) => inv.items.forEach((it, j) => {
    const n = after.invoices[i].items[j];
    assert.equal(n.qty * n.price, it.qty * it.price, `${inv.number || inv.id} line ${j}`);
  }));
});

test('invoice fields other than items are untouched', () => {
  before.invoices.forEach((inv, i) => {
    const { items: _a, ...rest } = inv, { items: _b, ...restAfter } = after.invoices[i];
    assert.deepEqual(restAfter, rest, inv.number || inv.id);
  });
});

test('line shapes: labour in hours, hourly lines kept, credits and lumps kept', () => {
  const lines = after.invoices.flatMap(i => i.items.map((it, j) => ({ i, it, old: before.invoices[after.invoices.indexOf(i)].items[j] })));
  for (const { it, old } of lines) {
    if (old.lump) assert.deepEqual(it, old);
    else if (+old.price < 0 && -old.price < 50) { assert.equal(it.missing, true); assert.equal(it.qty, old.qty); assert.equal(it.price, old.price); }
    else if (+old.price < 0) { assert.equal(it.missing, undefined); assert.equal(it.qty, old.qty); }
    else if (+old.price > 0 && +old.price < 50) { assert.equal(it.qty, old.qty); assert.equal(it.price, old.price); }
    else { assert.equal(it.qty, old.qty * 8); assert.equal(it.price, old.price / 8); }
  }
  // A day at £160 is 8 hours at £20; a whole week of 4 days at £130 is 32 hours at £16.25
  const d = after.invoices.flatMap(i => i.items).find(x => x.price === 20 && x.qty === 8);
  assert.ok(d);
  const w = after.invoices.flatMap(i => i.items).find(x => x.week && x.price === 16.25 && x.qty === 32);
  assert.ok(w, 'whole-week £130 x 4 days line');
});

test('running the migration twice changes nothing', () => {
  assert.deepEqual(plain(Hours.migrateDb(structuredClone(after))), after);
});

test('numbering and counters are untouched', () => {
  assert.equal(after.settings.nextNo, before.settings.nextNo);
  const nums = (d) => d.invoices.map(i => i.number);
  assert.deepEqual(nums(after), nums(before));
  assert.deepEqual(after.invoices.map(i => [i.date, i.paid, i.paidDate, i.legacy]), before.invoices.map(i => [i.date, i.paid, i.paidDate, i.legacy]));
});
