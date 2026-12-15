import { decryptSetup, invoiceTotal } from './lib.mjs';
const db = await decryptSetup();
for (const inv of db.invoices) {
  if (inv.legacy) continue;
  for (const it of inv.items) {
    if (it.lump) continue;
    if (+it.qty === 1 && +it.price > 0 && !it.week) continue;
    console.log(inv.number, inv.from.name.padEnd(18), (it.date || 'wk ' + it.week), (it.site || '').padEnd(6), JSON.stringify(it.label).padEnd(30), 'qty', it.qty, 'price', it.price, 'vat', it.vat, 'amt', (it.qty * it.price).toFixed(2));
  }
}
