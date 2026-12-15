/*
 * Loose-text extractor. Turns pasted notes (or text copied from an old invoice)
 * into invoice fields and work lines. Everything it finds is reviewable in the form.
 */
(function () {
  const DAY = '(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)';
  const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
  const SEP = '\\s*[:\\-–=]?\\s*';
  const STOP = new Set(['MON', 'TUE', 'TUES', 'WED', 'WEDS', 'THU', 'THUR', 'THURS', 'FRI', 'SAT', 'SUN', 'VAT', 'GBP', 'INV',
    'NO', 'AM', 'PM', 'CIS', 'TOTAL', 'DAY', 'DAYS', 'HALF', 'FULL', 'SITE', 'RATE', 'WC', 'OFF', 'AND', 'TO', 'LABOUR', 'UK']);
  const NOT_NAME = /\b(lane|road|rd|street|st|avenue|ave|close|drive|way|court|crescent|grove|place|ltd|limited|united|kingdom|invoice|date|number|reference|description|quantity|price|amount|subtotal|total|due|vat|tax|account|sort|rate|site|week|payment|payments|details|payee|paid|reference|ref)\b/i;
  const SKIP_DAY = /\b(off|no work|didn'?t work|sick|holiday|absent)\b/i;

  const dayIdx = s => DAY_KEYS.indexOf(String(s).slice(0, 3).toLowerCase());
  const pad = n => String(n).padStart(2, '0');

  function toISO(y, m, d) {
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
  }
  const fullYear = y => (y ? (+y < 100 ? 2000 + +y : +y) : new Date().getFullYear());

  // Returns {iso, raw} or null
  function parseDate(s) {
    let m = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (m) { const iso = toISO(+m[1], +m[2], +m[3]); if (iso) return { iso, raw: m[0] }; }
    m = s.match(/\b(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2}|\d{4}))?\b/);
    if (m) { const iso = toISO(fullYear(m[3]), +m[2], +m[1]); if (iso) return { iso, raw: m[0] }; }
    m = s.match(/\b(\d{1,2})-(\d{1,2})-(\d{2}|\d{4})\b/);
    if (m) { const iso = toISO(fullYear(m[3]), +m[2], +m[1]); if (iso) return { iso, raw: m[0] }; }
    m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s*(\d{4}|\d{2})?\b/i);
    if (m) { const iso = toISO(fullYear(m[3]), MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]); if (iso) return { iso, raw: m[0] }; }
    // Month first: "September 28, 2026" / "Sep 28 2026"
    m = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(\d{4})?\b/i);
    if (m) { const iso = toISO(fullYear(m[3]), MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]); if (iso) return { iso, raw: m[0] }; }
    return null;
  }

  const shortDay = iso => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y.slice(2)}`; };
  function mondayOf(iso) {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  }
  function addDays(iso, n) {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  const weekdayOf = iso => (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7;

  function findSite(s) {
    const exp = s.match(/\bsite\s*(?:code)?\s*[:\-]?\s*([A-Za-z0-9]{2,10})\b/i);
    if (exp && !STOP.has(exp[1].toUpperCase())) return exp[1].toUpperCase();
    for (let t of s.split(/[\s,;|()\/]+/)) {
      t = t.replace(/^[-–:.]+|[-–:.]+$/g, '');
      if (!t || t.startsWith('£')) continue;
      const up = t.toUpperCase();
      if (STOP.has(up) || new RegExp('^' + DAY + '$', 'i').test(t)) continue;
      if (/^\d+(\.\d+)?$/.test(t) || /^\d+(st|nd|rd|th)$/i.test(t)) continue;
      if (/^(?=.*\d)(?=.*[a-z])[a-z0-9]{2,8}$/i.test(t)) return up;
      if (/^[A-Z]{2,6}$/.test(t)) return up;
    }
    return '';
  }


  // Days written as paid in advance ("Monday 02/11/26 - paid in advance", "Paid Monday") are kept as £0 lines, not billed again
  const ADVANCE = /\b(?:paid(?:\s+in\s+advance)?|pre-?paid|already\s+paid|advance(?:d)?(?:\s+paid)?|paid\s+up\s*front|no\s+charge|foc)\b/i;
  function findAdvance(text) {
    const dates = new Set(), days = new Set();
    String(text).split(/[\n,;()]+/).forEach(piece => {
      if (!ADVANCE.test(piece)) return;
      const d = parseDate(piece);
      if (d) { dates.add(d.iso); return; }
      const w = piece.match(new RegExp('\\b(' + DAY + ')\\b', 'i'));
      if (w) { const i = dayIdx(w[1]); if (i >= 0) days.add(i); }
    });
    return { dates, days };
  }

  const WORK_START = /^(?:-?\d+(?:\.\d+)?\s*(?:h(?:rs?|ours?)?)?|£\s*\d[\d,.]*)\s*(?:x|×|\*)/i;
  const LUMP_LINE = /^£\s*(\d[\d,]*(?:\.\d+)?)\s*(?:(?:x|×|\*)\s*([A-Za-z0-9][A-Za-z0-9 .'-]*?))?\s*(?:\((.*)\))?\s*$/i;
  function parse(text, db) {
    const out = { from: {}, to: null, items: [], found: [], warnings: [] };
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const used = new Set();
    const note = (label, value) => out.found.push({ label, value });
    const next = i => (lines[i + 1] && !used.has(i + 1) ? (used.add(i + 1), lines[i + 1]) : '');
    let defaultSite = '';
    let addrStart = -1;

    // Payment format: "Payee <name> / Amount £x / Date dd/mm/yyyy / Reference <site>"
    if (lines.some(l => /^payee\s*[:\-–=]?\s*\S/i.test(l))) {
      out.paid = true;
      lines.forEach((l, i) => {
        let m;
        if ((m = l.match(/^payee\s*[:\-–=]?\s*(.+)$/i))) { out.from.name = m[1].trim(); used.add(i); }
        else if ((m = l.match(/^(?:amount|paid|total)\s*[:\-–=]?\s*£?\s*([\d,]+(?:\.\d{1,2})?)/i))) { out.amount = +m[1].replace(/,/g, ''); used.add(i); }
        else if ((m = l.match(/^(?:payment\s*)?date\s*[:\-–=]?\s*(.+)$/i))) { const d = parseDate(m[1]); if (d) out.paidDate = d.iso; used.add(i); }
        else if ((m = l.match(/^ref(?:erence)?\s*[:\-–=]?\s*(.+)$/i))) { out.reference = m[1].trim(); used.add(i); }
        else if (/^payments?(\s+details)?$|^payee$/i.test(l)) used.add(i);
      });
      if (out.paidDate) out.date = out.paidDate;
    }

    lines.forEach((l, i) => {
      if (used.has(i)) return;
      let m, hit = false;
      const hasDay = new RegExp('\\b' + DAY + '\\b', 'i').test(l);
      if ((m = l.match(new RegExp('^(?:account|acc|a\\/c)\\s*name' + SEP + '(.*)$', 'i')))) {
        out.from.accName = (m[1] || next(i)).trim(); hit = true;
      }
      if ((m = l.match(/sort\s*(?:code)?\s*[:\-–=]?\s*(\d{2})\s*[-\s.]?\s*(\d{2})\s*[-\s.]?\s*(\d{2})\b/i))) {
        out.from.sort = `${m[1]}-${m[2]}-${m[3]}`; hit = true;
      }
      if ((m = l.match(/(?:acc(?:ount)?\.?\s*(?:no\.?|number|num|#)?|a\/c\s*(?:no\.?)?)\s*[:\-–=]?\s*(\d{6,10})\b/i))) {
        out.from.accNo = m[1]; hit = true;
      }
      if (!hit && (m = l.match(new RegExp('^(?:name|sub(?:contractor)?|from|worker|operative)' + SEP.replace('?', '') + '(.*)$', 'i')))) {
        const v = m[1] || next(i);
        const parts = v.split(',').map(s => s.trim()).filter(Boolean);
        out.from.name = parts.shift();
        if (parts.length) out.from.addr = parts.join('\n');
        addrStart = i + 1; hit = true;
      }
      if (!hit && (m = l.match(/^(?:address|addr)\s*[:\-–]?\s*(.*)$/i))) {
        const buf = [m[1]];
        let j = i;
        while (!POSTCODE.test(buf.join(' ')) && lines[j + 1] && j - i < 4) { j++; buf.push(lines[j]); used.add(j); }
        out.from.addr = buf.join(',').split(',').map(s => s.trim()).filter(Boolean).join('\n');
        hit = true;
      }
      if (!hit && (m = l.match(/^(?:to|client|bill(?:ed)?\s*to|company)\s*[:\-–]\s*(.*)$/i))) {
        const name = (m[1] || next(i)).trim();
        const saved = (db.clients || []).find(c => c.name.toLowerCase() === name.toLowerCase());
        const buf = [];
        for (let j = lines.indexOf(name, i) + 1; j > i && j < lines.length && buf.length < 6; j++) {
          buf.push(lines[j]); used.add(j);
          if (POSTCODE.test(lines[j])) { if (/^united kingdom|^uk$/i.test(lines[j + 1] || '')) { buf.push(lines[j + 1]); used.add(j + 1); } break; }
        }
        if (!buf.some(b => POSTCODE.test(b))) buf.forEach((_, k) => used.delete(lines.indexOf(name, i) + 1 + k));
        out.to = saved ? { name: saved.name, addr: saved.addr } : { name, addr: buf.some(b => POSTCODE.test(b)) ? buf.join('\n') : '' };
        hit = true;
      }
      if ((m = l.match(/\b(INV-?\d{1,6})\b/i))) { out.number = m[1].toUpperCase(); hit = true; }
      else if ((m = l.match(/\b(?:ref(?:erence)?(?:\s*(?:no|number))?|inv(?:oice)?\s*(?:no\.?|number|#))\s*[:\-–]?\s*([A-Z]{0,4}-?\d{1,6})?\s*$/i))) {
        const v = m[1] || next(i);
        if (v && /\d/.test(v)) { out.number = v.toUpperCase(); hit = true; }
      }
      if ((m = l.match(/^(?:invoice\s*)?date\s*[:\-–]?\s*(.*)$/i))) {
        const d = parseDate(m[1] || next(i));
        if (d) { out.date = d.iso; hit = true; }
      }
      if ((m = l.match(/^due(?:\s*date)?\s*[:\-–]?\s*(.*)$/i))) {
        const d = parseDate(m[1] || '');
        if (d) out.due = d.iso;
        hit = true;
      }
      if ((m = l.match(/\b(?:w\/?c|w\/b|week\s*(?:commencing|beginning|starting|of)?|wk\s*(?:of)?)\s*[:\-–]?\s*(.+)$/i))) {
        const d = parseDate(m[1]);
        if (d) { out.weekStart = mondayOf(d.iso); hit = !hasDay; }
      }
      if ((m = l.match(/\b(?:day\s*)?rate\s*[:\-–=]?\s*£?\s*(\d+(?:\.\d{1,2})?)/i)) ||
          (m = l.match(/£?\s*(\d+(?:\.\d{1,2})?)\s*(?:\/|per|a)\s*day\b/i))) {
        out.rate = +m[1]; hit = hit || !hasDay;
      }
      if ((m = l.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/))) { out.from.email = m[0]; hit = true; }
      if ((m = l.match(/(?:\+44\s?\(?0?\)?\s?|\b0)(?:7\d{3}|\d{3,4})[\s-]?\d{3}[\s-]?\d{3,4}\b/)) && !/sort|acc|a\/c/i.test(l)) { out.from.phone = m[0].trim(); hit = true; }
      if (!hit && (m = l.match(/^(?:(?:amount|total|paid)\s*[:\-–=]?\s*£?|£)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:paid)?\s*$/i))) { out.amount = +m[1].replace(/,/g, ''); hit = true; }
      if (!hit && (m = l.match(/^ref(?:erence)?\s*[:\-–=]?\s*([A-Za-z0-9][A-Za-z0-9 ]{1,30})$/i)) && !/^inv/i.test(m[1])) { out.reference = m[1].trim(); hit = true; }
      if (!hit && (m = l.match(/^site\s*(?:code)?\s*[:\-–]\s*([A-Za-z0-9]{2,10})\s*$/i))) {
        defaultSite = m[1].toUpperCase(); hit = true;
      }
      if (hit) used.add(i);
    });

    if (!out.from.accNo) {
      const m = lines.filter((_, i) => !used.has(i)).join('\n').match(/(?:^|\s)(\d{8})(?:\s|$)/);
      if (m) out.from.accNo = m[1];
    }

    // Known subcontractor mentioned anywhere wins; fills bank details that weren't given
    const low = text.toLowerCase();
    const knownSub = (db.subs || []).find(s => s.name && low.includes(s.name.toLowerCase())) ||
      (db.subs || []).find(s => (s.aliases || []).some(a => a && low.includes(a.toLowerCase())));
    if (knownSub && (!out.from.name || (knownSub.aliases || []).some(a => a.toLowerCase() === out.from.name.toLowerCase()))) out.from.name = knownSub.name;
    if (!out.to) {
      const c = (db.clients || []).find(c => c.name && low.includes(c.name.toLowerCase()));
      if (c) out.to = { name: c.name, addr: c.addr };
    }

    const isWork = l => new RegExp('\\b' + DAY + '\\b', 'i').test(l) || (parseDate(l) && !POSTCODE.test(l));
    const free = lines.map((l, i) => ({ l, i })).filter(x => !used.has(x.i));

    // Name fallback: first plain 2-4 word line
    let nameIdx = -1;
    if (!out.from.name) {
      for (const { l, i } of free) {
        if (isWork(l)) continue;
        const first = l.split(',')[0].trim();
        if (/^[A-Za-z][A-Za-z'.\-]+(?:\s+[A-Za-z][A-Za-z'.\-]+){1,3}$/.test(first) && !NOT_NAME.test(first)) {
          out.from.name = first; nameIdx = i; used.add(i);
          const rest = l.split(',').slice(1).map(s => s.trim()).filter(Boolean);
          if (rest.length && !out.from.addr) out.from.addr = rest.join('\n');
          break;
        }
      }
    } else if (knownSub) {
      nameIdx = lines.findIndex(l => l.toLowerCase().includes(knownSub.name.toLowerCase()));
      if (nameIdx >= 0 && !used.has(nameIdx) && !isWork(lines[nameIdx])) used.add(nameIdx);
    }
    if (addrStart < 0 && nameIdx >= 0) addrStart = nameIdx + 1;

    // Address fallback: lines after the name up to the first postcode
    if (!out.from.addr && addrStart >= 0) {
      const buf = [];
      for (let i = addrStart; i < lines.length && buf.length < 5; i++) {
        if (used.has(i) || isWork(lines[i])) break;
        buf.push(lines[i]); used.add(i);
        if (POSTCODE.test(lines[i])) break;
      }
      if (buf.some(b => POSTCODE.test(b))) out.from.addr = buf.join(',').split(',').map(s => s.trim()).filter(Boolean).join('\n');
    }

    if (knownSub) {
      for (const k of ['addr', 'accName', 'accNo', 'sort']) if (!out.from[k] && knownSub[k]) out.from[k] = knownSub[k];
      if (!out.rate && knownSub.rate) out.rate = +knownSub.rate;
    }

    // Work lines
    const entries = [];
    let lastSite = defaultSite;

    // "4 x 12AB (Monday 28/09/26, Tuesday 29/09/26, ...)": one line per listed day.
    // "4 x 12AB" with no days listed becomes a whole-week line for the stated week.
    lines.forEach((l0, i) => {
      if (used.has(i)) return;
      // "1 x 19MR (skirtings) (Monday 02/11/26)": the last bracket holds the days, earlier ones are notes on the work
      let l = l0, note = '';
      const groups = [...l0.matchAll(/\(([^()]*)\)/g)];
      if (WORK_START.test(l0) && groups.length > 1) {
        note = groups.slice(0, -1).map(g => g[1].trim()).filter(Boolean).join(', ');
        l = l0.replace(/\s*\([^()]*\)(?=\s*\()/g, '');
      }
      const lm0 = l.match(LUMP_LINE);
      if (lm0 && !/(?:mon|tue|wed|thu|fri|sat|sun)|\d{1,2}[\/.]\d{1,2}/i.test(lm0[3] || '')) {   // a dated amount goes on to the day-list branch below
        used.add(i);
        const note = lm0[3] ? lm0[3].trim() : '';
        entries.push({ wholeWeek: true, day: 0, date: null, site: lm0[2] ? (/^\d{1,3}\s[A-Za-z]{1,5}$/.test(lm0[2].trim()) ? lm0[2].replace(/\s+/g, '').toUpperCase() : lm0[2].trim()) : '', lump: true, amount: +lm0[1].replace(/,/g, ''), label: note || 'Fixed amount', named: true });
        return;
      }
      const qm = l.match(/^(£\s*)?(-?\d+(?:\.\d+)?)\s*(h(?:rs?|ours?)?)?\s*(?:x|×|\*)\s*([A-Za-z0-9][A-Za-z0-9 .'-]*?)\s*(?:\((.*)\))?\s*$/i);
      if (!qm) return;
      const money = !!qm[1], inHours = !!qm[3], neg = +qm[2] < 0;
      qm.splice(1, 3, qm[2], qm[4], qm[5]);   // back to: [1] number, [2] property, [3] days or notes
      const qty = Math.abs(+qm[1]), site = /^\d{1,3}\s[A-Za-z]{1,5}$/.test(qm[2].trim()) ? qm[2].replace(/\s+/g, '').toUpperCase() : qm[2].trim();   // "122 gr" is 122GR
      const parts = (qm[3] || '').split(/[,;]|\band\b|&/i).map(x => x.trim()).filter(Boolean);
      const days = parts.map(p => {
        const d = parseDate(p), dn = p.match(new RegExp('\\b' + DAY + '\\b', 'i'));
        const day = dn ? dayIdx(dn[1]) : d ? weekdayOf(d.iso) : null;
        if (d && dn && weekdayOf(d.iso) !== dayIdx(dn[1])) out.warnings.push(`${p}: ${shortDay(d.iso)} is not a ${dn[1]}`);
        return { day, date: d ? d.iso : null, raw: p };
      }).filter(x => x.day != null);
      used.add(i);
      if (days.length) {
        if (!inHours && !money && days.length !== qty) out.warnings.push(`${site}: says ${qty} day${qty === 1 ? '' : 's'} but lists ${days.length}`);
        days.forEach(x => entries.push(money ? { day: x.day, date: x.date, site, lump: true, amount: qty, label: note || 'Fixed amount', named: true }
          : neg ? { day: x.day, date: x.date, site, missing: true, hours: qty, label: note ? `Missing hours (${note})` : 'Missing hours', named: true }
          : { day: x.day, date: x.date, site, qty: inHours ? null : 1, hours: inHours ? qty : null, price: null, label: note ? `Labour (${note})` : 'Labour', named: true }));
      } else if (money) entries.push({ wholeWeek: true, day: 0, date: null, site, lump: true, amount: qty, label: note || 'Fixed amount', named: true });
      else entries.push({ wholeWeek: true, day: 0, date: null, site, qty: inHours ? null : qty, hours: inHours ? qty : null, price: null, label: note ? `Labour (${note})` : 'Labour', named: true });
    });
    lines.forEach((l, i) => {
      if (used.has(i) || !isWork(l) || SKIP_DAY.test(l)) return;
      const d = parseDate(l);
      const rest = d ? l.replace(d.raw, ' ') : l;
      let days = [];
      const rng = rest.match(new RegExp('\\b' + DAY + '\\s*(?:-|–|to|till|until)\\s*' + DAY + '\\b', 'i'));
      if (rng) {
        for (let k = dayIdx(rng[1]), n = 0; n < 7; k = (k + 1) % 7, n++) { days.push(k); if (k === dayIdx(rng[2])) break; }
      } else {
        days = [...new Set([...rest.matchAll(new RegExp('\\b' + DAY + '\\b', 'gi'))].map(m => dayIdx(m[1])))];
      }
      const named = days.length > 0 || /^labou?r\b/i.test(l);
      if (!days.length && d) days = [weekdayOf(d.iso)];
      if (!days.length) return;

      // A " - " separated part that isn't the label, a day or a date may be the property written out ("79 Manor Road")
      const written = l.split(/\s+[-–]\s+/).map(x => x.trim()).find(x => /[a-z]{3}/i.test(x) && /\s/.test(x) &&
        !new RegExp('^' + DAY + '$', 'i').test(x) && !/^labou?r$/i.test(x) && !parseDate(x) && !/£/.test(x));
      const site = findSite(rest.replace(/£\s*\d+(\.\d+)?/g, ' ')) || written || lastSite;
      lastSite = site;
      const pound = rest.match(/£\s*(\d+(?:\.\d{1,2})?)/);
      const decimals = [...rest.matchAll(/\b\d+\.\d{2}\b/g)].map(m => +m[0]);
      let qty = /\bhalf\b|½/i.test(rest) ? 0.5 : 1;
      let price = pound ? +pound[1] : null;
      if (!pound && decimals.length >= 2) { qty = decimals[0]; price = decimals[1]; }
      const lm = l.match(/^([A-Za-z][A-Za-z ]{1,30}?)\s+[-–:]\s/);
      const label = lm && dayIdx(lm[1]) < 0 && !/^site$/i.test(lm[1]) ? lm[1].trim() : 'Labour';
      const single = days.length === 1 && d ? d.iso : null;
      days.forEach(day => entries.push({ day, date: single, site, qty, price, label, named }));
      used.add(i);
    });

    // Rate fallback for copied invoices: most common money-looking value
    if (!out.rate) {
      const counts = {};
      lines.forEach(l => { const m = l.match(/^£?(\d+\.\d{2})$/); if (m && +m[1] > 1) counts[m[1]] = (counts[m[1]] || 0) + 1; });
      const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      if (best && best[1] > 1) out.rate = +best[0];
    }

    if (entries.length) {
      let wc = out.weekStart;
      if (!wc) { const dated = entries.find(e => e.date); if (dated) wc = mondayOf(dated.date); }
      if (wc && !out.weekStart) out.weekStart = wc;
      out.items = entries.map(e => ({
        date: e.lump && !e.date ? '' : e.wholeWeek && !e.lump ? '' : e.date || (wc ? addDays(wc, e.day) : ''),
        ...(e.wholeWeek && !e.lump && wc ? { week: wc } : {}),
        ...(e.lump ? { lump: true } : {}), ...(e.missing ? { missing: true } : {}),
        // Lines are in hours: a day is 8 hours and the price is per hour (a day rate / 8).
        // A fixed amount is a lump sum; missing hours are taken off at a set price per hour.
        site: e.site, label: e.label, qty: e.lump ? 1 : e.hours != null ? e.hours : e.qty * Hours.PER_DAY,
        price: e.lump ? e.amount : e.missing ? -Hours.MISSING_RATE : Hours.hourly(e.price != null ? e.price : out.rate), vat: 'none'
      }));
      if (!out.paid && entries.some(e => e.named)) {
        const adv = findAdvance(text);
        out.items.forEach(it => {
          if (!it.date || it.lump || it.missing) return;
          const dow = new Date(it.date + 'T00:00:00Z').getUTCDay();
          if (adv.dates.has(it.date) || adv.days.has(dow === 0 ? 6 : dow - 1) || /^paid\b/i.test(it.label || '')) { it.price = 0; it.label = 'Paid in advance'; it.advance = true; out.warnings.push(`${shortDay(it.date)} kept as paid in advance (£0)`); }
        });
      }
      // Dates outside the stated week are likely typos
      if (out.weekStart) out.items.forEach(it => { if (it.date && (it.date < out.weekStart || it.date > addDays(out.weekStart, 6))) out.warnings.push(`${shortDay(it.date)} is outside the week of ${shortDay(out.weekStart)}`); });
      if (!wc && entries.some(e => !e.date)) out.warnings.push('No dates or week given for some days');
      const seen = new Set();
      out.items.forEach(it => { if (!it.date || it.lump || it.missing) return; const k = it.date + it.site; if (seen.has(k)) out.warnings.push(`${shortDay(it.date)} at ${it.site} is listed twice`); seen.add(k); });
    }
    if (defaultSite) out.site = defaultSite;
    // Unclear text with a single amount and only bare dates: one line for the amount, dated by the first date
    if (out.amount && !out.paid && entries.length && !entries.some(e => e.named)) {
      const first = out.items.find(it => it.date);
      if (first && !out.date) out.date = first.date;
      if (!out.reference) out.reference = (out.items.find(it => it.site) || {}).site || '';
      out.items = [];
    }
    if (out.amount && !out.items.length && !out.reference && !defaultSite) {
      const code = lines.find((l, i) => !used.has(i) && /^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9]{2,8}$/.test(l) && !POSTCODE.test(l));
      if (code) out.reference = code.toUpperCase();
    }
    if (out.amount && !out.items.length) {
      out.items = [{ date: '', site: out.reference || defaultSite || '', label: 'Labour', qty: 1, price: out.amount, vat: 'none', lump: true }];
    }
    // Which layout the text was in: "payment" (Payee blocks, already paid), "labour" (day-by-day
    // work lines, not yet paid) or "unknown" (couldn't tell, so the UI asks whether it is paid)
    out.format = out.paid ? 'payment' : entries.some(e => e.named) ? 'labour' : 'unknown';

    // Summary for the UI
    if (out.from.name) note('Name', out.from.name + (knownSub ? ' (saved)' : ''));
    if (out.from.addr) note('Address', out.from.addr.replace(/\n/g, ', '));
    if (out.from.accName) note('Account name', out.from.accName);
    if (out.from.accNo) note('Account no.', out.from.accNo);
    if (out.from.sort) note('Sort code', out.from.sort);
    if (out.from.phone) note('Phone', out.from.phone);
    if (out.from.email) note('Email', out.from.email);
    if (out.to) note('Bill to', out.to.name);
    if (out.number) note('Reference', out.number);
    if (out.date) note('Invoice date', out.date);
    if (out.due) note('Due date', out.due);
    if (out.rate) note('Rate', '£' + out.rate);
    if (out.weekStart) note('Week', 'w/c ' + out.weekStart);
    if (out.paid) note('Paid', (out.amount ? '£' + out.amount.toFixed(2) : '') + (out.paidDate ? ' on ' + out.paidDate : ''));
    if (out.items.length) note('Lines', out.items.length + ' day' + (out.items.length > 1 ? 's' : ''));
    return out;
  }

  /*
   * Split a paste that covers several subcontractors into one text block each.
   * A block starts at a "Name:" line, a saved subcontractor's name, or a name-like
   * line after a blank/separator line. Lines before the first block (e.g. w/c, rate,
   * bill-to) are a shared header applied to every block.
   */
  function looksLikeName(l) {
    const first = l.split(',')[0].trim();
    return /^[A-Za-z][A-Za-z'.\-]+(?:\s+[A-Za-z][A-Za-z'.\-]+){1,3}$/.test(first) && !NOT_NAME.test(first) &&
      !new RegExp('\\b' + DAY + '\\b', 'i').test(first);
  }
  const WORK_LINE = /^(?:-?\d+(?:\.\d+)?\s*(?:h(?:rs?|ours?)?)?\s*[x×]\s*\S|£\s*\d[\d,.]*(?:\s*[x×]\s*\S|\s*\(.*|\s*)$)/i;
  function splitBatch(text, db) {
    const header = [], segs = [], matches = [];
    const all = text.split(/\r?\n/).map(r => r.trim());
    let cur = null, prevBlank = true;
    for (let i = 0; i < all.length; i++) {
      const l = all[i];
      if (!l || /^[-=_*#~]{3,}$/.test(l)) { prevBlank = true; continue; }
      const low = l.toLowerCase();
      // a bare name (a first name is enough) on its own line, with a work line such as "4 x 12AB (...)" straight after it
      const next = all.slice(i + 1).find(x => x);
      const bare = !/[\d():]/.test(l) && l.length <= 40 && !!next && WORK_LINE.test(next) && !WEEKDAY_LINE.test(l);
      const starts = /^(?:name|sub(?:contractor)?|worker|operative)\s*[:\-–=]/i.test(l) || /^payee\s*[:\-–=]?\s*\S/i.test(l) ||
        (db.subs || []).some(s => [s.name, ...(s.aliases || [])].some(n => n && low.startsWith(n.toLowerCase()) && !cur?.some(x => x.toLowerCase().startsWith(n.toLowerCase())))) ||
        (prevBlank && looksLikeName(l)) || bare;
      if (starts) {
        let head = l;
        if (bare) {   // Alex, Roma, Andrej ... become the saved subcontractor's full name
          const m = matchPerson(l, db.subs);
          matches.push({ written: l, ...m });
          if (m.how === 'short' || m.how === 'spelling') head = m.name;
        }
        cur = [head]; segs.push(cur);
      } else if (cur) cur.push(l); else header.push(l);
      prevBlank = false;
    }
    return { header: header.join('\n'), segments: segs.map(x => x.join('\n')), matches };
  }

  /*
   * Match a typed site reference to a saved site: exact code, an alias, the property
   * name ("5 Elm Street"), or a code one character off ("5CF" -> "5CD").
   * Returns {code, from, how} where how is '', 'alias', 'name' or 'typo'.
   */
  function lev(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  function resolveSite(raw, sites) {
    const from = String(raw || '').trim();
    if (!from) return { code: '', from, how: '' };
    const key = from.toUpperCase().replace(/\s+/g, '');
    const low = from.toLowerCase().replace(/\s+/g, ' ');
    const list = (sites || []).filter(s => s.code);
    const exact = list.find(s => s.code.toUpperCase() === key);
    if (exact) return { code: exact.code, from, how: '' };
    const alias = list.find(s => (s.aliases || []).some(a => a.toUpperCase().replace(/\s+/g, '') === key));
    if (alias) return { code: alias.code, from, how: 'alias' };
    const byName = list.find(s => s.name && (s.name.toLowerCase().replace(/\s+/g, ' ') === low || low.startsWith(s.name.toLowerCase())));
    if (byName) return { code: byName.code, from, how: 'name' };
    if (key.length >= 3) {
      const near = list.filter(s => s.code.length === key.length && lev(s.code.toUpperCase(), key) === 1);
      if (near.length === 1) return { code: near[0].code, from, how: 'typo' };
    }
    return { code: key.length <= 10 && !/\s/.test(from) ? key : from, from, how: 'unknown' };
  }


  /*
   * Roster format: weekday headings, a property code, then the people on that property that day.
   *   for the week of october 19 / Monday: / 19mr / Andrej / Sergej Gudima / 122gr / Alex ...
   * Each name under a code is one day on that property. Names are matched to saved subcontractors
   * by first name, short form or spelling (Andrej, Alex, Roma, Yuri) and reported back for checking.
   */
  const WEEKDAY_LINE = /^(mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?\s*:?$/i;
  const DAY_IDX = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: -1 };
  function looksLikeRoster(text) {
    return String(text || '').split(/\r?\n/).filter(l => WEEKDAY_LINE.test(l.trim())).length >= 2;
  }
  // Spelling-insensitive key: Andrej/Andrei, Yuri/Jurijs, Alex/Aleks all line up
  const nameKey = w => w.toLowerCase().replace(/[^a-zа-я]/g, '').replace(/y/g, 'j').replace(/j/g, 'i').replace(/x/g, 'ks').replace(/(.)\1+/g, '$1');
  function matchPerson(written, subs) {
    const q = String(written).trim().split(/\s+/).map(nameKey).filter(Boolean);
    if (!q.length) return { name: written, how: 'none' };
    const cands = [];
    (subs || []).forEach(sub => [sub.name, ...(sub.aliases || [])].forEach(label => {
      const toks = String(label).split(/\s+/).map(nameKey).filter(Boolean);
      const full = toks.join(' ') === q.join(' ');
      const hit = q.every(t => toks.some(k => k === t || (t.length >= 3 && k.startsWith(t)) || (t.length >= 5 && lev(k, t) <= 1)));
      if (full || hit) cands.push({ sub, full });
    }));
    const full = [...new Set(cands.filter(c => c.full).map(c => c.sub.name))];
    if (full.length === 1) return { name: full[0], how: written.trim() === full[0] ? 'exact' : 'spelling' };
    const names = [...new Set(cands.map(c => c.sub.name))];
    if (names.length === 1) return { name: names[0], how: 'short' };
    if (names.length > 1) return { name: String(written).trim(), how: 'ambiguous', options: names };
    return { name: String(written).trim(), how: 'new' };
  }
  // "for the week of october 19 [2026]" -> that week's Monday (a Sunday starts the week), or null
  function findWeek(text) {
    const today = new Date();
    let monday = null;
    const hm = String(text).match(new RegExp('week\\s+(?:of|commencing|starting|beginning)\\s+(?:' + MON + '\\s+(\\d{1,2})(?:st|nd|rd|th)?|(\\d{1,2})(?:st|nd|rd|th)?\\s+(' + MON + '))(?:,?\\s+(\\d{4}))?', 'i'));
    if (hm) {
      const mname = (String(text).match(new RegExp('week\\s+(?:of|commencing|starting|beginning)\\s+(' + MON + '|\\d{1,2}(?:st|nd|rd|th)?\\s+(' + MON + '))', 'i')) || [])[0] || '';
      const mi = MONTHS.indexOf((mname.match(/[a-z]{3,}/gi) || []).map(x => x.toLowerCase()).filter(x => MONTHS.includes(x.slice(0, 3)) && x.length >= 3).map(x => x.slice(0, 3))[0]);
      const day = +(hm[1] || hm[2]);
      let year = hm[4] ? +hm[4] : null;
      if (mi >= 0 && day) {
        if (!year) {   // the year nearest to today, whatever weekday the date falls on
          let best = null;
          [today.getFullYear() - 1, today.getFullYear(), today.getFullYear() + 1].forEach(y => { const t = toISO(y, mi + 1, day); if (t && (!best || Math.abs(new Date(t) - today) < Math.abs(new Date(best) - today))) best = t; });
          monday = best;
        } else monday = toISO(year, mi + 1, day);
        // a Sunday starts the week (Sunday-first weeks), any other day belongs to the week's Monday
        if (monday) monday = new Date(monday + 'T00:00:00Z').getUTCDay() === 0 ? addDays(monday, 1) : mondayOf(monday);
      }
    }
    return monday;
  }
  function parseRoster(text, db) {
    const lines = String(text).split(/\r?\n/).map(l => l.trim());
    const today = new Date();
    let monday = findWeek(text);
    if (!monday) monday = mondayOf(today.toISOString().slice(0, 10));
    const people = {}, order = [], matches = {};
    let day = null, site = '';
    for (const l of lines) {
      if (!l || /^(for\s+)?the\s+week\b|^week\s+(of|commencing)/i.test(l)) continue;
      const wd = l.match(WEEKDAY_LINE);
      if (wd) { day = DAY_IDX[wd[1].toLowerCase().slice(0, 3)]; site = ''; continue; }
      if (day === null) continue;
      const code = l.replace(/[:\s]+$/, '');
      if (/^\d{1,3}\s?[A-Za-z]{1,5}$/.test(code) || /^(maintenance|office|yard)$/i.test(code)) { site = /^\d/.test(code) ? code.replace(/\s+/g, '').toUpperCase() : code[0].toUpperCase() + code.slice(1).toLowerCase(); continue; }
      if (!site) continue;
      const nm = l.replace(/[:,;.]+$/, '');
      const key = nm.toLowerCase();
      const m = matches[key] || (matches[key] = { written: nm, ...matchPerson(nm, db && db.subs) });
      const who = people[m.name] || (people[m.name] = {}); if (!order.includes(m.name)) order.push(m.name);
      const set = who[site] || (who[site] = []);
      const iso = addDays(monday, day === -1 ? -1 : day);
      if (!set.includes(iso)) set.push(iso);
    }
    const dd = iso => iso.slice(8) + '/' + iso.slice(5, 7) + '/' + iso.slice(2, 4);
    const dn = iso => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(iso + 'T00:00:00Z').getUTCDay()];
    const mdate = new Date(monday + 'T00:00:00Z');
    const header = `For the week of ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][mdate.getUTCMonth()]} ${mdate.getUTCDate()}, ${mdate.getUTCFullYear()}:`;
    const body = order.map(name => name + '\n' + Object.entries(people[name]).map(([st, ds]) => `${ds.length} x ${st} (${ds.slice().sort().map(d => dn(d) + ' ' + dd(d)).join(', ')})`).join('\n')).join('\n\n');
    return { text: header + '\n\n' + body, monday, matches: Object.values(matches), week: `${dn(monday)} ${dd(monday)} to ${dn(addDays(monday, 4))} ${dd(addDays(monday, 4))}` };
  }

  /*
   * Past invoices: one record per line, "date  Name - Subcontractor - SITE  amount"
   * (tab separated from a spreadsheet, or plain spaces). An optional reference can be a further
   * column or a "INV-0123" style part of the description. Nothing here touches invoice numbering.
   */
  const MON = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  const LEAD_DATE = [
    /^(\d{4}-\d{2}-\d{2})/,
    /^(\d{1,2}[\/.\-]\d{1,2}[\/.\-](?:\d{4}|\d{2}))(?!\d)/,
    new RegExp('^(\\d{1,2}(?:st|nd|rd|th)?\\s+' + MON + ',?(?:\\s+\\d{4})?)', 'i'),
    new RegExp('^(' + MON + '\\s+\\d{1,2}(?:st|nd|rd|th)?,?(?:\\s+\\d{4})?)', 'i')
  ];
  const AMOUNT = /^£?\s*(\d[\d,]*(?:\.\d{1,2})?)$/;
  const REF = /^(?:ref(?:erence)?\.?\s*[:#]?\s*)?((?:inv(?:oice)?)[\s-]?\d+[A-Za-z0-9-]*|[A-Za-z]{1,5}-\d{2,}[A-Za-z0-9-]*|#\d+)$/i;
  const ROLE = /^(subcontractors?|sub|labou?r|maintenance|invoice|payment|paid)$/i;

  const ROLE_PREFIX = /^(?:subcontractors?|sub|labou?r)\s+/i;
  // "Andrei Gogoi Andrei Gogoi" (a pasted column that repeats the name) becomes "Andrei Gogoi"
  function collapseDouble(name) {
    const w = name.split(/\s+/);
    if (w.length >= 2 && w.length % 2 === 0) { const h = w.length / 2; if (w.slice(0, h).join(' ').toLowerCase() === w.slice(h).join(' ').toLowerCase()) return w.slice(0, h).join(' '); }
    return name;
  }

  // "Name - Subcontractor - SITE", "Name - Subcontractor SITE", "Name - SITE - INV-12" ...
  // nameHint is the value of a separate Subcontractor column, which wins over a name typed inside the description.
  function splitDesc(desc, nameHint) {
    const parts = desc.split(/\s+[-–—]\s+/).map(x => x.trim()).filter(Boolean);
    let name = '', ref = '', site = '';
    if (parts.length && !ROLE.test(parts[0]) && !REF.test(parts[0]) && !ROLE_PREFIX.test(parts[0])) name = collapseDouble(parts.shift());
    if (nameHint) name = nameHint;
    const rest = [];
    for (const raw of parts) {
      const part = raw.replace(ROLE_PREFIX, '').trim();
      if (!part || ROLE.test(part)) continue;
      const r = part.match(REF);
      if (r && !ref) ref = r[1].replace(/^#/, ''); else rest.push(part);
    }
    if (rest.length) site = rest[rest.length - 1];
    return { name, site, ref };
  }

  function parseRecordLine(line) {
    let dateStr = '', desc = '', amountStr = '', ref = '', nameCol = '', cells = line.split('\t').map(c => c.trim()).filter(Boolean);
    if (cells.length < 3) cells = line.split(/\s{2,}/).map(c => c.trim()).filter(Boolean);   // columns separated by runs of spaces
    if (cells.length >= 3) {
      // Spreadsheet row: the date and amount can sit anywhere, empty columns are ignored
      const di = cells.findIndex(c => c.length <= 24 && LEAD_DATE.some(rx => rx.test(c)) && parseDate(c));
      let ai = -1; cells.forEach((c, i) => { if (i !== di && AMOUNT.test(c)) ai = i; });
      if (di < 0 || ai < 0) return null;
      const rest = cells.filter((_, i) => i !== di && i !== ai);
      const isDesc = c => /\s[-–—]\s/.test(c) || /\b(?:subcontractors?|labou?r)\b/i.test(c);
      const descCell = rest.find(isDesc) || '';
      const others = rest.filter(c => c !== descCell);
      // A reference is an INV-style value or any short single token with a digit (2025-3001, OLD/77)
      const refLike = c => REF.test(c) || (/^[\w./#-]{1,30}$/.test(c) && /\d/.test(c) && !AMOUNT.test(c));
      nameCol = others.find(c => /[A-Za-z]{2}/.test(c) && !refLike(c)) || '';
      const refCell = others.find(c => c !== nameCol && refLike(c));
      ref = refCell ? (refCell.match(REF) ? refCell.match(REF)[1] : refCell).replace(/^#/, '') : '';
      desc = descCell || nameCol;
      dateStr = cells[di]; amountStr = cells[ai];
    } else {
      let lead = null;
      for (const rx of LEAD_DATE) { const m = line.match(rx); if (m) { lead = m[1]; break; } }
      if (!lead) return null;
      const rest = line.slice(lead.length).trim();
      const am = rest.match(/^(.*\S)\s+£?\s*(\d[\d,]*(?:\.\d{1,2})?)$/);
      if (!am) return null;
      dateStr = lead; desc = am[1]; amountStr = am[2];
    }
    const d = parseDate(dateStr);
    const amount = +amountStr.replace(/[£,\s]/g, '');
    if (!d || !(amount > 0) || !desc) return null;
    const x = splitDesc(desc, nameCol);
    if (!x.name || !/[A-Za-z]/.test(x.name)) return null;
    return { date: d.iso, name: x.name, site: x.site, amount, ref: ref || x.ref, hyphenated: /\s[-–—]\s/.test(desc), tabbed: cells.length >= 3 };
  }

  function parsePastRecords(text) {
    const rows = [], skipped = [];
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.trim(); if (!line) continue;
      const r = parseRecordLine(line);
      if (r) rows.push(r); else skipped.push(line);
    }
    return { rows, skipped };
  }

  // True when most lines are dated one-line records (so the text belongs in "Past invoices")
  function looksLikePast(text) {
    const { rows, skipped } = parsePastRecords(text);
    const sure = rows.filter(r => r.tabbed || r.hyphenated).length;
    return sure > 0 && sure >= (rows.length + skipped.length) * 0.6;
  }

  window.InvoiceParser = { parseRoster, looksLikeRoster, findWeek, matchPerson, parse, splitBatch, resolveSite, parsePastRecords, looksLikePast, lev, parseDate, mondayOf, addDays };
})();
