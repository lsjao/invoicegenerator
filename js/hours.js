/*
 * Hours model. Invoice lines are recorded in hours: 8 hours = 1 day (1 hour = 0.125 day).
 * A line's price is per hour (day rate / 8). Saved day rates (subcontractor rate, invoice rate,
 * quick-pick rates) stay per day; use hourly() to turn a day rate into a line price.
 *
 * Line kinds:
 *   labour   qty = hours, price = per hour        (counts as days worked)
 *   lump     qty 1, price = the amount, lump:true  (money only)
 *   credit   qty 1, negative price, large         (money only, e.g. an advance payment taken off)
 *   missing  qty = hours, negative hourly price, missing:true (deducted hours, money only)
 *   advance  qty = hours, price 0, advance:true   (paid in advance, still counts as worked)
 */
window.Hours = (function () {
  const PER_DAY = 8;
  const SCHEMA = 2;               // db.schema: 1 or missing = days, 2 = hours
  const HOURLY_MAX = 50;          // a price below this per unit can only be an hourly price (day rates start well above it)
  const MISSING_RATE = 20;        // £ deducted per missing hour

  const hourly = rate => (+rate || 0) / PER_DAY;            // exact: division by 8 never rounds
  const dayRate = price => (+price || 0) * PER_DAY;
  const isMoney = it => !!it.lump || +it.price < 0;         // lump sums, credits and missing hours are money only
  const unitsOf = it => (isMoney(it) ? 0 : (+it.qty || 0) / PER_DAY);   // days worked on a line (a day = 8 hours)
  // An adjustment to a week's work (hours taken off or added, a correction, an advance, a fixed amount). It belongs to the week it adjusts.
  const ADJ = /deduct|correction|additional|advance|adjust|credit|missing/i;
  const isAdjustment = it => !!(it.missing || it.lump || +it.price < 0 || ADJ.test(it.label || ''));
  const hasHours = it => !it.lump && !(+it.price < 0 && !it.missing);   // false for lump sums and money credits, which have no hours
  const hoursOf = it => (isMoney(it) ? 0 : +it.qty || 0);

  // up to 3 decimals, no trailing zeros: 8, 2.5, 0.125
  const trim = n => String(Math.round((+n || 0) * 1000) / 1000);
  const fmtHours = h => trim(h) + 'h';
  const fmtDays = h => trim((+h || 0) / PER_DAY);           // takes hours, returns days as a decimal: 21 -> "2.625"

  // Convert one stored line from days to hours so its amount never changes.
  function migrateItem(it) {
    if (it.lump) return it;
    const p = +it.price || 0, q = it.qty === '' || it.qty == null || !Number.isFinite(+it.qty) ? 1 : +it.qty;
    if (p < 0) return -p < HOURLY_MAX ? { ...it, qty: q, missing: true } : { ...it, qty: q };   // hour deduction vs money credit
    if (p > 0 && p < HOURLY_MAX) return { ...it, qty: q };                                    // already priced per hour (e.g. "Additional Hours")
    return { ...it, qty: q * PER_DAY, price: p / PER_DAY };                                   // day-rate labour, whole weeks, paid in advance
  }
  function migrateInvoice(inv) {
    const out = { ...inv, items: (Array.isArray(inv.items) ? inv.items : []).map(migrateItem) };
    if (inv.prev && typeof inv.prev === 'object') out.prev = migrateInvoice(inv.prev);
    return out;
  }
  // Takes raw data from storage or a setup file in either shape; returns data in the current shape
  function migrateDb(d) {
    if (!d || (+d.schema || 1) >= SCHEMA) return d;
    return { ...d, schema: SCHEMA, invoices: (Array.isArray(d.invoices) ? d.invoices : []).map(migrateInvoice) };
  }

  return { PER_DAY, SCHEMA, HOURLY_MAX, MISSING_RATE, hourly, dayRate, isMoney, isAdjustment, hasHours, unitsOf, hoursOf, trim, fmtHours, fmtDays, migrateItem, migrateInvoice, migrateDb };
})();
