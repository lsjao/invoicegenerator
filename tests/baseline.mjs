// Records every invoice total from the setup file into data/baseline-totals.json (git-ignored).
import { writeFileSync } from 'node:fs';
import { decryptSetup, invoiceTotal } from './lib.mjs';

const db = await decryptSetup();
const rows = db.invoices.map(inv => ({
  id: inv.id, number: inv.number || null, legacy: !!inv.legacy, date: inv.date, paid: !!inv.paid,
  name: inv.from && inv.from.name, items: (inv.items || []).length, ...invoiceTotal(inv),
}));
writeFileSync('data/baseline-totals.json', JSON.stringify(rows, null, 1));
const num = rows.filter(r => !r.legacy), leg = rows.filter(r => r.legacy);
console.log(`subs ${db.subs.length}, sites ${db.sites.length}, invoices ${rows.length} (numbered ${num.length}, past records ${leg.length})`);
console.log(`nextNo ${db.settings && db.settings.nextNo}, grand total ${rows.reduce((s, r) => s + r.total, 0).toFixed(2)}`);
console.log('Saved data/baseline-totals.json');
