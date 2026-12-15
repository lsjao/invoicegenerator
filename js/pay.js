/*
 * Pay: the weekly payment summary.
 *
 * Payment rules: everyone is paid at the end of Friday, with no one-week bond. Work on a Saturday or
 * Sunday rolls into the following week's payment. So every line belongs to a "pay week", named by its Friday.
 *
 * Three tables:
 *   To pay    Date issued, Contact, Property, To pay this week; grouped by contact, with a total per contact and a grand total
 *   Rows      One row per invoice per property: dates, rate, days (decimals), total, invoice file name
 *   Reconcile Three sources side by side for the log's week: the group's summary, the daily log, and the invoices already made.
 *             Summary, log per day, logged pounds, difference, separate amounts, then what was invoiced and whether it agrees
 *
 * PayCalc is pure (no page needed), so it can be tested on its own. initPay draws the tab.
 */
window.PayCalc = (function () {
  const H = window.Hours;
  const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const weekdayIdx = iso => (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7;   // Monday 0 ... Sunday 6
  // The Friday a day is paid on: Monday to Friday pay that week, Saturday and Sunday pay the next Friday
  const payFriday = iso => { const d = weekdayIdx(iso); return addDays(iso, d <= 4 ? 4 - d : 11 - d); };

  const lineGross = it => {
    const net = (+it.qty || 0) * (+it.price || 0);
    return net + (it.vat !== 'none' && +it.vat > 0 ? net * +it.vat / 100 : 0);
  };
  // The week an invoice's work was done: its last day of real work (adjustments do not count), or its whole-week line
  function lastWork(inv) {
    const all = inv.items.filter(it => it.date && !H.isAdjustment(it)).map(it => it.date).sort();
    const wk = all.filter(x => weekdayIdx(x) <= 4);   // weekend work is paid the next Friday, but the week's work is still the weekdays
    const d = wk.length ? wk : all;
    if (d.length) return d[d.length - 1];
    const w = inv.items.filter(it => it.week && !H.isAdjustment(it)).map(it => it.week).sort();
    return w.length ? addDays(w[w.length - 1], 4) : '';
  }
  const workFriday = inv => { const d = lastWork(inv); return d ? payFriday(d) : ''; };
  const workMonday = inv => { const d = lastWork(inv); return d ? addDays(d, -weekdayIdx(d)) : ''; };
  // Where a line with no date is paid: with the invoice's work (its last labour day), else its week, else its invoice date
  function homeWeek(inv) { return workFriday(inv) || payFriday(inv.weekStart || inv.date); }

  // One row per invoice, pay week and property. Totals add up exactly to the invoice total.
  function build(db, opts = {}) {
    const canonSub = opts.canonSub || (x => x), canonSite = opts.canonSite || (x => x), fileName = opts.fileName || (i => i.number);
    const rows = [];
    for (const inv of db.invoices) {
      if (inv.legacy && !opts.includePast) continue;
      const home = homeWeek(inv);
      const labour = inv.items.filter(it => !H.isMoney(it) && it.site);   // hours worked (missing hours and credits are money only)
      const bySite = {}; labour.forEach(it => { bySite[it.site] = (bySite[it.site] || 0) + (+it.qty || 0); });
      const mainSite = Object.keys(bySite).sort((a, b) => bySite[b] - bySite[a])[0] || (inv.items.find(it => it.site) || {}).site || '';
      const groups = new Map();
      for (const it of inv.items) {
        // an adjustment is paid with the week it adjusts, whatever date it carries
        const pw = H.isAdjustment(it) && workFriday(inv) ? workFriday(inv) : it.date ? payFriday(it.date) : it.week ? payFriday(it.week) : home;
        // a money line with no property (missing hours, a credit) goes with the work on the same day, else the main property
        const site = it.site || (it.date && (inv.items.find(o => o.date === it.date && o.site) || {}).site) || mainSite;
        const key = pw + '|' + site;
        const g = groups.get(key) || { pw, site, hours: 0, total: 0, prices: {} };
        g.total += lineGross(it);
        if (!H.isMoney(it)) { g.hours += +it.qty || 0; g.prices[it.price] = (g.prices[it.price] || 0) + (+it.qty || 0); }
        groups.set(key, g);
      }
      for (const g of groups.values()) {
        const top = Object.keys(g.prices).sort((a, b) => g.prices[b] - g.prices[a])[0];
        rows.push({
          invId: inv.id, number: inv.number || '', legacy: !!inv.legacy, issued: inv.date, paid: !!inv.paid, paidDate: inv.paidDate || '',
          contact: canonSub(inv.from.name) || '(unnamed)', property: canonSite(g.site) || '(no property)',
          rate: top != null && +top > 0 ? H.dayRate(top) : null, hours: g.hours, days: g.hours / H.PER_DAY, total: g.total,
          payWeek: g.pw, link: fileName(inv)
        });
      }
    }
    return rows.sort((a, b) => a.payWeek.localeCompare(b.payWeek) || a.contact.localeCompare(b.contact) || String(a.issued).localeCompare(b.issued) || a.number.localeCompare(b.number) || a.property.localeCompare(b.property));
  }

  // "To pay this week": the rows of one pay week grouped by contact
  function toPay(rows, friday, opts = {}) {
    const list = rows.filter(r => r.payWeek === friday && (!opts.unpaidOnly || !r.paid));
    const groups = [];
    list.forEach(r => { let g = groups.find(x => x.contact === r.contact); if (!g) groups.push(g = { contact: r.contact, rows: [], total: 0 }); g.rows.push(r); g.total += r.total; });
    groups.sort((a, b) => a.contact.localeCompare(b.contact));
    return { groups, grand: groups.reduce((s, g) => s + g.total, 0), count: list.length };
  }

  // The latest pay week that has anything in it (the one you are most likely paying now)
  function latestWeek(rows) { const w = rows.filter(r => !r.legacy).map(r => r.payWeek).sort(); return w.length ? w[w.length - 1] : ''; }

  // What the invoices already made say about one week (Monday to Sunday), per person.
  // A dated line counts when its date is in the week, a whole-week line when it is for that Monday,
  // and a line with no date (a fixed amount, a credit) goes with its invoice.
  function weekInvoices(invoices, week, canonSub = x => x) {
    const end = addDays(week, 6), out = new Map();
    for (const inv of invoices) {
      if (inv.legacy) continue;
      const wm = workMonday(inv);
      const belongs = it => (H.isAdjustment(it) && wm) ? wm === week : it.date ? it.date >= week && it.date <= end : it.week ? it.week === week : true;
      const touches = inv.items.some(it => (it.date || it.week) && belongs(it)) || inv.weekStart === week;
      if (!touches) continue;
      const name = canonSub(inv.from.name) || inv.from.name, key = String(name).toLowerCase();
      const e = out.get(key) || { name, hours: 0, pay: 0, invs: [], byDay: {} };
      let any = false;
      for (const it of inv.items) {
        const inWeek = belongs(it);
        if (!inWeek) continue;
        any = true;
        e.pay += lineGross(it);
        if (!H.isMoney(it)) { e.hours += +it.qty || 0; if (it.date) { const d = weekdayIdx(it.date); e.byDay[d] = (e.byDay[d] || 0) + (+it.qty || 0); } }
      }
      if (!any) continue;
      e.invs.push({ id: inv.id, number: inv.number || '', paid: !!inv.paid });
      out.set(key, e);
    }
    return out;
  }

  // Reconcile: the daily log against its summary and, when invoices are given, against the invoices made for that week
  function reconcile(log, opts = {}) {
    const day = h => H.fmtDays(h), plural = h => `${day(h)} day${day(h) === '1' ? '' : 's'}`;
    const inv = opts.invoices ? weekInvoices(opts.invoices, log.week, opts.canonSub) : null;
    const used = new Set();
    const rows = (log.compare || []).map(c => {
      const logged = c.logPay == null ? null : c.logPay - c.lump;
      const key = c.person.toLowerCase(), w = inv && inv.get(key);
      if (w) used.add(key);
      let invoice = null;
      if (inv) {
        const hasLog = c.logHours > 0 || c.lump > 0;
        if (!w) invoice = { status: hasLog ? 'none' : 'n/a', hours: null, pay: null, numbers: [], ids: [], diffHours: null, diffPay: null };
        else {
          const diffHours = w.hours - c.logHours, diffPay = c.logPay == null ? null : w.pay - c.logPay;
          const same = Math.abs(diffHours) < 1e-9 && (diffPay == null || Math.abs(diffPay) < 0.005);
          invoice = { status: same ? 'match' : 'differs', hours: w.hours, pay: w.pay, perDay: Object.entries(w.byDay).map(([day, hours]) => ({ day: +day, hours })), numbers: w.invs.map(i => i.number), ids: w.invs.map(i => i.id), diffHours, diffPay };
        }
      }
      const logMismatch = c.status === 'differs' || c.status === 'logonly' || c.status === 'summaryonly';
      return {
        person: c.person, status: c.status,
        summary: c.summaryHours == null ? '' : plural(c.summaryHours),
        summaryPay: c.summaryPay == null ? null : c.summaryPay - c.lump,
        perDay: c.perDay.map(d => `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][d.day]} ${day(d.hours)}`).join(', '), perDayRaw: c.perDay.map(d => ({ day: d.day, hours: d.hours })),
        logged, diff: logged != null && c.summaryPay != null ? logged - (c.summaryPay - c.lump) : null,
        separate: c.lump || 0, total: c.logPay,
        invoice, notes: c.notes.join('; '),
        mismatch: logMismatch || (!!invoice && (invoice.status === 'none' || invoice.status === 'differs'))
      };
    });
    // invoices for this week from people who are not in the log at all
    if (inv) for (const [key, w] of inv) if (!used.has(key)) rows.push({
      person: w.name, status: 'invonly', summary: '', summaryPay: null, perDay: '', logged: null, diff: null, separate: 0, total: null,
      invoice: { status: 'only', hours: w.hours, pay: w.pay, perDay: Object.entries(w.byDay).map(([day, hours]) => ({ day: +day, hours })), numbers: w.invs.map(i => i.number), ids: w.invs.map(i => i.id), diffHours: w.hours, diffPay: null },
      notes: 'Invoiced, but not in the log', mismatch: true
    });
    return rows;
  }

  /* ---------- Text output (paste into email or a spreadsheet) ---------- */
  const dmy = iso => (iso ? `${iso.slice(8)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
  const days3 = d => H.trim(d);
  // Numbers as 1,070.00; negatives in brackets; the pound sign only when asked for
  function money(n, withPound = true) {
    const v = Math.round((+n || 0) * 100) / 100, t = Math.abs(v).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const s = (withPound ? '£' : '') + t;
    return v < 0 ? `(${s})` : s;
  }
  const tab = rows => rows.map(r => r.join('\t')).join('\n');

  function tsvToPay(tp, withPound = true) {
    const out = [['Date Issued', 'Contact', 'Property', 'To Pay this Week']];
    tp.groups.forEach(g => {
      g.rows.forEach(r => out.push([dmy(r.issued), r.contact, r.property, money(r.total, withPound)]));
      out.push(['', `${g.contact} total`, '', money(g.total, withPound)]);
    });
    out.push(['', 'Grand total', '', money(tp.grand, withPound)]);
    return tab(out);
  }
  function tsvRows(rows, withPound = true) {
    const out = [['Date Issued', 'Date Paid', 'Contact', 'Property', 'Rate', 'No. of Days', 'Total', 'Invoice Link']];
    rows.forEach(r => out.push([dmy(r.issued), dmy(r.paidDate), r.contact, r.property, r.rate == null ? '' : money(r.rate, withPound), days3(r.days), money(r.total, withPound), r.link]));
    return tab(out);
  }
  // The check labels for one reconcile row: [kind, text] pairs, kind 'ok' or 'bad'. money formats a difference.
  function checks(r, money = v => String(v)) {
    const out = [], st = { differs: 'Log and summary differ', logonly: 'Not in the summary', summaryonly: 'Not in the log' }[r.status];
    if (st) out.push(['bad', st]);
    const v = r.invoice;
    if (v) {
      if (v.status === 'none') out.push(['bad', 'Not invoiced yet']);
      else if (v.status === 'only') out.push(['bad', 'Invoiced, not in the log']);
      else if (v.status === 'differs') out.push(['bad', `Invoice ${v.diffHours > 0 ? 'has ' + dayWord(v.diffHours) + ' more' : v.diffHours < 0 ? 'is ' + dayWord(-v.diffHours) + ' short' : 'amount differs'}${v.diffPay ? ' · ' + money(v.diffPay) : ''}`]);
    }
    if (!out.length && v && v.status === 'match') out.push(['ok', 'Agrees']);
    return out;
  }
  const dayWord = h => { const d = H.fmtDays(h); return d + (d === '1' ? ' day' : ' days'); };
  const checkText = r => {
    const v = r.invoice; if (!v) return '';
    if (v.status === 'match') return 'Agrees';
    if (v.status === 'none') return 'Not invoiced yet';
    if (v.status === 'only') return 'Invoiced, not in the log';
    if (v.status === 'differs') return `Invoice differs: ${v.diffHours > 0 ? '+' : v.diffHours < 0 ? '−' : ''}${dayWord(Math.abs(v.diffHours))}`;
    return '';
  };
  function tsvReconcile(rec, withPound = true) {
    const m = v => (v == null ? '' : money(v, withPound));
    const out = [['Subcontractor', 'Summary', 'Total', 'Log per day', 'Logged £', 'Difference', 'Separate', 'Total', 'Invoiced', 'Invoice total', 'Invoices', 'Check', 'Notes']];
    rec.forEach(r => out.push([r.person, r.summary, m(r.summaryPay), r.perDay, m(r.logged), m(r.diff), r.separate ? money(r.separate, withPound) : '', m(r.total),
      r.invoice && r.invoice.hours != null ? dayWord(r.invoice.hours) : '', r.invoice ? m(r.invoice.pay) : '', r.invoice ? r.invoice.numbers.join(', ') : '', checkText(r), r.notes]));
    return tab(out);
  }

  return { payFriday, homeWeek, workFriday, workMonday, build, toPay, latestWeek, weekInvoices, reconcile, checkText, checks, dayWord, tsvToPay, tsvRows, tsvReconcile, money, dmy, addDays };
})();

window.initPay = function () {
  const $ = s => document.querySelector(s);
  const { db, esc } = window.IM;
  const C = window.PayCalc;
  const state = { view: 'topay', friday: null, unpaidOnly: true, noPound: false, past: false };
  const DEFAULT_UNPAID = { topay: true, rows: false, reconcile: false };
  const fileName = inv => window.IM.fileName(inv);

  const rows = () => C.build(db, { canonSub: window.IM.canonSub, canonSite: window.IM.canonSite, fileName, includePast: state.past });
  const lookup = () => {
    const all = rows();
    if (!state.friday) state.friday = C.latestWeek(all) || C.payFriday(new Date().toISOString().slice(0, 10));
    return all;
  };
  const m = n => C.money(n, !state.noPound);
  const longFriday = iso => { const d = new Date(iso + 'T00:00:00Z'); return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };

  function data() {
    const all = lookup();
    if (state.view === 'topay') return { kind: 'topay', tp: C.toPay(all, state.friday, { unpaidOnly: state.unpaidOnly }) };
    if (state.view === 'rows') return { kind: 'rows', rows: all.filter(r => r.payWeek === state.friday && (!state.unpaidOnly || !r.paid)) };
    return { kind: 'reconcile', log: window.IM.lastLog, rec: window.IM.lastLog ? C.reconcile(window.IM.lastLog, { invoices: db.invoices, canonSub: window.IM.canonSub }) : [] };
  }

  function tableHtml(d) {
    if (d.kind === 'topay') {
      if (!d.tp.groups.length) return '<p class="muted">Nothing to pay this week.</p>';
      return `<table class="data pay-table"><thead><tr><th>Date Issued</th><th>Contact</th><th>Property</th><th class="r">To Pay this Week</th></tr></thead><tbody>${d.tp.groups.map(g =>
        g.rows.map((r, i) => `<tr><td>${C.dmy(r.issued)}</td><td>${i ? '' : `<b>${esc(g.contact)}</b>`}</td><td>${esc(r.property)}</td><td class="r">${m(r.total)}</td></tr>`).join('') +
        `<tr class="pay-sub"><td></td><td>${esc(g.contact)} total</td><td></td><td class="r">${m(g.total)}</td></tr>`).join('')}
        <tr class="pay-grand"><td></td><td>Grand total</td><td></td><td class="r">${m(d.tp.grand)}</td></tr></tbody></table>`;
    }
    if (d.kind === 'rows') {
      if (!d.rows.length) return '<p class="muted">No invoices in this pay week.</p>';
      const total = d.rows.reduce((s, r) => s + r.total, 0), days = d.rows.reduce((s, r) => s + r.days, 0);
      return `<table class="data pay-table"><thead><tr><th>Date Issued</th><th>Date Paid</th><th>Contact</th><th>Property</th><th class="r">Rate</th><th class="r">No. of Days</th><th class="r">Total</th><th>Invoice Link</th></tr></thead><tbody>${d.rows.map(r =>
        `<tr><td>${C.dmy(r.issued)}</td><td>${C.dmy(r.paidDate)}</td><td>${esc(r.contact)}</td><td>${esc(r.property)}</td><td class="r">${r.rate == null ? '' : m(r.rate)}</td><td class="r">${Hours.trim(r.days)}</td><td class="r">${m(r.total)}</td><td>${r.legacy ? esc(r.link) : `<a href="#" data-inv="${esc(r.invId)}">${esc(r.link)}</a>`}</td></tr>`).join('')}
        <tr class="pay-grand"><td></td><td></td><td>Total</td><td></td><td></td><td class="r">${Hours.trim(days)}</td><td class="r">${m(total)}</td><td></td></tr></tbody></table>`;
    }
    if (!d.log) return '<p class="muted">Paste the week’s daily log in Week → Quick paste first. The comparison with its summary then appears here.</p>';
    const x = v => (v == null ? '<span class="muted">–</span>' : m(v));
    const chips = r => C.checks(r, v => m(v)).map(([k, t]) => `<span class="tag-state ${k}">${esc(t)}</span>`).join(' ');
    const invCell = r => {
      const v = r.invoice; if (!v || v.hours == null) return '<span class="muted">–</span>';
      const nums = v.numbers.map((n, i) => `<a href="#" data-inv="${esc(v.ids[i])}">${esc(n)}</a>`).join(', ');
      return `<b>${Hours.fmtDays(v.hours)}</b> ${Hours.fmtDays(v.hours) === '1' ? 'day' : 'days'}<span class="cell-sub">${m(v.pay)}</span><span class="cell-sub">${nums}</span>`;
    };
    const head = `<tr><th>Subcontractor</th><th>Summary</th><th class="r">Total</th><th>Log per day</th><th class="r">Logged ${state.noPound ? '' : '£'}</th><th class="r">Difference</th><th class="r">Separate</th><th class="r">Total</th><th class="r">Invoiced</th><th>Check</th><th>Notes</th></tr>`;
    return `<table class="data pay-table">${'<thead>' + head + '</thead>'}<tbody>${d.rec.map(r =>
      `<tr class="${r.mismatch ? 'log-diff' : ''}"><td><b>${esc(r.person)}</b></td><td>${esc(r.summary) || '<span class="muted">–</span>'}</td><td class="r">${x(r.summaryPay)}</td><td>${esc(r.perDay)}</td><td class="r">${x(r.logged)}</td><td class="r">${x(r.diff)}</td><td class="r">${r.separate ? m(r.separate) : ''}</td><td class="r">${x(r.total)}</td><td class="r">${invCell(r)}</td><td>${chips(r)}</td><td class="small">${esc(r.notes)}</td></tr>`).join('')}</tbody></table>`;
  }
  // Totals across the top of Pay for what is shown below
  function renderBand(d) {
    const item = (lead, label, value, sub) => `<div class="band-item${lead ? ' lead' : ''}"><small>${label}</small><b>${value}</b><span>${sub}</span></div>`;
    let html = '';
    if (d.kind === 'topay' && d.tp.groups.length) {
      const days = d.tp.groups.reduce((s, g) => s + g.rows.reduce((a, r) => a + r.days, 0), 0);
      const invs = new Set(d.tp.groups.flatMap(g => g.rows.map(r => r.invId))).size;
      html = item(true, state.unpaidOnly ? 'To pay' : 'This pay week', m(d.tp.grand), longFriday(state.friday)) + item(false, 'People', d.tp.groups.length, 'to pay') + item(false, 'Days', Hours.trim(days), 'worked') + item(false, 'Invoices', invs, state.unpaidOnly ? 'unpaid' : 'in total');
    } else if (d.kind === 'rows' && d.rows.length) {
      const days = d.rows.reduce((s, r) => s + r.days, 0), total = d.rows.reduce((s, r) => s + r.total, 0);
      html = item(true, 'This pay week', m(total), longFriday(state.friday)) + item(false, 'Rows', d.rows.length, 'invoice and property') + item(false, 'Days', Hours.trim(days), 'worked');
    } else if (d.kind === 'reconcile' && d.rec.length) {
      const bad = d.rec.filter(r => r.mismatch).length, tot = d.rec.reduce((s, r) => s + (r.total || 0), 0);
      const invoiced = d.rec.filter(r => r.invoice && r.invoice.status === 'match').length, noInv = d.rec.filter(r => r.invoice && r.invoice.status === 'none').length;
      html = item(true, 'Logged pay', m(tot), 'week of ' + C.dmy(d.log.week)) + item(false, 'People', d.rec.length, 'in the log') + item(false, 'Invoiced and agreeing', invoiced, noInv ? noInv + ' not invoiced yet' : 'of ' + d.rec.length) + item(false, 'To check', bad, bad ? 'need a look' : 'everything agrees');
    }
    $('#payBand').innerHTML = html;
  }
  function textOut(d) {
    const p = !state.noPound;
    return d.kind === 'topay' ? C.tsvToPay(d.tp, p) : d.kind === 'rows' ? C.tsvRows(d.rows, p) : C.tsvReconcile(d.rec, p);
  }

  function render() {
    const d = data();
    document.querySelectorAll('[data-payview]').forEach(b => b.classList.toggle('active', b.dataset.payview === state.view));
    const rec = state.view === 'reconcile';
    $('#payNav').hidden = rec;
    $('#payFriday').textContent = state.friday ? longFriday(state.friday) : '';
    $('#payUnpaid').checked = state.unpaidOnly;
    $('#payNoPound').checked = state.noPound;
    $('#payPast').checked = state.past;
    $('#payUnpaidWrap').hidden = rec; $('#payPastWrap').hidden = state.view !== 'rows';
    $('#payHint').textContent = rec
      ? 'The last daily log you checked, against the group’s summary and against the invoices already made for that week. Pink rows need a look. Total is the log hours at each person’s saved rate plus any separate fixed amount; Invoiced is what the invoices for that week add up to.'
      : 'Paid at the end of Friday. Saturday and Sunday work is paid the following Friday. No one-week bond.';
    $('#payWrap').innerHTML = tableHtml(d);
    renderBand(d);
    $('#payCopy').disabled = $('#payPdf').disabled = (d.kind === 'topay' && !d.tp.groups.length) || (d.kind === 'rows' && !d.rows.length) || (d.kind === 'reconcile' && !d.rec.length);
  }

  document.querySelectorAll('[data-payview]').forEach(b => b.addEventListener('click', () => { state.view = b.dataset.payview; state.unpaidOnly = DEFAULT_UNPAID[state.view]; render(); }));
  const shift = n => { lookup(); state.friday = C.addDays(state.friday, 7 * n); render(); };
  $('#payPrev').addEventListener('click', () => shift(-1));
  $('#payNext').addEventListener('click', () => shift(1));
  $('#payThis').addEventListener('click', () => { state.friday = C.payFriday(new Date().toISOString().slice(0, 10)); render(); });
  $('#payUnpaid').addEventListener('change', e => { state.unpaidOnly = e.target.checked; render(); });
  $('#payNoPound').addEventListener('change', e => { state.noPound = e.target.checked; render(); });
  $('#payPast').addEventListener('change', e => { state.past = e.target.checked; render(); });
  $('#payWrap').addEventListener('click', e => {
    const a = e.target.closest('[data-inv]'); if (!a) return; e.preventDefault();
    const inv = db.invoices.find(i => i.id === a.dataset.inv); if (inv) window.IM.viewInvoice(inv);
  });

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* fall through */ }
    const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;left:-9999px;top:0'; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; } ta.remove(); return ok;
  }
  $('#payCopy').addEventListener('click', async () => {
    const ok = await copyText(textOut(data()));
    (window.IM.toast || (() => {}))(ok ? 'Table copied. Paste it into an email or a spreadsheet.' : 'Could not copy. Select the table and copy it by hand.', 3500);
  });

  // A tidy PDF of the table, landscape A4, as many pages as it needs
  $('#payPdf').addEventListener('click', async () => {
    const btn = $('#payPdf'); btn.disabled = true;
    const toast = window.IM.toast || (() => {});
    const stage = document.createElement('div');
    stage.style.cssText = 'position:fixed;left:-12000px;top:0;width:1100px;background:#fff;';
    document.body.appendChild(stage);
    try {
      const d = data();
      const title = d.kind === 'topay' ? 'To pay this week' : d.kind === 'rows' ? 'Invoices this week' : 'Daily log against summary';
      const sub = d.kind === 'reconcile' ? (d.log ? `Week commencing ${C.dmy(d.log.week)}` : '') : `Paid Friday ${C.dmy(state.friday)}`;
      stage.innerHTML = `<div class="pay-export"><h2>${esc(title)}</h2><p>${esc(sub)}</p>${tableHtml(d).replace(/<a [^>]*>(.*?)<\/a>/g, '$1')}</div>`;
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      const el = stage.firstElementChild;
      const canvas = await window.html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
      const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true });
      const PW = 297, PH = 210, M = 8, usableW = PW - 2 * M, usableH = PH - 2 * M;
      const mmPerPx = usableW / canvas.width, pagePx = Math.floor(usableH / mmPerPx);
      for (let y = 0, page = 0; y < canvas.height; y += pagePx, page++) {
        const h = Math.min(pagePx, canvas.height - y), part = document.createElement('canvas');
        part.width = canvas.width; part.height = h;
        part.getContext('2d').drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
        if (page) pdf.addPage('a4', 'landscape');
        pdf.addImage(part.toDataURL('image/jpeg', 0.94), 'JPEG', M, M, usableW, h * mmPerPx);
      }
      const name = `Pay ${d.kind === 'topay' ? 'summary' : d.kind === 'rows' ? 'rows' : 'reconcile'} ${d.kind === 'reconcile' && d.log ? d.log.week : state.friday}.pdf`;
      await window.IM.saveBlob(pdf.output('blob'), name);
      toast(`Downloaded ${name}`, 4000);
    } catch (err) { console.error(err); toast('PDF failed: ' + err.message, 5000); }
    finally { stage.remove(); btn.disabled = false; }
  });

  window.Pay = { render, reset: () => { state.friday = null; }, state, data };
};
