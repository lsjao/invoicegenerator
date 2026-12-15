import { decryptSetup } from './lib.mjs';
const db = await decryptSetup();
const by = {};
let n = 0;
for (const inv of db.invoices) for (const it of inv.items) {
  n++;
  const k = [it.lump ? 'lump' : '', it.advance ? 'adv' : '', it.week ? 'week' : '', it.date ? 'date' : 'nodate', +it.price < 0 ? 'neg' : +it.price === 0 ? 'zero' : 'pos', 'qty=' + (it.qty), inv.legacy ? 'legacy' : 'num'].filter(Boolean).join(' ');
  by[k] = (by[k] || 0) + 1;
}
console.log('items', n);
const rows = Object.entries(by).sort((a, b) => b[1] - a[1]);
rows.forEach(([k, c]) => console.log(String(c).padStart(5), k));
const prices = {}; for (const inv of db.invoices) for (const it of inv.items) if (!it.lump && +it.price > 0) prices[it.price] = (prices[it.price] || 0) + 1;
console.log('day prices', prices);
console.log('item keys', [...new Set(db.invoices.flatMap(i => i.items.flatMap(Object.keys)))]);
console.log('inv keys', [...new Set(db.invoices.flatMap(Object.keys))]);
console.log('settings', Object.keys(db.settings), 'schema', db.schema, 'top', Object.keys(db));
console.log('rates', db.rates, 'sub rates', db.subs.map(s => s.name + ':' + s.rate));
