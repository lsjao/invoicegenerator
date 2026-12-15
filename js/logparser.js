/*
 * Daily-log reader. Reads the site group's weekly attendance log (WhatsApp style) and turns it into
 * hours per person, per day, per property, then compares it with the summary lines at the end of the log.
 *
 *   🎈Monday:                      weekday heading (emoji and *bold* marks are ignored)
 *   ✅19mr:                        property heading (19mr, 122gr, 64rw, Maintenance ...)
 *   - Sergej                       a name alone is a full day (8 hours)
 *   - Roma 2h                      hours worked
 *   - Uldis (window)               notes in brackets are kept as labels
 *   - Yuri -1h                     a missing hour: a full day with 1 hour taken off
 *   Sergej - 5 days                summary line: days, optional extra hours
 *   Roma 550£                      a fixed amount
 *
 * parse() returns the entries, the summary, a comparison and the text to feed the normal by-person paste.
 * Nothing here changes any data.
 */
window.LogParser = (function () {
  const P = window.InvoiceParser, H = window.Hours;
  const DAY_RX = '(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)';
  const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{FE0F}\u{200D}]/gu;
  const INVISIBLE = /[​-‏‪-‮⁠﻿]/g;
  const WA_PREFIX = /^\[?\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]m)?\]?\s*(?:[-–]\s*)?[^:]{1,40}:\s+/i;   // "[12/12/26, 10:15] Vadim: "
  const WEEKDAY = new RegExp('^' + DAY_RX + '\\b\\s*(?:[,\\-–]\\s*)?(\\d{1,2}[\\/.]\\d{1,2}(?:[\\/.]\\d{2,4})?|\\d{1,2}(?:st|nd|rd|th)?\\s+[a-z]{3,9})?\\s*:?\\s*$', 'i');
  const PROPERTY = /^(\d{1,3}\s?[a-z]{2,10}|maintenance|office|yard)\s*:?$/i;
  const BULLET = /^[-•*·–—]+\s+/;
  const SUMMARY = /^(.*?)\s*[-–:=]?\s*(\d+(?:\.\d+)?)\s*days?\b(?:\s*(?:\+|and|&)?\s*(\d+(?:\.\d+)?)\s*h(?:rs?|ours?)?\b)?\s*(.*)$/i;
  const AMOUNT = /^(.*?[A-Za-z])\s*[-–:=]?\s*(?:£\s*(\d[\d,]*(?:\.\d{1,2})?)|(\d[\d,]*(?:\.\d{1,2})?)\s*£|(\d{3,}(?:\.\d{1,2})?))\s*(?:gbp)?\s*$/i;
  // Property names written out instead of a code. Add a saved alias in Properties for anything else.
  const SITE_WORDS = { '64railway': '64RW', '64 railway': '64RW', '64rway': '64RW' };

  const clean = l => String(l).replace(INVISIBLE, '').replace(EMOJI, '').replace(/[*_~]/g, '').replace(WA_PREFIX, '').replace(/ /g, ' ').trim();
  const dayIndex = s => DAY_KEYS.indexOf(String(s).slice(0, 3).toLowerCase());
  const num = v => +String(v).replace(/,/g, '');
  const iso2dd = iso => iso.slice(8) + '/' + iso.slice(5, 7) + '/' + iso.slice(2, 4);
  const monthName = iso => MONTHS[+iso.slice(5, 7) - 1];

  // True when the text reads like the group log: weekday headings plus bullets, hours or "N days" summary lines
  function looksLikeLog(text) {
    const lines = String(text || '').split(/\r?\n/).map(clean).filter(Boolean);
    const heads = lines.filter(l => WEEKDAY.test(l)).length;
    if (heads < 2) return false;
    return lines.some(l => BULLET.test(l) || SUMMARY.test(l) || /\b\d+(?:\.\d+)?\s*h(?:rs?|ours?)?\b/i.test(l));
  }

  function resolveProperty(raw, db) {
    const key = raw.toLowerCase().replace(/[\s:]+/g, ' ').trim();
    const word = SITE_WORDS[key] || SITE_WORDS[key.replace(/\s+/g, '')];
    const r = P.resolveSite(word || raw, db.sites);
    let code = r.code;
    if (/^(maintenance|office|yard)$/i.test(raw.trim())) code = raw.trim()[0].toUpperCase() + raw.trim().slice(1).toLowerCase();
    else if (/^\d/.test(code)) code = code.replace(/\s+/g, '').toUpperCase();
    // not saved: a saved code two characters away is probably what was meant (38GR for 38WS)
    let suggest = '';
    if (r.how === 'unknown') {
      const near = (db.sites || []).filter(s => s.code && s.code.length === code.length && P.lev(s.code.toUpperCase(), code) <= 2).map(s => s.code);
      if (near.length === 1) suggest = near[0];
    }
    return { code, how: word ? 'alias' : r.how, suggest };
  }

  // "Roma 2h", "Yuri +sink 64railway", "Uldis (left 15.30)", "Andrei -1h": name, hours worked, hours missing, notes
  function personLine(body) {
    const notes = [];
    let s = body.replace(/\(([^()]*)\)/g, (_, n) => { if (n.trim()) notes.push(n.trim()); return ' '; });
    const extra = s.match(/\s\+\s*([A-Za-z][^+]*)$/);                // "+sink 64railway" is a note about extra work
    if (extra) { notes.push('+' + extra[1].trim()); s = s.slice(0, extra.index); }
    let worked = 0, missing = 0, hadHours = false;
    s = s.replace(/(?:^|\s)([+-]?)\s*(\d+(?:\.\d+)?)\s*h(?:rs?|ours?)?\b/gi, (_, sign, n) => {
      hadHours = true; if (sign === '-') missing += +n; else worked += +n; return ' ';
    });
    const name = s.replace(/[:;,.\s]+$/g, '').replace(/^[:;,.\s]+/g, '').replace(/\s{2,}/g, ' ').trim();
    return { name, worked: hadHours && worked > 0 ? worked : hadHours && missing > 0 ? H.PER_DAY : hadHours ? 0 : H.PER_DAY, missing, notes, hadHours };
  }

  function parse(text, db, opts = {}) {
    db = db || { subs: [], sites: [] };
    const out = { week: '', weekFrom: '', entries: [], summary: [], amounts: [], warnings: [], matches: [], compare: [], text: '' };
    const lines = String(text || '').split(/\r?\n/);

    // Which week: a "week of" header, a dated weekday heading, otherwise the one passed in
    let monday = P.findWeek(String(text || ''));
    if (monday) out.weekFrom = 'text';
    const matchCache = {};
    const person = written => {
      const key = written.toLowerCase();
      if (!matchCache[key]) { matchCache[key] = { written, ...P.matchPerson(written, db.subs) }; out.matches.push(matchCache[key]); }
      return matchCache[key];
    };
    const pending = [];           // entries wait until the week is known
    let day = -1, site = null, dayDate = '';

    lines.forEach((raw, idx) => {
      const original = raw.trim();
      let l = clean(raw);
      if (!l) return;
      if (/^(for\s+)?the\s+week\b|^week\s+(of|commencing|starting|beginning)\b|^w\/c\b/i.test(l)) return;
      let m;
      if ((m = l.match(WEEKDAY))) {
        day = dayIndex(m[1]); site = null; dayDate = '';
        if (m[2]) { const d = P.parseDate(m[2]); if (d) { dayDate = d.iso; if (!monday) { monday = P.mondayOf(d.iso); out.weekFrom = 'date'; } } }
        return;
      }
      const bullet = BULLET.test(l);
      const body = l.replace(BULLET, '').trim();

      // Summary line: "Sergej - 5 days", "Roma - 3 days +2h (note)"
      if ((m = body.match(SUMMARY)) && m[1] && /[A-Za-z]/.test(m[1])) {
        const notes = [...(m[4] || '').matchAll(/\(([^()]*)\)/g)].map(x => x[1].trim()).filter(Boolean);
        const rest = (m[4] || '').replace(/\(([^()]*)\)/g, '').trim();
        if (rest) notes.push(rest);
        out.summary.push({ written: m[1].replace(/[-–:=\s]+$/g, '').trim(), days: +m[2], extraHours: m[3] ? +m[3] : 0, notes, line: original });
        site = null; return;
      }
      // Fixed amount: "Roma 550£", "Oleksandr £550" (under a property heading it belongs to that property)
      if ((m = body.match(AMOUNT)) && !/\d\s*h(?:rs?|ours?)?\b/i.test(body)) {
        const amount = num(m[2] || m[3] || m[4]);
        if (amount >= 20) { out.amounts.push({ written: m[1].replace(/[-–:=\s]+$/g, '').trim(), amount, site: site ? site.code : '', day, line: original }); return; }
      }
      // Property heading
      if (!bullet && PROPERTY.test(body)) {
        const r = resolveProperty(body.replace(/:$/, '').trim(), db);
        site = { ...r, raw: body.replace(/:$/, '').trim() }; return;
      }
      // Person line (bulleted, or a bare name under a property)
      if (!bullet && !site) { out.warnings.push(`Line ${idx + 1} not understood: “${original}”`); return; }
      if (day < 0) { out.warnings.push(`“${original}” comes before any weekday heading, so it was skipped`); return; }
      if (!site) { out.warnings.push(`“${original}” has no property above it, so it was skipped`); return; }
      const pl = personLine(body);
      if (!pl.name || !/[A-Za-z]/.test(pl.name)) { out.warnings.push(`Line ${idx + 1} has no name: “${original}”`); return; }
      pending.push({ day, dayDate, site, person: pl.name, worked: pl.worked, missing: pl.missing, notes: pl.notes, line: original });
    });

    if (!monday) { monday = opts.week ? P.mondayOf(opts.week) : P.mondayOf(new Date().toISOString().slice(0, 10)); out.weekFrom = opts.week ? 'given' : 'today'; }
    if (opts.force && opts.week) { monday = P.mondayOf(opts.week); out.weekFrom = 'given'; }   // the week was set by hand
    out.week = monday;
    const dateOf = d => P.addDays(monday, d);

    // Entries: one per person, day and property (a second line for the same slot adds its hours)
    const slot = {};
    pending.forEach(p => {
      const who = person(p.person);
      const date = p.dayDate || dateOf(p.day);
      const key = [who.name.toLowerCase(), date, p.site.code].join('|');
      let e = slot[key];
      if (!e) { e = slot[key] = { person: who.name, written: p.person, day: p.day, date, site: p.site.code, siteRaw: p.site.raw, hours: 0, missing: 0, notes: [] }; out.entries.push(e); }
      e.hours += p.worked; e.missing += p.missing; p.notes.forEach(n => { if (!e.notes.includes(n)) e.notes.push(n); });
      if (p.worked === 0 && p.missing === 0) out.warnings.push(`${p.person}: “${p.line}” has no hours`);
    });

    // Property warnings: unsaved codes, and a likely typo
    const seenSite = {};
    out.entries.forEach(e => {
      if (seenSite[e.site]) return; seenSite[e.site] = true;
      const r = resolveProperty(e.siteRaw, db);
      if (r.how === 'unknown') out.warnings.push(`${e.siteRaw} is not a saved property${r.suggest ? `. Did you mean ${r.suggest}? Add ${e.siteRaw} as an alias of ${r.suggest} in Properties` : ', it will be added as new'}`);
      else if (r.how === 'typo') out.warnings.push(`${e.siteRaw} was read as ${r.code}`);
    });
    // Notes that mention extra work with no hours
    out.entries.forEach(e => e.notes.filter(n => n.startsWith('+')).forEach(n => out.warnings.push(`${e.person}: ${n} on ${DAY_NAMES[e.day] || e.date}. No hours given, so nothing was added for it`)));

    out.summary.forEach(s => { const w = person(s.written); s.person = w.name; s.hours = s.days * H.PER_DAY + s.extraHours; });
    out.amounts.forEach(a => { const w = person(a.written); a.person = w.name; });

    // Comparison per person: log against summary
    const rows = {}; const order = [];
    const row = name => rows[name] || (order.push(name), rows[name] = { person: name, logHours: 0, missing: 0, perDay: [], lump: 0, lumps: [], summaryHours: null, summaryNote: '', summaryLine: '', notes: [], summaryLump: 0 });
    out.entries.forEach(e => { const r = row(e.person); r.logHours += e.hours; r.missing += e.missing; const d = r.perDay.find(x => x.date === e.date); if (d) d.hours += e.hours; else r.perDay.push({ day: e.day, date: e.date, hours: e.hours }); });
    out.amounts.forEach(a => { const r = row(a.person); r.lump += a.amount; r.lumps.push(a); });
    out.summary.forEach(s => { const r = row(s.person); r.summaryHours = (r.summaryHours || 0) + s.hours; r.summaryLine = s.line; if (s.notes.length) r.summaryNote = s.notes.join('; '); });
    const hasSummary = out.summary.length > 0;
    out.compare = order.map(name => {
      const r = rows[name], sub = (db.subs || []).find(s => s.name === name), rate = sub && +sub.rate ? +sub.rate : 0;
      r.perDay.sort((a, b) => a.date.localeCompare(b.date));
      const part = r.perDay.filter(d => d.hours !== H.PER_DAY).map(d => `${DAY_NAMES[d.day] ? DAY_NAMES[d.day].slice(0, 3) : d.date} ${H.fmtHours(d.hours)}`);
      r.logDays = H.fmtDays(r.logHours);
      r.rate = rate;
      r.logPay = rate ? r.logHours * H.hourly(rate) - r.missing * H.MISSING_RATE + r.lump : null;
      r.summaryPay = rate && r.summaryHours != null ? r.summaryHours * H.hourly(rate) - r.missing * H.MISSING_RATE + r.lump : null;
      r.diffHours = r.summaryHours == null ? null : r.logHours - r.summaryHours;
      r.diffPay = r.logPay != null && r.summaryPay != null ? r.logPay - r.summaryPay : null;
      r.status = !hasSummary ? 'nosummary' : r.summaryHours == null ? 'logonly' : r.logHours === 0 && r.summaryHours > 0 ? 'summaryonly' : r.diffHours === 0 ? 'match' : 'differs';
      if (part.length) r.notes.push('Part days: ' + part.join(', '));
      if (r.missing) r.notes.push(`${H.fmtHours(r.missing)} missing (${H.fmtHours(r.missing)} × £${H.MISSING_RATE} off)`);
      if (r.lump) r.notes.push(`Fixed amount £${r.lump}${r.lumps.some(l => l.site) ? ' at ' + [...new Set(r.lumps.map(l => l.site).filter(Boolean))].join(', ') : ''}`);
      if (r.summaryNote) r.notes.push('Summary: ' + r.summaryNote);
      const dl = h => { const d = H.fmtDays(h); return d + (d === '1' ? ' day' : ' days'); };
      if (r.status === 'differs') r.notes.push(`Log ${dl(r.logHours)}, summary ${dl(r.summaryHours)}`);
      if (r.status === 'logonly') r.notes.push('In the log but not in the summary');
      if (r.status === 'summaryonly') r.notes.push('In the summary but not in the log');
      return r;
    });
    out.mismatches = out.compare.filter(r => r.status === 'differs' || r.status === 'logonly' || r.status === 'summaryonly').length;
    out.text = toByPersonText(out, monday);
    return out;
  }

  // The same days as the by-person paste: one line per person, day and property
  function toByPersonText(out, monday) {
    const d = new Date(monday + 'T00:00:00Z');
    const head = `For the week of ${monthName(monday)} ${d.getUTCDate()}, ${d.getUTCFullYear()}:`;
    const people = [];
    const get = name => { let p = people.find(x => x.name === name); if (!p) people.push(p = { name, lines: [] }); return p; };
    const when = iso => `${DAY_NAMES[(new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7]} ${iso2dd(iso)}`;
    const noteOf = e => (e.notes.length ? ` (${e.notes.filter(n => !n.startsWith('+')).join(', ')})` : '').replace(' ()', '');
    out.entries.forEach(e => {
      const p = get(e.person);
      if (e.hours > 0) p.lines.push(`${H.trim(e.hours)}h x ${e.site}${noteOf(e)} (${when(e.date)})`);
      if (e.missing > 0) p.lines.push(`-${H.trim(e.missing)}h x ${e.site} (${when(e.date)})`);
    });
    out.amounts.forEach(a => { const p = get(a.person); p.lines.push(`£${H.trim(a.amount)} x ${a.site || 'Fixed amount'}`); });
    return head + '\n\n' + people.map(p => p.name + '\n' + p.lines.join('\n')).join('\n\n');
  }

  return { looksLikeLog, parse };
})();
