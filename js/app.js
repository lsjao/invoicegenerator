/* Invoice Maker: state, create flow, queue, subcontractors, settings, PDF export. */
(async function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const P = window.InvoiceParser;
  const uid = () => Math.random().toString(36).slice(2, 10);
  const pad = n => String(n).padStart(2, '0');
  const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const SUN_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];   // calendars start on Sunday
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const APP_VERSION = 'v45 · 12 Nov 2026';
  const VAT_OPTIONS = [['none', 'No VAT'], ['20', '20% (Standard)'], ['5', '5% (Reduced)'], ['0', '0% (Zero rated)']];

  /* ---------- Storage ---------- */
  const SEED = {
    subs: [],
    clients: [],   // your clients, properties and subcontractors are added in the tool or imported from a setup file
    sites: [], rates: [], invoices: [], schema: Hours.SCHEMA,
    settings: { prefix: 'INV-', nextNo: 1, vat: 'none', template: 'modern', clientId: '', dlMode: 'separate' }
  };
  // Data is encrypted at rest (js/vault.js); nothing loads until the password is entered.
  // Anything loaded from storage or an imported file is cleaned first: ids become safe tokens, dates and
  // numbers are checked, text is length-capped, so a tampered file can't inject markup or break the page.
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const str = (v, n = 600) => (v == null ? '' : String(v)).slice(0, n);
  const isoOr = v => (ISO.test(v) ? v : '');
  const safeId = v => String(v ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || uid();
  const numOr = (v, d = 0) => (v !== '' && v != null && Number.isFinite(+v) ? +v : d);
  const VATS = ['none', '0', '5', '20'];
  const arr = v => (Array.isArray(v) ? v : []);
  function cleanInvoice(i, depth = 0) {
    const c = { ...i, id: safeId(i.id), src: i.legacy ? '' : str(i.src, 6000), legacy: !!i.legacy, batch: str(i.batch, 20), batchAt: str(i.batchAt, 40), template: 'modern', number: str(i.number, 40), currency: 'GBP',
      date: isoOr(i.date) || todayISO(), due: isoOr(i.due), weekStart: isoOr(i.weekStart), paidDate: isoOr(i.paidDate), paid: !!i.paid, notTax: !!i.notTax, selected: !!i.selected, archived: !!i.archived,
      createdAt: str(i.createdAt, 40), downloadedAt: i.downloadedAt ? str(i.downloadedAt, 40) : null, site: str(i.site, 20), label: str(i.label, 60), vatAll: VATS.includes(String(i.vatAll)) ? String(i.vatAll) : 'none',
      rate: i.rate === '' || i.rate == null ? '' : numOr(i.rate),
      from: { name: str(i.from?.name, 200), addr: str(i.from?.addr, 400), accName: str(i.from?.accName, 200), accNo: str(i.from?.accNo, 40), sort: str(i.from?.sort, 20) },
      to: { name: str(i.to?.name, 200), addr: str(i.to?.addr, 400) },
      items: arr(i.items).map(it => ({ ...(it.lump ? { lump: true } : {}), ...(it.advance ? { advance: true } : {}), ...(it.missing ? { missing: true } : {}), ...(ISO.test(it.week) ? { week: it.week } : {}), date: isoOr(it.date), site: str(it.site, 60), label: str(it.label, 60),
        qty: numOr(it.qty, it.lump ? 1 : Hours.PER_DAY), price: numOr(it.price), vat: VATS.includes(String(it.vat)) ? String(it.vat) : 'none' })) };
    if (depth === 0 && i.prev && typeof i.prev === 'object') c.prev = cleanInvoice(i.prev, 1);   // the version before a replace, so it can be undone
    else delete c.prev;
    return c;
  }
  function clean(d) {
    const out = { ...d };
    out.clients = arr(d.clients).map(c => ({ id: safeId(c.id), name: str(c.name, 200), addr: str(c.addr, 400) }));
    out.subs = arr(d.subs).map(x => ({ ...x, id: safeId(x.id), name: str(x.name, 200), addr: str(x.addr, 400), accName: str(x.accName, 200), accNo: str(x.accNo, 40), sort: str(x.sort, 20),
      rate: x.rate === '' || x.rate == null ? '' : numOr(x.rate), vat: VATS.includes(String(x.vat)) ? String(x.vat) : '', aliases: arr(x.aliases).map(a => str(a, 200)),
      phone: str(x.phone, 60), email: str(x.email, 200), notes: str(x.notes, 1000) }));
    out.sites = arr(d.sites).map(x => ({ code: str(x.code, 20), name: str(x.name, 200), area: str(x.area, 100), postcode: str(x.postcode, 20), aliases: arr(x.aliases).map(a => str(a, 100)), notes: str(x.notes, 2000),
      ...(x.geoMiss ? { geoMiss: str(x.geoMiss, 20) } : {}), ...(x.lat !== '' && x.lat != null && Number.isFinite(+x.lat) && Math.abs(+x.lat) <= 90 && x.lng !== '' && x.lng != null && Number.isFinite(+x.lng) && Math.abs(+x.lng) <= 180 ? { lat: +x.lat, lng: +x.lng, geoPc: str(x.geoPc, 20) } : {}) }));
    out.rates = arr(d.rates).map(r => numOr(r, NaN)).filter(Number.isFinite);
    out.invoices = arr(d.invoices).map(i => cleanInvoice(i));
    const st = d.settings || {};
    out.settings = { ...st, prefix: str(st.prefix ?? 'INV-', 20), nextNo: Math.max(1, Math.floor(numOr(st.nextNo, 1))), vat: VATS.includes(String(st.vat)) ? String(st.vat) : 'none', template: 'modern',
      clientId: st.clientId ? safeId(st.clientId) : '', dlMode: st.dlMode === 'zip' ? 'zip' : 'separate', qStatus: ['all', 'paid', 'unpaid'].includes(st.qStatus) ? st.qStatus : 'all',
      autoLock: [0, 5, 15, 30, 60].includes(+st.autoLock) ? +st.autoLock : 15, sitesSeeded: !!st.sitesSeeded,
      sharedToken: str(st.sharedToken, 200).replace(/[^A-Za-z0-9_-]/g, '') };
    return out;
  }
  // Older data (days) is converted to hours first, so every amount stays exactly the same; then it is cleaned
  const normalize = v => clean(v ? { ...SEED, ...Hours.migrateDb(v), settings: { ...SEED.settings, ...v.settings }, schema: Hours.SCHEMA } : JSON.parse(JSON.stringify(SEED)));
  const db = normalize(await window.Vault.open());
  db.settings.template = 'modern';
  if (!db.settings.autoLock && db.settings.autoLock !== 0) db.settings.autoLock = 15;
  document.body.classList.add('unlocked');
  document.querySelector('.brand').title = 'Invoice Maker ' + APP_VERSION;
  let saveTimer;
  // Every save also refreshes the auto-save file (if one is set up): it holds the same encrypted setup data
  const fileText = () => window.Vault.exportBackup(db);
  const autoFile = () => window.AutoFile && window.AutoFile.schedule(fileText);
  function save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { window.Vault.save(db); autoFile(); redrawViews(); }, 150); }
  function saveNow() { clearTimeout(saveTimer); window.Vault.save(db); autoFile(); redrawViews(); }
  // Whatever data tab is open is redrawn after every save, so it never shows stale numbers
  function redrawViews() {
    const v = ((document.querySelector('.view:not([hidden])') || {}).dataset || {}).view;
    if (v === 'sheet' && window.Sheet) window.Sheet.render();
    else if (v === 'props' && window.Properties && !document.activeElement.closest('#propDetail')) window.Properties.render();
    else if (v === 'timesheet' && window.Timesheet) window.Timesheet.render();
    else if (v === 'pay' && window.Pay) window.Pay.render();
    else if (v === 'home' && window.Home) window.Home.render();
    else if (v === 'dash' && window.Dashboard) window.Dashboard.render();
    else if (v === 'queue') renderQueue();
  }

  /* ---------- Helpers shared with templates ---------- */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => { const v = Math.round((+n || 0) * 100) / 100, t = Math.abs(v).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); return v < 0 ? `(${t})` : t; };   // negatives in brackets
  const gbp = n => (+n < 0 ? `(£${money(-n)})` : `£${money(n)}`);   // accounting notation: negatives in brackets

  const num = n => (+n || 0).toFixed(2);
  const parseISO = iso => { const [y, m, d] = iso.split('-').map(Number); return { y, m, d }; };
  const longDate = iso => { if (!iso) return ''; const { y, m, d } = parseISO(iso); return `${d} ${MONTHS[m - 1]} ${y}`; };
  const shortDate = iso => { const { y, m, d } = parseISO(iso); return `${pad(d)}/${pad(m)}/${String(y).slice(2)}`; };
  const weekdayName = iso => DAY_NAMES[(new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7];
  // A line is either one day (date) or a whole week with no daily breakdown (week = that Monday)
  const lineDesc = it => [it.label || 'Labour', it.site,
    it.date ? weekdayName(it.date) : it.week ? `Week ${shortDate(it.week)} – ${shortDate(P.addDays(it.week, 6))}` : '',
    it.date && shortDate(it.date)].filter(Boolean).join(' - ');
  const vatLabel = v => (v === 'none' || v == null || v === '' ? 'No VAT' : v + '%');
  const lines = s => esc(s).replace(/\n/g, '<br>');
  function totals(inv) {
    let sub = 0; const byRate = {};
    for (const it of inv.items) {
      const a = (+it.qty || 0) * (+it.price || 0); sub += a;
      if (it.vat !== 'none' && +it.vat > 0) byRate[it.vat] = (byRate[it.vat] || 0) + a * (+it.vat) / 100;
    }
    const vat = Object.entries(byRate).map(([rate, amount]) => ({ rate, amount }));
    return { sub, vat, vatTotal: vat.reduce((s, v) => s + v.amount, 0), total: sub + vat.reduce((s, v) => s + v.amount, 0) };
  }
  const H = { esc, money, num, longDate, lineDesc, totals, lines, vatLabel };
  window.IM = { db, H, save, P, weekdayName, shortDate, esc, money, gbp, pl };

  function ask(message, okLabel = 'OK') {
    const d = $('#askDialog');
    d.returnValue = ''; $('#askText').textContent = message; $('#askOk').textContent = okLabel;
    d.showModal();
    return new Promise(res => { d.onclose = () => res(d.returnValue === 'ok'); });
  }
  // Non-default dialog buttons close with their own value, so Enter always means the primary action
  document.addEventListener('click', e => { const c = e.target.closest('[data-close]'); if (c) c.closest('dialog').close(c.dataset.close); });
  function askPassword(message) {
    const d = $('#pwDialog');
    d.returnValue = ''; $('#pwText').textContent = message; $('#pwInput').value = '';
    d.showModal(); setTimeout(() => $('#pwInput').focus(), 30);
    return new Promise(res => { d.onclose = () => res(d.returnValue === 'ok' ? $('#pwInput').value : null); });
  }
  function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(() => (t.hidden = true), ms); }
  const get = (o, k) => k.split('.').reduce((a, p) => (a ? a[p] : undefined), o);
  const set = (o, k, v) => { const ps = k.split('.'); const last = ps.pop(); ps.reduce((a, p) => (a[p] ??= {}), o)[last] = v; };
  const findSub = name => {
    const n = String(name || '').trim().toLowerCase();
    return n ? db.subs.find(s => s.name.trim().toLowerCase() === n) || db.subs.find(s => (s.aliases || []).some(a => a.trim().toLowerCase() === n)) : undefined;
  };
  // Names and property codes resolve through saved aliases, so a spelling saved as "also known as" counts as the same person or property everywhere (dashboard, timesheet, duplicates).
  const canonSub = n => { const x = findSub(n); return x ? x.name : String(n || '').trim(); };
  const sameCode = (a, b) => String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();
  const siteRecord = c => (String(c || '').trim() ? db.sites.find(x => x.code && (sameCode(x.code, c) || arr(x.aliases).some(al => sameCode(al, c)))) : null);
  const canonSite = c => { const x = siteRecord(c); return x ? x.code : String(c || '').trim(); };
  const siteKnown = c => !!siteRecord(c);
  const blankSub = name => ({ id: uid(), name, addr: '', accName: name, accNo: '', sort: '', rate: '', vat: '', aliases: [], phone: '', email: '', notes: '' });
  window.IM.canonSub = canonSub; window.IM.canonSite = canonSite;
  const fmtSort = s => { const d = String(s || '').replace(/\D/g, ''); return d.length === 6 ? d.replace(/(\d\d)(\d\d)(\d\d)/, '$1-$2-$3') : s; };
  // Calendars run Sunday to Saturday. A week is stored as the Monday that follows its Sunday (weekStart),
  // which is also the key for whole-week lines, so existing data keeps working.
  const sundayOn = iso => P.addDays(iso, -new Date(iso + 'T00:00:00Z').getUTCDay());
  const weekKey = iso => P.addDays(sundayOn(iso), 1);
  const pickSun = ws => P.addDays(P.mondayOf(ws), -1);
  const lastMonday = () => P.addDays(weekKey(todayISO()), -7);
  const vatOptionsHtml = sel => VAT_OPTIONS.map(([v, l]) => `<option value="${v}"${String(sel) === v ? ' selected' : ''}>${l}</option>`).join('');

  /* ---------- Numbering ---------- */
  // One invoice number sequence for everyone, whoever the subcontractor is
  const numPart = n => +(String(n || '').match(/(\d+)\s*$/) || [])[1] || 0;
  // Never below the stored counter or the highest number already used by a real invoice, so a number is never handed out twice
  function nextFree() { return Math.max(+db.settings.nextNo || 1, ...db.invoices.filter(i => !i.legacy).map(i => numPart(i.number) + 1)); }
  function numberFor() { return db.settings.prefix + pad4(nextFree()); }
  const numberTaken = (num, skipId) => !!num && db.invoices.some(i => !i.legacy && i.id !== skipId && i.number === num);
  const pad4 = n => String(n).padStart(4, '0');
  function bumpNumber(inv, sub) {
    const n = +(String(inv.number).match(/(\d+)\s*$/) || [])[1];
    if (!n) return;
    db.settings.nextNo = Math.max(+db.settings.nextNo || 1, n + 1);
  }

  /* ---------- Current invoice ---------- */
  function blankInvoice(keep = {}) {
    const client = db.clients.find(c => c.id === db.settings.clientId) || db.clients[0] || { name: '', addr: '' };
    return {
      id: uid(), template: 'modern', number: numberFor(null), date: todayISO(), due: '',
      weekStart: keep.weekStart || lastMonday(), site: keep.site || '', rate: '', label: 'Labour', vatAll: db.settings.vat,
      from: { name: '', addr: '', accName: '', accNo: '', sort: '' },
      to: keep.to || { name: client.name, addr: client.addr },
      items: [], notTax: false, currency: 'GBP'
    };
  }
  let cur = blankInvoice();
  let editingId = null;
  let numberTouched = false;
  let dayPicks = [false, true, true, true, true, true, false];   // Sun..Sat: Monday to Friday on

  function applySub(sub, inv = cur) {
    if (!sub) return;
    Object.assign(inv.from, { name: sub.name, addr: sub.addr || '', accName: sub.accName || sub.name, accNo: sub.accNo || '', sort: sub.sort || '' });
    if (sub.rate) { inv.rate = sub.rate; inv.items.forEach(it => { if (!+it.price && !isFree(it)) it.price = Hours.hourly(sub.rate); }); }
    if (sub.vat) { inv.vatAll = sub.vat; inv.items.forEach(it => (it.vat = sub.vat)); }
    if (inv !== cur || (!numberTouched && !editingId)) inv.number = numberFor(sub);
  }

  /* ---------- Tabs & steps ---------- */
  let currentTab = 'create';
  // Page title and one plain line under it, per view
  const PAGES = {
    home: ['Friday', ''],
    create: ['Week', 'Paste the site log, check it against the summary, then make the invoices'],
    queue: ['Invoices', 'Everything made so far: download, mark paid or fix'],
    pay: ['Pay', 'What is paid at the end of Friday'],
    subs: ['People', 'Subcontractors, their rates and bank details'],
    props: ['Properties', 'Where the work happens, and what it costs'],
    sheet: ['Weekly sheet', 'Who worked where, each day, with the invoice for each row'],
    timesheet: ['Timesheet', 'Days worked by each person'],
    dash: ['Dashboard', 'Spend, days and payments over time'],
    settings: ['Settings', 'Clients, rates, numbering, password and backup']
  };
  function closeMenu() { $('#rail').classList.remove('open'); document.body.classList.remove('nav-open'); $('#menuBtn').setAttribute('aria-expanded', 'false'); }
  $('#menuBtn').addEventListener('click', () => { const on = $('#rail').classList.toggle('open'); document.body.classList.toggle('nav-open', on); $('#menuBtn').setAttribute('aria-expanded', on); });
  document.addEventListener('click', e => { if (e.target === document.body && document.body.classList.contains('nav-open')) closeMenu(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
  function showTab(name) {
    currentTab = name;
    $$('.rail .tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name || (b.dataset.also || '').split(' ').includes(name)));
    $$('.tab-link').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    const pg = PAGES[name]; if (pg) { $('#pageTitle').textContent = pg[0]; $('#pageSub').textContent = pg[1]; $('#mbarTitle').textContent = pg[0]; document.title = pg[0] + ' · Invoice Maker'; }
    closeMenu();
    $$('.view').forEach(v => (v.hidden = v.dataset.view !== name));
    if (name === 'queue') renderQueue();
    if (name === 'subs') renderSubs();
    if (name === 'settings') renderSettings();
    if (name === 'dash') window.Dashboard && window.Dashboard.render();
    if (name === 'props') { autoAddSites(); renderUnsaved(); window.Properties && window.Properties.render(); }
    if (name === 'sheet') window.Sheet && window.Sheet.render();
    if (name === 'pay') window.Pay && window.Pay.render();
    if (name === 'home') window.Home && window.Home.show();
    if (name === 'timesheet') window.Timesheet && window.Timesheet.render();
    if (name === 'create') { renderPreview(); window.SharedAdmin && window.SharedAdmin.refreshBar(); }
    try { sessionStorage.setItem('im.tab', name); } catch (e) {}
  }
  $$('.tab, .tab-link').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));

  function showStep(name) {
    $$('.step').forEach(b => b.classList.toggle('active', b.dataset.step === name));
    $$('[data-panel]').forEach(p => (p.hidden = p.dataset.panel !== name));
    if (name === 'finish') renderChecklist();
    renderPreview();
  }
  $$('.step').forEach(b => b.addEventListener('click', () => showStep(b.dataset.step)));
  document.addEventListener('click', e => { const g = e.target.closest('[data-gostep]'); if (g) showStep(g.dataset.gostep); });

  function setMode(m) {
    $$('.mode[data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
    $$('[data-modebody]').forEach(b => (b.hidden = b.dataset.modebody !== m));
    $('[data-view="create"]').classList.toggle('past-mode', m === 'past');
    $('[data-view="create"]').classList.toggle('form-mode', m === 'form');
    if (m === 'form' && typeof updateBackToPaste === 'function') updateBackToPaste();
    if (m === 'past') renderPastUndo();
    renderPreview();
  }
  $$('.mode[data-mode]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));

  /* ---------- Form ---------- */
  function fillSelects() {
    $('#clientSelect').innerHTML = '<option value="">— New / custom —</option>' + db.clients.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    const match = db.clients.find(c => c.name === cur.to.name);
    $('#clientSelect').value = match ? match.id : '';
    $('#subSelect').innerHTML = '<option value="">— New subcontractor —</option>' + db.subs.slice().sort((a, b) => a.name.localeCompare(b.name)).map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    const sm = findSub(cur.from.name); $('#subSelect').value = sm ? sm.id : '';
    const pc = $('#pastClient'); if (pc) { const keep = pc.value; pc.innerHTML = db.clients.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('') || '<option value="">(no client saved)</option>'; pc.value = db.clients.some(c => c.id === keep) ? keep : (db.clients.find(c => c.id === db.settings.clientId) || db.clients[0] || {}).id || ''; }
    $('#dl-subs').innerHTML = db.subs.map(s => `<option value="${esc(s.name)}">`).join('');
    $('#dl-sites').innerHTML = db.sites.map(s => `<option value="${esc(s.code)}">${esc(s.name || '')}</option>`).join('');
    $('#dl-rates').innerHTML = db.rates.map(r => `<option value="${r}">`).join('');
    $$('.vat-options').forEach(sel => { if (!sel.options.length) sel.innerHTML = vatOptionsHtml('none'); });
  }

  function fillForm() {
    $$('[data-k]').forEach(el => {
      const v = get(cur, el.dataset.k);
      if (el.type === 'checkbox') el.checked = !!v; else if (document.activeElement !== el) el.value = v ?? '';
    });
    $('#vatAll').value = cur.vatAll || 'none';
    fillSelects();
    renderDayPicks();
    renderItems();
  }

  $$('[data-k]').forEach(el => {
    const handler = () => {
      const k = el.dataset.k;
      let v = el.type === 'checkbox' ? el.checked : el.value;
      set(cur, k, v);
      if (k === 'number') numberTouched = true;
      if (k === 'paid' && v && !cur.paidDate) { cur.paidDate = cur.date; fillForm(); }
      if (k === 'from.name') {
        const s = findSub(v);
        if (s && el._lastApplied !== s.id) { el._lastApplied = s.id; applySub(s); fillForm(); }
        $('#subSelect').value = s ? s.id : '';
      }
      if (k === 'rate') cur.items.forEach(it => { if (!it._priceSet && !Hours.isMoney(it)) it.price = Hours.hourly(v); });
      if (k === 'rate') renderItems();
      onChange();
    };
    el.addEventListener('input', handler);
    if (el.dataset.k === 'from.sort') el.addEventListener('blur', () => { cur.from.sort = el.value = fmtSort(el.value); onChange(); });
  });

  $('#subSelect').addEventListener('change', e => {
    const s = db.subs.find(x => x.id === e.target.value);
    if (s) applySub(s); else { cur.from = { name: '', addr: '', accName: '', accNo: '', sort: '' }; if (!numberTouched && !editingId) cur.number = numberFor(null); }
    fillForm(); onChange();
  });
  $('#clientSelect').addEventListener('change', e => {
    const c = db.clients.find(x => x.id === e.target.value);
    cur.to = c ? { name: c.name, addr: c.addr } : { name: '', addr: '' };
    fillForm(); onChange();
  });
  $('#vatAll').addEventListener('change', e => { cur.vatAll = e.target.value; cur.items.forEach(it => (it.vat = cur.vatAll)); renderItems(); onChange(); });

  function weekLabel(ws) {
    const sun = pickSun(ws), we = P.addDays(sun, 6), a = parseISO(sun), b = parseISO(we);
    const title = a.m === b.m ? `${a.d} – ${b.d} ${MONTHS[b.m - 1]} ${b.y}` : `${a.d} ${MONTHS[a.m - 1]} – ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
    const diff = Math.round((new Date(sun) - new Date(sundayOn(todayISO()))) / 604800000);
    const sub = diff === 0 ? 'This week' : diff === -1 ? 'Last week' : diff === 1 ? 'Next week' : diff < 0 ? `${-diff} weeks ago` : `In ${diff} weeks`;
    return { title, sub };
  }
  function renderDayPicks() {
    if (!cur.weekStart) cur.weekStart = lastMonday();
    const ws = pickSun(cur.weekStart), today = todayISO();
    const l = weekLabel(cur.weekStart);
    $('#wkTitle').textContent = l.title; $('#wkSub').textContent = l.sub;
    const has = new Set(cur.items.map(i => i.date));
    $('#dayPicks').innerHTML = SUN_NAMES.map((d, i) => {
      const date = P.addDays(ws, i);
      return `<label class="daycell${date === today ? ' today' : ''}${has.has(date) ? ' has' : ''}" title="${has.has(date) ? 'Already has a line' : ''}"><input type="checkbox" data-day="${i}"${dayPicks[i] ? ' checked' : ''}><span><small>${d.slice(0, 3)}</small><b>${+date.slice(8)}</b></span></label>`;
    }).join('');
  }
  $('#dayPicks').addEventListener('change', e => { const i = e.target.dataset.day; if (i != null) dayPicks[i] = e.target.checked; });
  const moveWeek = n => { cur.weekStart = n === 0 ? weekKey(todayISO()) : P.addDays(cur.weekStart || lastMonday(), 7 * n); renderDayPicks(); onChange(); };
  $('#wkPrev').addEventListener('click', () => moveWeek(-1));
  $('#wkNext').addEventListener('click', () => moveWeek(1));
  $('#wkThis').addEventListener('click', () => moveWeek(0));

  $('#addDays').addEventListener('click', () => {
    if (!cur.weekStart) return toast('Pick the week commencing date first');
    const picked = dayPicks.map((on, i) => (on ? i : -1)).filter(i => i >= 0);
    if (!picked.length) return toast('Select at least one day');
    for (const i of picked) cur.items.push({ date: P.addDays(pickSun(cur.weekStart), i), site: (cur.site || '').toUpperCase(), label: cur.label || 'Labour', qty: Hours.PER_DAY, price: Hours.hourly(cur.rate), vat: cur.vatAll || 'none' });
    cur.items.sort((a, b) => (a.date || '9').localeCompare(b.date || '9'));
    renderItems(); renderDayPicks(); onChange();
  });
  $('#addLine').addEventListener('click', () => { cur.items.push({ date: '', site: '', label: 'Labour', qty: Hours.PER_DAY, price: Hours.hourly(cur.rate), vat: cur.vatAll || 'none' }); renderItems(); onChange(); });
  // Hours taken off for time not worked: money only, £20 per missing hour
  $('#addMissing').addEventListener('click', () => { cur.items.push({ date: '', site: (cur.site || '').toUpperCase(), label: 'Missing hours', qty: 1, price: -Hours.MISSING_RATE, vat: cur.vatAll || 'none', missing: true }); renderItems(); onChange(); });

  function renderItems() {
    $('#itemsBody').innerHTML = cur.items.map((it, i) => `
      <tr data-i="${i}">
        <td class="w-date"><input type="date" data-f="date" value="${esc(it.date)}"></td>
        <td><input data-f="site" value="${esc(it.site)}" list="dl-sites" size="6"></td>
        <td><input data-f="label" value="${esc(it.label)}" size="8"></td>
        <td class="w-num"><input type="number" step="any" min="0" data-f="qty" value="${esc(it.qty)}" title="${it.lump ? 'Lump sum' : 'Hours (8 hours = 1 day)'}"></td>
        <td class="w-num"><input type="number" step="any" data-f="price" value="${esc(it.price)}" title="${it.lump ? 'Amount' : 'Price per hour'}"></td>
        <td><select data-f="vat">${vatOptionsHtml(it.vat || 'none').replace(/ \(.*?\)/g, '')}</select></td>
        <td class="amt">${money(it.qty * it.price)}</td>
        <td><button class="x" data-del="${i}" title="Remove">×</button></td>
      </tr>`).join('') || '<tr><td colspan="8" class="muted small" style="padding:10px 4px">No lines yet. Pick days above and click “Add selected days”.</td></tr>';
    updateFormTotal();
  }
  // Hours and days on the invoice, shown under the lines: "21h = 2.625 days"
  function hoursSummary(inv) {
    const h = inv.items.reduce((s, it) => s + Hours.hoursOf(it), 0), miss = inv.items.filter(it => it.missing).reduce((s, it) => s + (+it.qty || 0), 0);
    return h || miss ? `${Hours.fmtHours(h)} worked = ${Hours.fmtDays(h)} day${Hours.fmtDays(h) === '1' ? '' : 's'}${miss ? ` · ${Hours.fmtHours(miss)} missing` : ''}` : '';
  }
  function updateFormTotal() {
    const t = totals(cur);
    const hs = hoursSummary(cur);
    $('#formTotal').textContent = cur.items.length ? `${hs ? hs + '  ·  ' : ''}Subtotal ${gbp(t.sub)}${t.vatTotal ? `  ·  VAT ${gbp(t.vatTotal)}` : ''}  ·  Total ${gbp(t.total)}` : '';
  }
  $('#itemsBody').addEventListener('input', e => {
    const tr = e.target.closest('tr'); const f = e.target.dataset.f; if (!tr || !f) return;
    const it = cur.items[tr.dataset.i];
    it[f] = ['qty', 'price'].includes(f) ? +e.target.value : (f === 'site' ? e.target.value.toUpperCase() : e.target.value);
    if (f === 'price') it._priceSet = true;
    tr.querySelector('.amt').textContent = money(it.qty * it.price);
    updateFormTotal(); onChange();
  });
  $('#itemsBody').addEventListener('change', e => { if (e.target.dataset.f === 'vat') { cur.items[e.target.closest('tr').dataset.i].vat = e.target.value; updateFormTotal(); onChange(); } });
  $('#itemsBody').addEventListener('click', e => { const d = e.target.dataset.del; if (d != null) { cur.items.splice(+d, 1); renderItems(); onChange(); } });

  $('#newInvoice').addEventListener('click', () => {
    if (cur.items.length) return ask('Start a new blank invoice? Unsaved changes will be lost.', 'Start new').then(ok => ok && resetCurrent());
    resetCurrent();
  });
  function resetCurrent() {
    cur = blankInvoice({ weekStart: cur.weekStart, to: cur.to, template: cur.template });
    editingId = null; numberTouched = false;
    $$('[data-k="from.name"]').forEach(el => (el._lastApplied = null));
    fillForm(); onChange(); showStep('details');
  }

  // Full-width editing: hide the preview so the lines table gets the whole screen
  $('#wideToggle').addEventListener('click', () => {
    const v = $('[data-view="create"]'), on = v.classList.toggle('wide-edit');
    $('#wideToggle').textContent = on ? 'Show preview' : 'Full width';
    $('#wideToggle').setAttribute('aria-pressed', on);
    renderPreview();
  });

  /* ---------- Paste extraction ---------- */
  // Fill an invoice object from a parse result. Returns the matched saved subcontractor, if any.
  // A person's details and rate are also found in their most recent invoice, so a saved record that is blank
  // (or a name written in a different order) never asks for them again.
  const sameWords = (a, b) => { const k = n => String(n).toLowerCase().replace(/[^a-z\u0400-\u04ff ]/g, '').split(/\s+/).filter(Boolean).sort().join(' '); return k(a) && k(a) === k(b); };
  function fillFromHistory(inv) {
    const nm = inv.from.name; if (!nm) return;
    const past = db.invoices.filter(i => !i.legacy && i.id !== inv.id && sameWords(i.from.name, nm)).sort((x, y) => String(y.date).localeCompare(String(x.date)));
    if (!past.length) return;
    const last = past[0];
    for (const k of ['addr', 'accName', 'accNo', 'sort', 'phone', 'email']) if (!inv.from[k] && last.from[k]) inv.from[k] = last.from[k];
    if (!+inv.rate) {
      const prices = last.items.filter(i => !i.lump && +i.price > 0).map(i => Hours.dayRate(i.price)), freq = {}; prices.forEach(v => (freq[v] = (freq[v] || 0) + 1));   // line prices are per hour, rates per day
      const top = Object.entries(freq).sort((x, y) => y[1] - x[1])[0];
      if (top) { inv.rate = +top[0]; inv.items.forEach(it => { if (!+it.price && !isFree(it)) it.price = Hours.hourly(inv.rate); }); }
    }
  }
  function applyParse(inv, r) {
    const sub = findSub(r.from.name);
    if (sub) applySub(sub, inv);
    Object.entries(r.from).forEach(([k, v]) => { if (v) inv.from[k] = v; });
    if (!inv.from.accName && inv.from.name) inv.from.accName = inv.from.name;
    if (r.to) inv.to = { name: r.to.name, addr: r.to.addr || (db.clients.find(c => c.name === r.to.name) || {}).addr || '' };
    if (r.number) inv.number = r.number;
    if (r.date) inv.date = r.date;
    if (r.due) inv.due = r.due;
    if (r.weekStart) inv.weekStart = r.weekStart;
    if (r.rate) inv.rate = r.rate;
    fillFromHistory(inv);
    if (r.site) inv.site = r.site;
    inv._format = r.format;
    inv._warn = r.warnings || [];
    if (r.paid) { inv.paid = true; inv.paidDate = r.paidDate || r.date || inv.date; }
    if (r.items.length) {
      const vat = (sub && sub.vat) || inv.vatAll || 'none';
      inv._fixes = [];
      inv.items = r.items.map(it => {
        const res = P.resolveSite(it.site, db.sites);
        if (res.how && it.site) inv._fixes.push(res);
        return { ...it, site: res.code, price: it.price || (it.advance ? 0 : Hours.hourly(inv.rate)), vat };
      });
    }
    return sub;
  }
  // Chips describing site codes that were corrected or not recognised
  const warnChips = inv => (inv._warn || []).map(w => `<span class="chip warn" title="Check this before queueing">${esc(w)}</span>`).join('');
  function fixChips(inv) {
    const seen = new Set();
    return (inv._fixes || []).filter(f => { const k = f.from + f.code; if (seen.has(k)) return false; seen.add(k); return true; }).map(f =>
      f.how === 'unknown' ? `<span class="chip miss" title="Not a saved site. Add it in Settings → Properties / sites.">Unknown site ${esc(f.from)}</span>`
        : `<span class="chip fix" title="Corrected automatically">${esc(f.from)} → ${esc(f.code)}</span>`).join('');
  }
  // "Already paid" control: preset from the detected format, highlighted when the format was unclear
  function paidControl(inv, attr) {
    const ask = inv._format === 'unknown';
    return `<div class="paid-q${ask ? ' ask' : ''}">
      <label class="check"><input type="checkbox" ${attr}${inv.paid ? ' checked' : ''}> ${ask ? 'Already paid? Couldn’t tell from the text' : 'Already paid'}</label>
      ${inv.paid ? `<label class="paid-on">on <input type="date" ${attr}date value="${esc(inv.paidDate || '')}"></label>` : ''}</div>`;
  }
  const formatPill = inv => inv._format === 'payment' ? '<span class="pill paid">Payment</span>' : inv._format === 'labour' ? '<span class="pill">Work days</span>' : '<span class="pill warnp">Format unclear</span>';
  function setPaid(inv, on) { inv.paid = on; if (on && !inv.paidDate) inv.paidDate = inv.date; }
  function missingFor(inv) {
    const need = [['Name', inv.from.name], ['Account no.', inv.from.accNo], ['Sort code', inv.from.sort], ['Address', inv.from.addr], ['Work lines', inv.items.length], ['Rate', inv.items.length && inv.items.every(i => +i.price)]];
    return need.filter(n => !n[1]).map(n => n[0]);
  }

  let batch = [], selBatch = -1;
  // fromLog: the by-person text made from a checked daily log (skips the log check and roster detection)
  function extract(fromLog) {
    const logged = typeof fromLog === 'string';
    let text = (logged ? fromLog : $('#pasteBox').value).trim();
    if (!text) return toast('Paste some details first');
    if (!logged) rosterNote = '';
    if (!logged && window.LogParser && window.LogParser.looksLikeLog(text)) return showLogCheck(text);   // the group's daily log: check it against its summary first
    if (!logged && P.looksLikeRoster(text)) {   // weekday headings with a property code and a list of first names under each
      const ro = P.parseRoster(text, db);
      text = ro.text;
      rosterNote = matchNote(ro.matches, `Read as a daily roster for ${ro.week}.`);
    }
    const { header, segments, matches } = P.splitBatch(text, db);
    if (!rosterNote && matches.some(m => m.how !== 'exact')) rosterNote = matchNote(matches, 'Short names matched to your saved subcontractors.');
    if (segments.length > 1) return extractBatch(header, segments);

    if (P.looksLikePast(text)) {   // dated one-line records belong in Past invoices, not new numbered invoices
      setMode('past'); $('#pastBox').value = text; previewPast();
      return toast('That looks like past invoices, so it is in Past invoices. Nothing has been added yet.', 6000);
    }
    batch = []; selBatch = -1;
    if (segments.length === 1 && matches.some(m => m.how === 'short' || m.how === 'spelling')) text = (header ? header + '\n' : '') + segments[0];   // use the saved full name
    const r = P.parse(text, db);
    applyParse(cur, r);
    cur.src = text; farWarn(cur);
    if (r.number) numberTouched = true;
    fillForm(); onChange();
    const missing = missingFor(cur);
    const box = $('#extractResult');
    box.hidden = false;
    box.innerHTML = `${rosterNote}
      <div class="small muted">Found</div>
      <div class="chips">${r.found.map(f => `<span class="chip"><b>${esc(f.label)}:</b> ${esc(f.value)}</span>`).join('') || '<span class="muted small">Nothing recognised</span>'}</div>
      <div class="row gap" style="margin:4px 0">${formatPill(cur)}</div>
      ${paidControl(cur, 'data-spaid')}
      ${(cur._warn || []).length ? `<div class="small muted">Check</div><div class="chips">${warnChips(cur)}</div>` : ''}
      ${(cur._fixes || []).length ? `<div class="small muted">Site references</div><div class="chips">${fixChips(cur)}</div>` : ''}
      ${missing.length ? `<div class="small muted">Missing</div><div class="chips">${missing.map(m => `<span class="chip miss">${m}</span>`).join('')}</div>` : ''}
      <div class="row gap" style="margin-top:8px">
        <button class="btn small" id="reviewForm">Review in form</button>
        <button class="btn small primary" data-gostep="finish">Looks good → review</button>
      </div>`;
    $('#reviewForm').onclick = () => setMode('form');
  }

  // Several subcontractors in one paste: one invoice each
  /* Days already invoiced: dated lines that already sit on another numbered invoice for the same subcontractor */
  function overlapsFor(inv, skipId) {
    const nm = canonSub(inv.from.name).toLowerCase(), dated = inv.items.filter(it => it.date), out = [];
    if (!nm || !dated.length) return out;
    db.invoices.forEach(ex => {
      if (ex.id === skipId || ex.legacy || canonSub(ex.from.name).toLowerCase() !== nm) return;
      const hit = dated.filter(it => ex.items.some(x => x.date === it.date));
      if (hit.length) out.push({ inv: ex, dates: hit.map(it => it.date), all: hit.length === dated.length });
    });
    return out;
  }
  const ovDates = ov => new Set(ov.flatMap(o => o.dates));
  const hasNewDays = (inv, ov) => inv.items.some(it => !it.date || !ovDates(ov).has(it.date));
  const ovText = o => `${esc(o.inv.number)} already has ${o.dates.map(shortDate).join(', ')}`;

  // Give every auto-numbered invoice in the batch its own number, counting on from the highest one in use
  function renumberBatch() {
    let n = nextFree();
    batch.forEach(inv => { if (inv._autoNumber) inv.number = db.settings.prefix + pad4(n++); });
  }
  // Work dates far from today usually mean a wrong year
  function farWarn(inv) {
    const ds = inv.items.map(i => i.date).filter(Boolean).sort(); if (!ds.length) return;
    const wk = Math.round((new Date(ds[0]) - new Date()) / 6048e5);
    if (Math.abs(wk) > 6) (inv._warn = inv._warn || []).push(`Dates are ${Math.abs(wk)} weeks ${wk > 0 ? 'ahead of' : 'before'} today, check the year`);
  }
  // Shows how typed names were matched to saved subcontractors, and flags the ones that could not be
  function matchNote(matches, lead) {
    const shown = matches.filter(m => m.how !== 'exact');
    const bad = matches.filter(m => m.how === 'new' || m.how === 'ambiguous');
    return `<div class="roster-note"><b>${esc(lead)}</b> ${shown.length ? 'Matched names: ' + shown.filter(m => !bad.includes(m)).map(m => `${esc(m.written)} → <b>${esc(m.name)}</b>`).join(', ') + '.' : ''}
      ${bad.length ? `<div class="roster-warn">Check: ${bad.map(m => m.how === 'ambiguous' ? `“${esc(m.written)}” could be ${m.options.map(esc).join(' or ')}` : `“${esc(m.written)}” is not a saved subcontractor, so it will be added as new`).join('; ')}. Type the full name in the paste box to fix it.</div>` : ''}</div>`;
  }
  let rosterNote = '';

  /* ---------- Daily log: read it, compare it with its summary, then create the invoices ---------- */
  let logRes = null, logText = '';
  function showLogCheck(text, week, force) {
    logText = text;
    logRes = window.LogParser.parse(text, db, { week: week || cur.weekStart, force });
    window.IM.lastLog = logRes;   // the Pay tab compares it with the summary
    batch = []; selBatch = -1; renderLogCheck(); renderPreview();
  }
  const signed = (h, f) => (h > 0 ? '+' : h < 0 ? '−' : '') + f(Math.abs(h));
  function renderLogCheck() {
    const r = logRes, box = $('#extractResult');
    const d = Hours.fmtDays, hh = Hours.fmtHours;
    const dayShort = x => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][x];
    const cls = { match: 'ok', differs: 'bad', logonly: 'bad', summaryonly: 'bad', nosummary: '' };
    const rows = r.compare.map(c => `<tr class="${c.status === 'match' || c.status === 'nosummary' ? '' : 'log-diff'}">
      <th scope="row"><b>${esc(c.person)}</b>${(r.matches.find(m => m.name === c.person) || {}).how === 'new' ? '<span class="cell-sub">not a saved person</span>' : ''}${c.notes.map(n => `<span class="cell-sub log-note">${esc(n)}</span>`).join('')}</th>
      <td class="r">${c.summaryHours == null ? '<span class="muted">–</span>' : `<b>${d(c.summaryHours)}</b> ${d(c.summaryHours) === '1' ? 'day' : 'days'}<span class="cell-sub">${hh(c.summaryHours)}</span>`}</td>
      <td class="r"><b>${d(c.logHours)}</b> ${d(c.logHours) === '1' ? 'day' : 'days'}<span class="cell-sub">${hh(c.logHours)}${c.missing ? ` · ${hh(c.missing)} missing` : ''}</span><span class="cell-sub log-days">${UI.dayCells(c.perDay)}</span></td>
      <td class="r">${c.logPay == null ? '<span class="muted">–</span>' : gbp(c.logPay)}</td>
      <td class="r">${c.diffHours == null ? '<span class="muted">–</span>' : c.diffHours === 0 ? '<span class="tag-state ok">Agrees</span>' : `<span class="tag-state ${cls[c.status]}">${signed(c.diffHours, x => d(x) + ' d')}</span>${c.diffPay ? `<span class="cell-sub">${gbp(c.diffPay)}</span>` : ''}`}${c.status === 'logonly' || c.status === 'summaryonly' ? `<span class="tag-state bad">${c.status === 'logonly' ? 'Not in summary' : 'Not in log'}</span>` : ''}</td>
      </tr>`).join('');
    const from = { text: 'week taken from the log', date: 'week taken from its dates', given: 'week set here', today: 'no week in the log: check the date' }[r.weekFrom] || '';
    const week = `${weekdayName(r.week)} ${longDate(r.week)}`;
    box.hidden = false;
    box.innerHTML = `<div class="ledger-title"><b>Daily log read</b><span class="muted">${r.entries.length} entries · ${r.compare.length} people · ${r.summary.length ? (r.mismatches ? `${r.mismatches} to check` : 'log and summary agree') : 'no summary lines found'}</span></div>
      <div class="log-week row gap"><label>Week commencing <input type="date" id="logWeek" value="${esc(r.week)}"></label><span class="muted small">${esc(week)} · ${from}</span></div>
      ${r.warnings.length ? `<div class="chips">${r.warnings.map(w => `<span class="chip warn">${esc(w)}</span>`).join('')}</div>` : ''}
      <div class="table-wrap"><table class="data log-table">
        <thead><tr><th>Person</th><th class="r">Summary</th><th class="r">Log</th><th class="r">Logged £</th><th class="r">Difference</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5" class="muted">Nothing could be read from the log.</td></tr>'}</tbody></table></div>
      <div class="row gap" style="margin-top:10px">
        <button class="btn primary" id="logCreate"${r.entries.length || r.amounts.length ? '' : ' disabled'}>Create invoices from the log</button>
        <button class="btn ghost" id="logEdit">Edit the log</button>
        <span class="muted small">Creates one invoice per person from the log hours. Fix the log text and press Extract again to change them.</span>
      </div>`;
  }
  $('#extractResult').addEventListener('change', e => { if (e.target.id === 'logWeek' && e.target.value) showLogCheck(logText, e.target.value, true); });
  $('#extractResult').addEventListener('click', e => {
    if (e.target.id === 'logEdit') { $('#pasteBox').focus(); return; }
    if (e.target.id !== 'logCreate' || !logRes) return;
    rosterNote = matchNote(logRes.matches, `Read from the daily log for the week of ${longDate(logRes.week)}.`);
    cur.weekStart = logRes.week;
    const text = logRes.text; logRes = null;
    extract(text);
  });
  function extractBatch(header, segments) {
    batch = segments.map(seg => {
      const inv = blankInvoice({ weekStart: cur.weekStart, to: cur.to, template: cur.template });
      const r = P.parse(header ? header + '\n' + seg : seg, db);
      applyParse(inv, r);
      inv.src = (header ? header + '\n' : '') + seg;
      farWarn(inv);
      inv._autoNumber = !r.number;
      inv._ov = overlapsFor(inv);
      inv._ovAct = inv._ov.length ? (inv._ov.some(o => o.all) ? 'skip' : 'new') : '';   // never double-bill by default
      inv._include = !problems(inv).length && inv._ovAct !== 'skip';
      return inv;
    });
    renumberBatch();
    renderBatch();
  }
  function ovBox(inv) {
    if (!inv._ov || !inv._ov.length) return '';
    const b = (a, label, dis) => `<button type="button" data-bov="${a}" class="${inv._ovAct === a ? 'active' : ''}"${dis ? ' disabled' : ''}>${label}</button>`;
    return `<div class="dup-box"><div class="dup-text"><span class="dup-badge exact">Already invoiced</span> ${inv._ov.map(ovText).join('; ')}</div>
      <div class="seg dup-seg">${b('skip', 'Skip')}${b('new', 'Only new days', !hasNewDays(inv, inv._ov))}${b('all', 'Add anyway')}${b('replace', 'Replace ' + esc(inv._ov[0].inv.number))}</div></div>`;
  }
  function renderBatch() {
    const box = $('#extractResult');
    box.hidden = !batch.length;
    if (!batch.length) { selBatch = -1; renderPreview(); return; }
    const n = batch.filter(i => i._include).length;
    const mode = db.settings.dlMode;
    const sumTotal = batch.filter(i => i._include).reduce((x, i) => x + totals(i).total, 0);
    box.innerHTML = `${rosterNote}
      <div class="ledger-title"><b>${batch.length} invoice${batch.length === 1 ? '' : 's'}</b><span class="muted">${n} included · ${gbp(sumTotal)}</span></div>
      <div class="batch ledger">
        <div class="lrow lhead" aria-hidden="true"><span></span><span>Subcontractor</span><span class="r">Days</span><span class="r">Total</span><span>Check</span><span></span></div>
        ${batch.map((inv, i) => {
        const t = totals(inv), miss = missingFor(inv), days = inv.items.map(x => x.date).filter(Boolean).sort();
        const issues = miss.length + (inv._ov && inv._ov.length ? 1 : 0), needsDetail = issues || (inv._warn || []).length || (inv._fixes || []).length || inv._format === 'unknown';
        return `<div class="batch-item lrow${selBatch === i ? ' sel' : ''}${inv._include ? '' : ' off'}" data-bi="${i}">
          <label class="toggle" title="Include"><input type="checkbox" data-binc${inv._include ? ' checked' : ''}${problems(inv).length ? ' disabled' : ''}><span></span></label>
          <div class="l-name"><b class="bname">${esc(inv.from.name || 'Unknown')}</b>
            <span class="l-sub"><button type="button" class="l-no" data-bthumb="${i}" aria-label="Preview ${esc(inv.from.name)}">${esc(inv.number || 'No number')}</button>${days.length ? ` · ${shortDate(days[0])}${days.length > 1 ? '–' + shortDate(days[days.length - 1]) : ''}` : ''}</span></div>
          <div class="l-num r" title="${Hours.fmtHours(inv.items.reduce((s, x) => s + Hours.hoursOf(x), 0))} worked">${Hours.fmtDays(inv.items.reduce((s, x) => s + Hours.hoursOf(x), 0))}</div>
          <div class="l-num r"><b>${gbp(t.total)}</b></div>
          <div class="l-state">${issues ? `<span class="tag-state bad">${issues} to fix</span>` : (inv._warn || []).length ? `<span class="tag-state warn">Check</span>` : '<span class="tag-state">Ready</span>'}</div>
          <div class="l-act"><button class="btn small ghost" data-bact="edit">Edit</button><button class="x" data-bact="del" title="Remove" aria-label="Remove">×</button></div>
          ${needsDetail || inv._format === 'unknown' ? `<div class="l-detail">${formatPill(inv)}
            ${paidControl(inv, 'data-bpaid')}
            ${ovBox(inv)}
            <div class="chips">${warnChips(inv)}${fixChips(inv)}${miss.filter(m => m !== 'Rate').map(m => `<span class="chip miss">${m}</span>`).join('')}</div>
            ${miss.includes('Rate') ? `<label class="inline-rate">Day rate £<input type="number" step="0.01" data-brate placeholder="e.g. 160"></label>` : ''}</div>` : `<div class="l-detail l-quiet">${paidControl(inv, 'data-bpaid')}</div>`}
        </div>`;
      }).join('')}</div>
      <div class="batch-bar">
        <div class="seg" id="batchMode"><button data-v="separate"${mode === 'separate' ? ' class="active"' : ''}>Separate PDFs</button><button data-v="zip"${mode === 'zip' ? ' class="active"' : ''}>One ZIP</button></div>
        <div class="row gap">
          <button class="btn small" id="batchQueue"${n ? '' : ' disabled'}>Add ${n} to queue</button>
          <button class="btn small primary" id="batchDownload"${n ? '' : ' disabled'}>Add &amp; download ${n}</button>
        </div>
      </div>`;
    renderPreview();
  }
  // Batch preview: hovering a card shows it in the big preview; hovering its thumbnail shows a bubble of its lines
  const bubble = $('#bubble');
  function showBubble(el, inv) {
    const t = totals(inv);
    bubble.innerHTML = `<b>${esc(inv.from.name || 'Unknown')}</b><span class="muted small"> · ${esc(inv.number)}</span>
      <table>${inv.items.map(it => `<tr><td>${esc(lineDesc(it))}</td><td class="r">${Hours.hasHours(it) ? `${Hours.fmtHours(it.qty)} × ${gbp(it.price)}` : gbp(it.price)}</td></tr>`).join('')}
      <tr class="tot"><td>Total${t.vatTotal ? ' incl. VAT' : ''}</td><td class="r">${gbp(t.total)}</td></tr></table>`;
    bubble.hidden = false;
    const r = el.getBoundingClientRect();
    const left = Math.min(r.right + 10, window.innerWidth - bubble.offsetWidth - 10);
    const top = Math.min(Math.max(8, r.top - 10), window.innerHeight - bubble.offsetHeight - 8);
    bubble.style.left = Math.max(8, left) + 'px'; bubble.style.top = top + 'px';
  }
  function selectBatch(i) {
    selBatch = selBatch === i ? -1 : i;
    $$('#extractResult [data-bi]').forEach(c => c.classList.toggle('sel', +c.dataset.bi === selBatch));
    $$('#pageScale [data-stack]').forEach(c => c.classList.toggle('sel', +c.dataset.stack === selBatch));
    const item = $(`#pageScale [data-stack="${i}"]`), wrap = $('#preview');
    if (item) wrap.scrollTo({ top: item.offsetTop - 12, behavior: 'smooth' });
    updateStackLabel();
  }
  function updateStackLabel() {
    const inc = batch.filter(i => i._include).length;
    $('#previewLabel').textContent = selBatch >= 0 && batch[selBatch]
      ? `Invoice ${selBatch + 1} of ${batch.length} · ${batch[selBatch].from.name || ''}`
      : `All ${batch.length} invoices · ${inc} included · scroll to check`;
  }
  $('#extractResult').addEventListener('mouseover', e => {
    const card = e.target.closest('[data-bi]'); if (!card) return;
    const inv = batch[card.dataset.bi]; if (!inv) return;
    const th = e.target.closest('[data-bthumb]');
    if (th) showBubble(th, inv); else bubble.hidden = true;
  });
  $('#extractResult').addEventListener('mouseleave', () => { bubble.hidden = true; });
  $('#extractResult').addEventListener('focusin', e => { const th = e.target.closest('[data-bthumb]'); if (th) showBubble(th, batch[th.dataset.bthumb]); });
  $('#extractResult').addEventListener('focusout', () => (bubble.hidden = true));
  $('#extractResult').addEventListener('change', e => {
    const t = e.target;
    if (t.hasAttribute('data-spaid')) { setPaid(cur, t.checked); fillForm(); onChange(); t.closest('.paid-q').outerHTML = paidControl(cur, 'data-spaid'); return; }
    if (t.hasAttribute('data-spaiddate')) { cur.paidDate = t.value; fillForm(); onChange(); return; }
    if (t.hasAttribute('data-bpaid')) { setPaid(batch[t.closest('[data-bi]').dataset.bi], t.checked); renderBatch(); return; }
    if (t.hasAttribute('data-bpaiddate')) { batch[t.closest('[data-bi]').dataset.bi].paidDate = t.value; renderPreview(); return; }
    if (e.target.hasAttribute('data-brate')) {
      const inv = batch[e.target.closest('[data-bi]').dataset.bi], v = +e.target.value;
      if (v > 0) { inv.rate = v; inv.items.forEach(it => { if (!+it.price && !isFree(it)) it.price = Hours.hourly(v); }); inv._include = !problems(inv).length; renderBatch(); }
      return;
    }
    if (!e.target.hasAttribute('data-binc')) return;
    batch[e.target.closest('[data-bi]').dataset.bi]._include = e.target.checked; renderBatch();
  });
  $('#extractResult').addEventListener('click', async e => {
    const bi = e.target.closest('[data-bi]');
    const act = e.target.dataset.bact;
    if (bi && act === 'del') { batch.splice(+bi.dataset.bi, 1); selBatch = -1; renumberBatch(); renderBatch(); return; }
    if (bi && act === 'edit') {
      // Move this one into the form; the rest stay in the batch list
      const [inv] = batch.splice(+bi.dataset.bi, 1); selBatch = -1;
      cur = inv; editingId = null; numberTouched = !inv._autoNumber;
      delete cur._include; delete cur._autoNumber; delete cur._fixes; delete cur._format; delete cur._warn; delete cur._ov; delete cur._ovAct;
      fillForm(); onChange(); setMode('form'); renderBatch(); updateBackToPaste();
      return;
    }
    // Clicking a card (outside its controls) jumps the preview to that invoice
    if (bi && !e.target.closest('input, label, button, select')) { selectBatch(+bi.dataset.bi); return; }
    const ob = e.target.closest('[data-bov]');
    if (ob && bi && !ob.disabled) { const inv = batch[bi.dataset.bi]; inv._ovAct = ob.dataset.bov; inv._include = inv._ovAct !== 'skip' && !problems(inv).length; renderBatch(); return; }
    const mv = e.target.closest('#batchMode button');
    if (mv) { db.settings.dlMode = mv.dataset.v; save(); renderBatch(); return; }
    if (e.target.id === 'batchQueue' || e.target.id === 'batchDownload') {
      const picked = batch.filter(i => i._include && !problems(i).length);
      const saved = []; let replaced = 0;
      const runId = uid().slice(0, 8), runAt = new Date().toISOString();
      picked.forEach(inv => {
        const ov = inv._ov || [];
        if (inv._ovAct === 'new') { const ds = ovDates(ov); inv.items = inv.items.filter(it => !it.date || !ds.has(it.date)); if (!inv.items.length) return; }
        let target = null;
        if (inv._ovAct === 'replace' && ov[0]) {   // keep the original invoice number, replace its lines
          target = ov[0].inv; inv.number = target.number; inv.paid = target.paid; if (target.paidDate) inv.paidDate = target.paidDate; replaced++;
        } else if (inv._autoNumber) inv.number = numberFor(findSub(inv.from.name));
        ['_include', '_autoNumber', '_fixes', '_format', '_warn', '_ov', '_ovAct'].forEach(k => delete inv[k]);
        if (!target) { inv.batch = runId; inv.batchAt = runAt; }
        saved.push(commit(inv, target ? target.id : null));
      });
      batch = batch.filter(i => !picked.includes(i)); selBatch = -1; renumberBatch();
      if (!editingId && !numberTouched) { cur.number = numberFor(); fillForm(); }
      renderBatch();
      if (!batch.length) $('#pasteBox').value = '';
      toast(`${pl(saved.length, 'invoice')} queued${replaced ? ` (${replaced} replaced an earlier invoice, same number)` : ''}${batch.length ? ` · ${batch.length} left to fix` : ''}`);
      if (e.target.id === 'batchDownload') await downloadInvoices(saved, db.settings.dlMode);
    }
  });
  // Sample text in the standard formats, using this week and your saved names and properties
  function sampleParts() {
    const mon = P.mondayOf(todayISO()), at = n => P.addDays(mon, n);
    const dd = i => { const x = at(i); return x.slice(8) + '/' + x.slice(5, 7) + '/' + x.slice(2, 4); };
    const D = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const d = new Date(mon + 'T00:00:00Z'), M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][d.getUTCMonth()];
    const names = db.subs.slice(0, 2).map(x => x.name); while (names.length < 2) names.push(['John Smith', 'Anna Kowal'][names.length]);
    const sites = db.sites.filter(x => x.code).slice(0, 2).map(x => x.code); while (sites.length < 2) sites.push(['12AB', '5CD'][sites.length]);
    return { head: `${M} ${d.getUTCDate()}, ${d.getUTCFullYear()}`, day: i => `${D[i]} ${dd(i)}`, names, sites };
  }
  $('#sampleBy').addEventListener('click', () => {
    const s = sampleParts();
    $('#pasteBox').value = `For the week of ${s.head}:\n\n${s.names[0]}\n4 x ${s.sites[0]} (${[0, 1, 3, 4].map(s.day).join(', ')})\n1 x ${s.sites[1]} (${s.day(2)})\n\n${s.names[1]}\n5 x ${s.sites[0]} (${[0, 1, 2, 3, 4].map(s.day).join(', ')})`;
    $('#pasteBox').focus();
  });
  $('#sampleRoster').addEventListener('click', () => {
    const s = sampleParts(), first = n => n.split(' ')[0];
    $('#pasteBox').value = `for the week of ${s.head.replace(/, \d{4}$/, '')}\nMonday:\n${s.sites[0]}\n${s.names[0]}\n${first(s.names[1])}\n\nTuesday:\n${s.sites[0]}\n${s.names[0]}\n${s.sites[1]}\n${first(s.names[1])}`;
    $('#pasteBox').focus();
  });
  // The paste box grows with what is pasted (up to 75% of the window), and can still be dragged to any size
  const growPaste = () => { const b = $('#pasteBox'); if (CSS.supports && CSS.supports('field-sizing', 'content')) return; b.style.height = 'auto'; b.style.height = Math.min(b.scrollHeight + 4, window.innerHeight * 0.75) + 'px'; };
  $('#pasteBox').addEventListener('input', growPaste);
  $('#extractBtn').addEventListener('click', () => extract());
  $('#pasteBox').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); extract(); } });
  $('#clearPaste').addEventListener('click', () => { rosterNote = ''; $('#pasteBox').value = ''; $('#extractResult').hidden = true; batch = []; selBatch = -1; renderPreview(); });

  /* ---------- Past invoices: records only. No invoice number is used. Numbered invoices are never changed. ---------- */
  let past = [], pastSkipped = [], pastNew = { subs: {}, sites: {} }, pastOnlyDup = false;
  const nv = (kind, key) => (pastNew[kind][key] = pastNew[kind][key] || { include: true, name: '', area: '', postcode: '' });
  const recLabel = inv => { const site = (inv.items.find(it => it.site) || {}).site; return `${esc(inv.number || 'Past record')} · ${shortDate(inv.date)} · ${gbp(totals(inv).total)}${site ? ' · ' + esc(canonSite(site)) : ''}`; };

  // Existing invoices or records for the same person on the same date. "exact" also matches the amount and property.
  function pastMatches(r) {
    const nm = canonSub(r.name).toLowerCase(), site = canonSite(r.site).toLowerCase(), exact = [], similar = [];
    for (const inv of db.invoices) {
      if (canonSub(inv.from.name).toLowerCase() !== nm) continue;
      if (!(inv.date === r.date || inv.items.some(it => it.date === r.date))) continue;
      const sameAmt = Math.abs(totals(inv).total - r.amount) < 0.005;
      const sameSite = !site || !inv.items.some(it => it.site) || inv.items.some(it => canonSite(it.site).toLowerCase() === site);
      (sameAmt && sameSite ? exact : similar).push(inv);
    }
    return { exact, similar };
  }

  function previewPast() {
    const { rows, skipped } = P.parsePastRecords($('#pastBox').value);
    pastSkipped = skipped;
    const old = past, seen = new Map();
    past = rows.map((r, idx) => {
      const sub = findSub(r.name), name = sub ? sub.name : r.name;
      const site = r.site ? P.resolveSite(r.site, db.sites) : { code: '', from: '', how: '' };
      const key = [name.toLowerCase(), r.date, site.code.toLowerCase(), r.amount.toFixed(2)].join('|');
      const { exact, similar } = pastMatches({ name, date: r.date, amount: r.amount, site: site.code });
      const first = seen.get(key); if (first === undefined) seen.set(key, idx);
      const dup = exact.length ? 'exact' : first !== undefined ? 'repeat' : similar.length ? 'similar' : '';
      const matches = exact.length ? exact : similar;
      // A spelling close to a saved subcontractor (Serghei / Sergej) is offered as a one-click match
      const maybe = sub ? null : db.subs.find(x => x.name.length >= 6 && name.length >= 6 && P.lev(x.name.toLowerCase(), name.toLowerCase()) <= 2) || null;
      const keep = old[idx] && old[idx].key === key ? old[idx] : null;   // keep earlier choices when the paste is read again
      return { ...r, name, known: !!sub, maybe, site: site.code, fix: site, key, dup, matches, repeatOf: first, target: matches.find(m => m.legacy) || null,
        action: keep ? keep.action : (dup === 'exact' || dup === 'repeat') ? 'skip' : 'add', ref: keep ? keep.ref : r.ref };
    });
    renderPast();
  }

  // Subcontractors and properties in the paste that are not saved yet (only for rows that will be added)
  function pastNewItems() {
    const subs = new Map(), sites = new Map();
    past.forEach(r => {
      if (r.action === 'skip') return;
      if (!r.known && !r.maybe && r.name) { const k = r.name.toLowerCase(), g = subs.get(k) || { name: r.name, n: 0, total: 0 }; g.n++; g.total += r.amount; subs.set(k, g); }
      if (r.site && !siteKnown(r.site)) { const k = r.site.toUpperCase(), g = sites.get(k) || { code: k, n: 0, total: 0 }; g.n++; g.total += r.amount; sites.set(k, g); }
    });
    return { subs: [...subs.values()], sites: [...sites.values()] };
  }

  function renderPast() {
    const box = $('#pastResult');
    if (!past.length && !pastSkipped.length) { box.hidden = true; return; }
    box.hidden = false;
    const nAdd = past.filter(r => r.action === 'add').length, nRep = past.filter(r => r.action === 'replace').length, nSkip = past.filter(r => r.action === 'skip').length;
    const sum = past.filter(r => r.action !== 'skip').reduce((a, r) => a + r.amount, 0);
    const dups = past.filter(r => r.dup), cnt = k => dups.filter(r => r.dup === k).length;
    const nu = pastNewItems();
    const nSaveSubs = nu.subs.filter(x => nv('subs', x.name.toLowerCase()).include).length, nSaveSites = nu.sites.filter(x => nv('sites', x.code).include).length;
    const chips = r => [
      r.maybe ? `<button type="button" class="chip fix chip-btn" data-pmerge title="Use the saved name and remember this spelling for next time">Same as ${esc(r.maybe.name)}? Use</button>` : !r.known ? '<span class="chip warn" title="Not a saved subcontractor. Tick it under New in this paste to save it.">New subcontractor</span>' : '',
      !r.site ? '<span class="chip warn">No property</span>' : r.fix.how === 'unknown' || (r.fix.how === '' && !siteKnown(r.site)) ? '<span class="chip warn" title="Not a saved property. Tick it under New in this paste to save it.">New property</span>' : r.fix.how ? `<span class="chip fix" title="Corrected automatically">${esc(r.fix.from)} → ${esc(r.site)}</span>` : ''
    ].join('');
    const dupText = r => {
      const m = r.matches[0], more = r.matches.length > 1 ? ` (+${r.matches.length - 1} more)` : '';
      if (r.dup === 'exact') return `Exact match with ${recLabel(m)}${more}`;
      if (r.dup === 'similar') return `Same person and date, different amount or property: ${recLabel(m)}${more}`;
      return `Same as row ${r.repeatOf + 1} in this paste`;
    };
    const seg = (r, a, label, dis, tip) => `<button type="button" data-pact="${a}" class="${r.action === a ? 'active' : ''}"${dis ? ' disabled' : ''}${tip ? ` title="${tip}"` : ''}>${label}</button>`;
    const dupBox = r => !r.dup ? '' : `<div class="dup-box"><div class="dup-text"><span class="dup-badge ${r.dup}">${r.dup === 'exact' ? 'Duplicate' : r.dup === 'similar' ? 'Check' : 'Repeat'}</span> ${dupText(r)}</div>
      <div class="seg dup-seg">${seg(r, 'skip', r.dup === 'repeat' ? 'Skip this row' : 'Keep existing')}${seg(r, 'add', r.dup === 'repeat' ? 'Add anyway' : 'Keep both')}${r.dup === 'repeat' ? '' : seg(r, 'replace', 'Replace', !r.target, r.target ? 'Replace that past record with this row' : 'Numbered invoices are never replaced')}</div></div>`;
    const dupBanner = !dups.length ? '' : `<div class="dup-banner">
      <div><b>⚠ ${dups.length} possible duplicate${dups.length === 1 ? '' : 's'}</b> <span class="muted small">${[cnt('exact') ? cnt('exact') + ' exact' : '', cnt('similar') ? cnt('similar') + ' to check' : '', cnt('repeat') ? cnt('repeat') + ' repeated in this paste' : ''].filter(Boolean).join(' · ')}</span></div>
      <div class="muted small">For each one choose Keep existing, Keep both or Replace. Exact matches start as Keep existing, so nothing is added twice by accident.</div>
      <div class="row gap"><button type="button" class="btn small" data-pbulk="skip">Keep existing for all</button><button type="button" class="btn small" data-pbulk="add">Keep both for all</button><button type="button" class="btn small" data-pbulk="replace">Replace where possible</button>
        <label class="check"><input type="checkbox" id="pastOnlyDup"${pastOnlyDup ? ' checked' : ''}> Show only duplicates</label></div></div>`;
    const newPanel = !(nu.subs.length || nu.sites.length) ? '' : `<div class="past-new">
      <div class="past-new-head"><b>New in this paste</b> <span class="muted small">Tick what to save to your lists when you add the records. Property details are optional and can be filled in later.</span></div>
      ${nu.subs.length ? `<div class="past-new-block"><div class="small muted">Subcontractors (${nu.subs.length})</div><div class="pn-chips">${nu.subs.map(x => { const k = x.name.toLowerCase(); return `<label class="pn-chip"><input type="checkbox" data-pnsub="${esc(k)}"${nv('subs', k).include ? ' checked' : ''}> ${esc(x.name)} <small>${x.n}× · ${gbp(x.total)}</small></label>`; }).join('')}</div></div>` : ''}
      ${nu.sites.length ? `<div class="past-new-block"><div class="small muted">Properties (${nu.sites.length})</div>${nu.sites.map(x => { const st = nv('sites', x.code); return `<div class="pn-site" data-pnk="${esc(x.code)}"><label class="check"><input type="checkbox" data-pnsite${st.include ? ' checked' : ''}> <b>${esc(x.code)}</b> <small>${x.n}× · ${gbp(x.total)}</small></label><input data-pnf="name" placeholder="First line, e.g. 26A Lawford Road" value="${esc(st.name)}"><input data-pnf="area" placeholder="Area" value="${esc(st.area)}"><input data-pnf="postcode" placeholder="Postcode" value="${esc(st.postcode)}"></div>`; }).join('')}</div>` : ''}</div>`;
    box.innerHTML = `
      <div class="small muted">${pl(past.length, 'record')} found${pastSkipped.length ? ` · ${pl(pastSkipped.length, 'line')} not understood` : ''}.</div>
      ${dupBanner}${newPanel}
      <div class="table-wrap"><table class="data past-table">
        <thead><tr><th><input type="checkbox" id="pastAll"${past.length && past.every(r => r.action !== 'skip') ? ' checked' : ''} aria-label="Select all"></th><th>Date</th><th>Subcontractor</th><th>Property</th><th class="r">Amount</th><th>Reference (optional)</th><th>Check</th></tr></thead>
        <tbody>${past.map((r, i) => `<tr data-pi="${i}" class="${r.action === 'skip' ? 'off' : ''}${r.dup ? ' dup dup-' + r.dup : ''}"${pastOnlyDup && !r.dup ? ' hidden' : ''}>
          <td><input type="checkbox" data-pinc${r.action !== 'skip' ? ' checked' : ''}></td><td>${shortDate(r.date)}</td><td>${esc(r.name)}</td><td>${esc(r.site)}</td><td class="r">${gbp(r.amount)}</td>
          <td><input data-pref value="${esc(r.ref)}" placeholder="none" size="10"></td><td><div class="chips">${chips(r)}</div>${dupBox(r)}</td></tr>`).join('')}</tbody></table></div>
      ${pastSkipped.length ? `<details class="past-skipped"><summary>${pl(pastSkipped.length, 'line')} not understood</summary><pre>${esc(pastSkipped.join('\n'))}</pre></details>` : ''}
      <div class="batch-bar"><span class="muted small">${nAdd} to add${nRep ? ` · ${nRep} to replace` : ''}${nSkip ? ` · ${nSkip} skipped` : ''} · ${gbp(sum)} · numbering stays at ${esc(numberFor())}${nSaveSubs || nSaveSites ? ` · also saves ${[nSaveSubs ? nSaveSubs + ' subcontractor' + (nSaveSubs === 1 ? '' : 's') : '', nSaveSites ? nSaveSites + ' propert' + (nSaveSites === 1 ? 'y' : 'ies') : ''].filter(Boolean).join(' and ')}` : ''}</span>
        <button class="btn primary" id="pastAdd"${nAdd + nRep ? '' : ' disabled'}>${nRep ? `Add ${nAdd}, replace ${nRep}` : `Add ${nAdd} past record${nAdd === 1 ? '' : 's'}`}</button></div>`;
  }
  const pastBatches = () => { const g = {}; db.invoices.filter(i => i.legacy && i.batch).forEach(i => { (g[i.batch] = g[i.batch] || []).push(i); }); return Object.values(g).sort((a, b) => (b[0].batchAt || b[0].createdAt || '').localeCompare(a[0].batchAt || a[0].createdAt || '')); };
  function renderPastUndo() {
    const box = $('#pastUndo'), last = pastBatches()[0];
    box.hidden = !last;
    if (last) { const reps = last.filter(i => i.prev).length; box.innerHTML = `<span class="small muted">Last import: ${last.length - reps} added${reps ? `, ${reps} replaced` : ''}, ${gbp(last.reduce((a, i) => a + totals(i).total, 0))}</span> <button class="btn small ghost danger" id="pastUndoBtn">Undo that import</button>`; }
  }
  function makePastRecord(r, ref, client, paid, batchId, at) {
    const sub = findSub(r.name);
    return { id: uid(), legacy: true, batch: batchId, batchAt: at, template: 'modern', number: str(ref, 40), date: r.date, due: '', weekStart: P.mondayOf(r.date), site: '', rate: '', label: 'Labour', vatAll: 'none',
      from: sub ? { name: sub.name, addr: sub.addr || '', accName: sub.accName || sub.name, accNo: sub.accNo || '', sort: sub.sort || '' } : { name: r.name, addr: '', accName: r.name, accNo: '', sort: '' },
      to: { name: client.name, addr: client.addr }, items: [{ date: '', site: r.site, label: 'Labour', qty: 1, price: r.amount, vat: 'none', lump: true }],
      notTax: false, currency: 'GBP', paid, ...(paid ? { paidDate: r.date } : {}), createdAt: at, downloadedAt: null, selected: false, archived: true };
  }
  function addPast() {
    const todo = past.filter(r => r.action !== 'skip');
    if (!todo.length) return toast('Nothing selected');
    const id = uid(), at = new Date().toISOString(), paid = $('#pastPaid').checked;
    const client = db.clients.find(c => c.id === $('#pastClient').value) || db.clients[0] || { name: '', addr: '' };
    // 1) save the ticked new subcontractors and properties first, so the records point at saved entries
    const nu = pastNewItems(); let nSub = 0, nSite = 0;
    nu.subs.forEach(x => { if (nv('subs', x.name.toLowerCase()).include && !findSub(x.name)) { db.subs.push(blankSub(x.name)); nSub++; } });
    nu.sites.forEach(x => { const st = nv('sites', x.code); if (st.include && !siteKnown(x.code)) { db.sites.push({ code: x.code, name: str(st.name, 200).trim(), area: str(st.area, 100).trim(), postcode: str(st.postcode, 20).trim(), aliases: [] }); nSite++; } });
    // 2) the records: add new ones, or replace a past record (its earlier version is kept so the import can be undone)
    let added = 0, replaced = 0; const touched = new Set();
    todo.forEach(r => {
      const rec = makePastRecord(r, r.ref, client, paid, id, at);
      if (r.action === 'replace' && r.target && !touched.has(r.target.id)) {
        const t = r.target, before = JSON.parse(JSON.stringify(t)); delete before.prev; touched.add(t.id);
        Object.keys(t).forEach(k => delete t[k]);
        Object.assign(t, rec, { id: before.id, createdAt: before.createdAt, number: str(r.ref, 40) || before.number, prev: before });
        replaced++;
      } else { db.invoices.push(rec); added++; }
    });
    pastNew = { subs: {}, sites: {} };
    saveNow(); updateBadge(); fillSelects();
    $('#pastBox').value = ''; past = []; pastSkipped = []; renderPast(); renderPastUndo(); renderUnsaved();
    toast(`${added ? pl(added, 'past record') + ' added' : ''}${added && replaced ? ', ' : ''}${replaced ? replaced + ' replaced' : ''}${nSub || nSite ? ` · saved ${[nSub ? nSub + ' subcontractor(s)' : '', nSite ? nSite + ' propert' + (nSite === 1 ? 'y' : 'ies') : ''].filter(Boolean).join(' and ')}` : ''}. Numbering unchanged (next ${numberFor()}).`, 7000);
  }
  $('#pastParse').addEventListener('click', () => ($('#pastBox').value.trim() ? previewPast() : toast('Paste some past invoices first')));
  $('#pastBox').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); previewPast(); } });
  $('#pastClear').addEventListener('click', () => { $('#pastBox').value = ''; past = []; pastSkipped = []; pastNew = { subs: {}, sites: {} }; renderPast(); });
  $('#pastResult').addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'pastAll') { past.forEach(r => (r.action = t.checked ? (r.action === 'skip' ? 'add' : r.action) : 'skip')); return renderPast(); }
    if (t.id === 'pastOnlyDup') { pastOnlyDup = t.checked; return renderPast(); }
    if (t.hasAttribute('data-pinc')) { const r = past[t.closest('[data-pi]').dataset.pi]; r.action = t.checked ? 'add' : 'skip'; return renderPast(); }
    if (t.hasAttribute('data-pnsub')) { nv('subs', t.dataset.pnsub).include = t.checked; return renderPast(); }
    if (t.hasAttribute('data-pnsite')) { nv('sites', t.closest('[data-pnk]').dataset.pnk).include = t.checked; renderPast(); }
  });
  $('#pastResult').addEventListener('input', e => {
    const t = e.target;
    if (t.hasAttribute('data-pref')) past[t.closest('[data-pi]').dataset.pi].ref = t.value;
    else if (t.hasAttribute('data-pnf')) nv('sites', t.closest('[data-pnk]').dataset.pnk)[t.dataset.pnf] = t.value;
  });
  $('#pastResult').addEventListener('click', e => {
    if (e.target.id === 'pastAdd') return addPast();
    const act = e.target.closest('[data-pact]');
    if (act && !act.disabled) { past[act.closest('[data-pi]').dataset.pi].action = act.dataset.pact; return renderPast(); }
    const bulk = e.target.closest('[data-pbulk]');
    if (bulk) { past.forEach(r => { if (r.dup && (bulk.dataset.pbulk !== 'replace' || r.target) && !(bulk.dataset.pbulk === 'replace' && r.dup === 'repeat')) r.action = bulk.dataset.pbulk; }); return renderPast(); }
    const m = e.target.closest('[data-pmerge]');
    if (m) {   // remember the spelling on the saved subcontractor, then re-read the paste so every matching row resolves
      const r = past[m.closest('[data-pi]').dataset.pi], sub = r.maybe, written = r.name;
      sub.aliases = [...new Set([...(sub.aliases || []), written])];
      saveNow(); previewPast(); toast(`${written} is now also known as ${sub.name}`, 4000);
    }
  });
  // Show the table the moment text is pasted
  $('#pastBox').addEventListener('paste', () => setTimeout(() => { if ($('#pastBox').value.trim()) previewPast(); }, 60));
  $('#pastUndo').addEventListener('click', async e => {
    if (e.target.id !== 'pastUndoBtn') return;
    const last = pastBatches()[0]; if (!last) return;
    const reps = last.filter(i => i.prev), adds = last.filter(i => !i.prev);
    if (!(await ask(`Undo the last import? ${adds.length} added record(s) are removed${reps.length ? ` and ${reps.length} replaced record(s) are put back` : ''}. Your other invoices are not touched.`, 'Undo import'))) return;
    reps.forEach(i => { const before = cleanInvoice(i.prev); Object.keys(i).forEach(k => delete i[k]); Object.assign(i, before); });
    if (adds.length) deleteInvoices(adds); else { saveNow(); renderQueue(); }
    renderPastUndo(); renderUnsaved();
    toast('Import undone');
  });

  /* ---------- Names and properties used in records but not saved in your lists ---------- */
  const lev2 = (a, b) => P.lev(String(a).toLowerCase(), String(b).toLowerCase());
  function unsavedSubs() {
    const m = new Map();
    db.invoices.forEach(i => {
      const n = String(i.from.name || '').trim(); if (!n || findSub(n)) return;
      const k = n.toLowerCase(), g = m.get(k) || { name: n, n: 0, total: 0, maybe: db.subs.find(x => x.name.length >= 6 && n.length >= 6 && lev2(x.name, n) <= 2) || null };
      g.n++; g.total += totals(i).total; m.set(k, g);
    });
    return [...m.values()].sort((a, b) => b.total - a.total);
  }
  function unsavedSites() {
    const m = new Map();
    db.invoices.forEach(i => i.items.forEach(it => {
      const c = String(it.site || '').trim(); if (!c || siteKnown(c)) return;
      const k = c.toUpperCase(), g = m.get(k) || { code: k, n: 0, total: 0, maybe: db.sites.find(x => x.code && x.code.length >= 3 && lev2(x.code, c) <= 1) || null };
      g.n++; g.total += (+it.qty || 0) * (+it.price || 0); m.set(k, g);
    }));
    return [...m.values()].sort((a, b) => b.total - a.total);
  }
  // The Properties tab lists every code used in your invoices, so codes not saved yet are added here (near-misses of a saved code stay in the review banner).
  function autoAddSites() {
    const add = unsavedSites().filter(x => !x.maybe);
    if (!add.length) return;
    add.forEach(x => db.sites.push({ code: x.code, name: '', area: '', postcode: '', aliases: [], notes: '' }));
    db.sites.sort((a, b) => a.code.localeCompare(b.code));
    saveNow(); fillSelects(); toast(`Added ${add.length} propert${add.length === 1 ? 'y' : 'ies'} found in your invoices: ${add.map(x => x.code).join(', ')}`, 6000);
  }
  function renderUnsaved() {
    const us = unsavedSubs().length, ut = unsavedSites().length;
    const fill = (el, n, noun) => { if (!el) return; el.hidden = !n; el.innerHTML = n ? `<span><b>${n}</b> ${noun}${n === 1 ? ' is' : 's are'} used in your invoices but not saved yet.</span> <button type="button" class="btn small primary" data-review>Review and add</button>` : ''; };
    fill($('#unsavedSubsBanner'), us, 'subcontractor name');
    fill($('#unsavedSitesBanner'), ut, 'property code');
    fill($('#unsavedPropsBanner'), ut, 'property code');
  }
  let rv = { subs: {}, sites: {} };
  const rvSub = k => (rv.subs[k] = rv.subs[k] || { include: true });
  const rvSite = k => (rv.sites[k] = rv.sites[k] || { include: true, name: '', area: '', postcode: '' });
  function renderReview() {
    const us = unsavedSubs(), ut = unsavedSites();
    $('#reviewBody').innerHTML = (!us.length && !ut.length) ? '<p class="muted">Everything used in your invoices and records is already saved.</p>' : `
      ${us.length ? `<h4>Subcontractors (${us.length})</h4><p class="muted small">Tick the ones to add. Bank details and rates can be filled in later under Subcontractors. If a spelling is the same person as someone saved, merge it instead.</p>
        <div class="table-wrap"><table class="data review-table"><thead><tr><th></th><th>Name in your records</th><th class="r">Records</th><th class="r">Total</th><th></th></tr></thead><tbody>${us.map(x => { const k = x.name.toLowerCase(); return `<tr data-rk="${esc(k)}"><td><input type="checkbox" data-rsub${rvSub(k).include ? ' checked' : ''}></td><td>${esc(x.name)}</td><td class="r">${x.n}</td><td class="r">${gbp(x.total)}</td><td>${x.maybe ? `<button type="button" class="chip fix chip-btn" data-rmerge-sub="${esc(k)}">Same as ${esc(x.maybe.name)}? Merge</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>` : ''}
      ${ut.length ? `<h4>Properties (${ut.length})</h4><p class="muted small">Add the address if you have it. It is only used for labels and the dashboard.</p>
        <div class="table-wrap"><table class="data review-table"><thead><tr><th></th><th>Code</th><th class="r">Lines</th><th class="r">Total</th><th>First line</th><th>Area</th><th>Postcode</th><th></th></tr></thead><tbody>${ut.map(x => { const st = rvSite(x.code); return `<tr data-rc="${esc(x.code)}"><td><input type="checkbox" data-rsite${st.include ? ' checked' : ''}></td><td><b>${esc(x.code)}</b></td><td class="r">${x.n}</td><td class="r">${gbp(x.total)}</td><td><input data-rf="name" value="${esc(st.name)}" placeholder="e.g. 26A Lawford Road"></td><td><input data-rf="area" value="${esc(st.area)}" placeholder="Area"></td><td><input data-rf="postcode" value="${esc(st.postcode)}" placeholder="Postcode"></td><td>${x.maybe ? `<button type="button" class="chip fix chip-btn" data-rmerge-site="${esc(x.code)}">Same as ${esc(x.maybe.code)}? Merge</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>` : ''}`;
    const n = us.filter(x => rvSub(x.name.toLowerCase()).include).length + ut.filter(x => rvSite(x.code).include).length;
    $('#reviewAdd').disabled = !n; $('#reviewAdd').textContent = n ? `Add ${n} selected` : 'Add selected';
  }
  function openReview() { rv = { subs: {}, sites: {} }; renderReview(); $('#reviewDialog').showModal(); }
  function afterListChange() { fillSelects(); renderUnsaved(); renderSubs(); if (!$('[data-view="settings"]').hidden && setTab === 'sites') renderSettings(); if (!$('[data-view="dash"]').hidden && window.Dashboard) window.Dashboard.render(); }
  document.addEventListener('click', e => { if (e.target.closest('[data-review]')) openReview(); });
  $('#reviewBody').addEventListener('change', e => {
    const t = e.target;
    if (t.hasAttribute('data-rsub')) rvSub(t.closest('[data-rk]').dataset.rk).include = t.checked;
    else if (t.hasAttribute('data-rsite')) rvSite(t.closest('[data-rc]').dataset.rc).include = t.checked;
    renderReview();
  });
  $('#reviewBody').addEventListener('input', e => { const t = e.target; if (t.hasAttribute('data-rf')) rvSite(t.closest('[data-rc]').dataset.rc)[t.dataset.rf] = t.value; });
  $('#reviewBody').addEventListener('click', e => {
    const ms = e.target.closest('[data-rmerge-sub]'), mc = e.target.closest('[data-rmerge-site]');
    if (ms) { const x = unsavedSubs().find(u => u.name.toLowerCase() === ms.dataset.rmergeSub); if (x && x.maybe) { x.maybe.aliases = [...new Set([...(x.maybe.aliases || []), x.name])]; saveNow(); toast(`${x.name} is now also known as ${x.maybe.name}`, 4000); afterListChange(); renderReview(); } }
    if (mc) { const x = unsavedSites().find(u => u.code === mc.dataset.rmergeSite); if (x && x.maybe) { x.maybe.aliases = [...new Set([...(x.maybe.aliases || []), x.code])]; saveNow(); toast(`${x.code} is now also known as ${x.maybe.code}`, 4000); afterListChange(); renderReview(); } }
  });
  $('#reviewAdd').addEventListener('click', () => {
    let nS = 0, nP = 0;
    unsavedSubs().forEach(x => { if (rvSub(x.name.toLowerCase()).include && !findSub(x.name)) { db.subs.push(blankSub(x.name)); nS++; } });
    unsavedSites().forEach(x => { const st = rvSite(x.code); if (st.include && !siteKnown(x.code)) { db.sites.push({ code: x.code, name: str(st.name, 200).trim(), area: str(st.area, 100).trim(), postcode: str(st.postcode, 20).trim(), aliases: [] }); nP++; } });
    saveNow(); afterListChange();
    toast(`Added ${[nS ? nS + ' subcontractor' + (nS === 1 ? '' : 's') : '', nP ? nP + ' propert' + (nP === 1 ? 'y' : 'ies') : ''].filter(Boolean).join(' and ')}`, 5000);
    if (!unsavedSubs().length && !unsavedSites().length) $('#reviewDialog').close(); else renderReview();
  });

  /* ---------- Preview ---------- */
  function renderInvoiceHTML(inv) { const t = window.TEMPLATES[inv.template] || window.TEMPLATES.classic; return t.render(inv, H); }
  let previewRaf;
  // With several invoices extracted from one paste, the preview shows all of them in one scrolling column
  const stackMode = () => batch.length > 0 && !$('[data-modebody="paste"]').hidden && !$('[data-panel="details"]').hidden;
  function renderPreview() {
    cancelAnimationFrame(previewRaf);
    previewRaf = requestAnimationFrame(() => {
      const box = $('#pageScale'), wrap = $('#preview');
      if (stackMode()) {
        const top = wrap.scrollTop;
        wrap.classList.add('stack');
        box.style.transform = 'none'; box.style.height = 'auto'; box.style.width = 'auto'; wrap.style.height = '';
        box.innerHTML = batch.map((inv, i) => `<div class="stack-item${selBatch === i ? ' sel' : ''}${inv._include ? '' : ' off'}" data-stack="${i}">
          <div class="stack-cap"><b>${i + 1} / ${batch.length}</b> ${esc(inv.from.name || 'Unknown')} · ${gbp(totals(inv).total)}${inv.paid ? ' · Paid' : ''}${inv._include ? '' : ' · not included'}</div>
          <div class="stack-page">${renderInvoiceHTML(inv)}</div></div>`).join('');
        fitStack();
        wrap.scrollTop = top;
        updateStackLabel();
        return;
      }
      wrap.classList.remove('stack');
      box.innerHTML = renderInvoiceHTML(cur);
      fitPreview();
      $('#previewLabel').textContent = (editingId ? 'Editing ' : 'Live preview · ') + (cur.number || '');
    });
  }
  function fitStack() {
    const wrap = $('#preview');
    $$('#pageScale .stack-page').forEach(sp => {
      const page = sp.firstElementChild; if (!page) return;
      const s = (wrap.clientWidth - 32) / page.offsetWidth;
      page.style.transform = `scale(${s})`; page.style.transformOrigin = 'top left';
      sp.style.height = page.offsetHeight * s + 'px';
    });
  }
  function fitPreview() {
    if ($('#preview').classList.contains('stack')) return fitStack();
    const wrap = $('#preview'); const box = $('#pageScale'); const page = box.firstElementChild;
    if (!page || !wrap.clientWidth) return;
    const s = (wrap.clientWidth - 32) / page.offsetWidth;
    box.style.transform = `scale(${s})`;
    box.style.height = page.offsetHeight * s + 'px';
    box.style.width = page.offsetWidth + 'px';
    wrap.style.height = page.offsetHeight * s + 32 + 'px';
  }
  window.addEventListener('resize', fitPreview);
  $('#pageScale').addEventListener('click', e => {
    const it = e.target.closest('[data-stack]'); if (!it) return;
    const i = +it.dataset.stack;
    selBatch = selBatch === i ? -1 : i;
    $$('#pageScale [data-stack]').forEach(c => c.classList.toggle('sel', +c.dataset.stack === selBatch));
    $$('#extractResult [data-bi]').forEach(c => c.classList.toggle('sel', +c.dataset.bi === selBatch));
    const card = $(`#extractResult [data-bi="${i}"]`); if (card && selBatch === i) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    updateStackLabel();
  });

  let draftTimer;
  function onChange() {
    renderPreview();
    clearTimeout(draftTimer); draftTimer = setTimeout(() => window.Vault.saveDraft({ cur, editingId, numberTouched, schema: Hours.SCHEMA }), 400);
  }

  /* ---------- Finish step ---------- */
  // A £0 line is fine when it is marked as paid in advance (or no charge)
  const isFree = it => !!it.advance || /^(paid|prepaid|pre-paid|foc|no charge)\b/i.test(it.label || '');
  function problems(inv) {
    const p = [];
    if (!inv.from.name) p.push('Subcontractor name');
    if (!inv.number && !inv.legacy) p.push('Reference number');
    if (!inv.items.length) p.push('At least one work line');
    if (inv.items.some(i => !+i.price && !isFree(i))) p.push('Price on every line');
    return p;
  }
  function renderChecklist() {
    const t = totals(cur);
    const warn = [];
    if (!cur.from.accNo || !cur.from.sort) warn.push('Bank details incomplete');
    if (!cur.from.addr) warn.push('Subcontractor address empty');
    if (!cur.to.name) warn.push('Bill-to company empty');
    const dup = !cur.legacy && db.invoices.find(i => !i.legacy && i.number === cur.number && i.from.name === cur.from.name && i.id !== editingId);
    if (dup) warn.push(`Reference ${cur.number} already used for ${cur.from.name}`);
    if (!cur.legacy) overlapsFor(cur, editingId).forEach(o => warn.push(`Days already invoiced on ${o.inv.number}: ${o.dates.map(shortDate).join(', ')}`));
    const bad = problems(cur);
    $('#checkList').innerHTML = [
      `<div class="ok">${esc(cur.from.name || '?')} → ${esc(cur.to.name || '?')}</div>`,
      `<div class="ok">${esc(cur.number)} · ${longDate(cur.date)} · ${pl(cur.items.length, 'line')} · Total ${gbp(t.total)}${t.vatTotal ? ` incl. VAT ${gbp(t.vatTotal)}` : ' · No VAT'}</div>`,
      ...bad.map(b => `<div class="warn">Required: ${b}${b.startsWith('Price') ? ' <button type="button" class="btn small ghost" data-markadv>Mark £0 lines as paid in advance</button>' : ''}</div>`),
      ...warn.map(w => `<div class="warn">${esc(w)}</div>`)
    ].join('');
    $('#addToQueue').textContent = editingId ? 'Update invoice' : 'Add to queue';
  }

  document.addEventListener('click', e => {
    if (!e.target.closest('[data-markadv]')) return;
    let n = 0; cur.items.forEach(it => { if (!+it.price && !isFree(it)) { it.advance = true; it.label = 'Paid in advance'; n++; } });
    renderItems(); onChange(); renderChecklist(); toast(n ? `${n} line${n === 1 ? '' : 's'} marked as paid in advance` : 'No £0 lines found');
  });
  function remember(inv) {
    let sub = findSub(inv.from.name);
    if (!sub) { sub = { id: uid(), name: inv.from.name, rate: '', vat: '', aliases: [] }; db.subs.push(sub); }
    Object.assign(sub, { addr: inv.from.addr, accName: inv.from.accName, accNo: inv.from.accNo, sort: inv.from.sort });
    if (inv.from.phone) sub.phone = inv.from.phone;
    if (inv.from.email) sub.email = inv.from.email;
    const rate = Hours.dayRate((inv.items.find(it => !Hours.isMoney(it) && +it.price > 0) || {}).price);   // saved rates are per day
    if (!sub.rate && rate) sub.rate = rate;
    bumpNumber(inv, sub);
    if (inv.to.name && !db.clients.find(c => c.name === inv.to.name)) db.clients.push({ id: uid(), name: inv.to.name, addr: inv.to.addr });
    const c = db.clients.find(c => c.name === inv.to.name);
    if (c) { c.addr = inv.to.addr; db.settings.clientId = c.id; }
    inv.items.forEach(it => { if (it.site && !db.sites.find(s => s.code === it.site)) db.sites.push({ code: it.site, name: '' }); });
    inv.items.forEach(it => { const p = Hours.dayRate(it.price); if (p > 0 && !Hours.isMoney(it) && !db.rates.includes(p)) db.rates.push(p); });
    db.rates.sort((a, b) => a - b);
  }

  // New or removed invoices move every dependent view on: the timesheet jumps to the latest week and open tabs redraw
  function refreshViews() {
    window.Timesheet && window.Timesheet.reset(); window.Dashboard && window.Dashboard.reset();
    const open = (document.querySelector('.view:not([hidden])') || {}).dataset;
    const v = open && open.view;
    if (v === 'sheet' && window.Sheet) window.Sheet.render();
    if (v === 'pay' && window.Pay) window.Pay.render();
    if (v === 'home' && window.Home) window.Home.render();
    if (v === 'props' && window.Properties) window.Properties.render();
    if (v === 'timesheet' && window.Timesheet) window.Timesheet.render();
    if (v === 'dash' && window.Dashboard) window.Dashboard.render();
  }
  function commitCurrent() {
    const bad = problems(cur);
    if (bad.length) { toast('Missing: ' + bad.join(', ')); return null; }
    return commit(cur, editingId);
  }
  function commit(src, editingId) {
    const inv = JSON.parse(JSON.stringify(src));
    inv.items.forEach(it => delete it._priceSet);
    delete inv._fixes; delete inv._format; delete inv._warn; delete inv._ov; delete inv._ovAct;
    if (!inv.legacy && !editingId && (numberTaken(inv.number) || !numPart(inv.number))) inv.number = numberFor();   // never reuse a number
    if (!inv.legacy) remember(inv);   // past records never move the number sequence or add rates/sites
    if (editingId) {
      const i = db.invoices.findIndex(x => x.id === editingId);
      const old = db.invoices[i] || {};
      inv.id = editingId; inv.createdAt = old.createdAt; inv.downloadedAt = null; inv.selected = !inv.legacy; inv.archived = !!inv.legacy;
      db.invoices[i] = inv;
    } else {
      inv.id = uid(); inv.createdAt = new Date().toISOString(); inv.selected = true; inv.archived = false; inv.downloadedAt = null;
      db.invoices.push(inv);
    }
    saveNow(); updateBadge(); refreshViews();
    return inv;
  }
  // Ask what to do when days on this invoice are already on another numbered invoice
  function dupChoice(inv, ov) {
    const d = $('#dupDialog');
    $('#dupText').innerHTML = `${esc(inv.from.name)}: ${ov.map(ovText).join('; ')}. Adding it again would bill those days twice.`;
    $('#dupChoices').innerHTML = [
      ['cancel', 'Don’t add', 'btn ghost'],
      hasNewDays(inv, ov) ? ['new', 'Add only the new days', 'btn primary'] : null,
      ['all', 'Add as a new invoice anyway', 'btn'],
      ['replace', `Replace ${esc(ov[0].inv.number)} (keeps its number)`, 'btn']
    ].filter(Boolean).map(([v, l, c]) => `<button type="button" class="${c}" data-close="${v}">${l}</button>`).join('');
    d.returnValue = ''; d.showModal();
    return new Promise(res => { d.onclose = () => res(d.returnValue || 'cancel'); });
  }
  $('#addToQueue').addEventListener('click', async () => {
    let replacing = false;
    if (!cur.legacy) {
      const ov = overlapsFor(cur, editingId);
      if (ov.length) {
        const choice = await dupChoice(cur, ov);
        if (choice === 'cancel') return;
        if (choice === 'new') { const ds = ovDates(ov); cur.items = cur.items.filter(it => !it.date || !ds.has(it.date)); if (!cur.items.length) return toast('Every day was already invoiced, so nothing was added'); }
        if (choice === 'replace') { const t = ov[0].inv; editingId = t.id; cur.number = t.number; numberTouched = true; cur.paid = t.paid; if (t.paidDate) cur.paidDate = t.paidDate; replacing = true; }
      }
    }
    const wasEditing = editingId;
    const inv = commitCurrent(); if (!inv) return;
    toast(`${inv.number} for ${inv.from.name} ${wasEditing ? (replacing ? 'replaced (same number)' : 'updated') : 'queued'}`);
    resetCurrent(); setMode('paste');
    if (batch.length) { renderBatch(); toast(`${inv.number} queued · ${batch.length} more from your paste below`); }
    else { $('#pasteBox').value = ''; $('#extractResult').hidden = true; }
    if (wasEditing) showTab('queue');
  });
  $('#downloadCurrent').addEventListener('click', async () => {
    const bad = problems(cur); if (bad.length) return toast('Missing: ' + bad.join(', '));
    await downloadInvoices([cur], 'separate');
  });

  /* ---------- Queue ---------- */
  function updateBadge() { $('#queueCount').textContent = db.invoices.filter(i => !i.archived && !i.downloadedAt).length; }
  function queueItems() {
    const st = db.settings.qStatus || 'all';
    return db.invoices.filter(i => ($('#showArchived').checked || !i.archived) && (st === 'all' || (st === 'paid') === !!i.paid)).slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')); }
  // Work dates should sit just before the invoice date. When they don't (a wrong year), whole weeks are added or
  // taken off, so every weekday stays the same, until the last work day is the latest one on or before the invoice date.
  const workDates = inv => inv.items.map(i => i.date || i.week).filter(Boolean).sort();
  const workRange = inv => { const d = workDates(inv); return d.length ? (d.length > 1 && d[0] !== d[d.length - 1] ? `${shortDate(d[0])} to ${shortDate(d[d.length - 1])}` : shortDate(d[0])) : ''; };
  const dayDiff = (a, b) => Math.round((new Date(a + 'T00:00:00Z') - new Date(b + 'T00:00:00Z')) / 864e5);
  function dateShift(inv) {
    if (inv.legacy || !inv.date) return 0;
    const d = workDates(inv); if (!d.length) return 0;
    const first = dayDiff(d[0], inv.date), last = dayDiff(d[d.length - 1], inv.date);
    if (last <= 7 && first >= -84) return 0;   // already plausible
    return Math.floor((2 - last) / 7);         // largest whole-week shift that keeps the last day within 2 days after the invoice date
  }
  function applyShift(inv, k) {
    const mv = d => (d ? P.addDays(d, 7 * k) : d);
    inv.items.forEach(it => { it.date = mv(it.date); if (it.week) it.week = mv(it.week); }); inv.weekStart = mv(inv.weekStart);
  }
  function renderDateCheck() {
    const box = $('#dateCheck'); if (!box) return;
    const bad = db.invoices.map(i => ({ i, k: dateShift(i) })).filter(x => x.k);
    box.hidden = !bad.length;
    box.innerHTML = bad.length ? `<b>${bad.length} invoice${bad.length === 1 ? ' has' : 's have'} work dates that do not line up with the invoice date</b> (usually a wrong year).
      <ul class="datecheck">${bad.map(({ i, k }) => { const d = workDates(i); const to = d.map(x => P.addDays(x, 7 * k)); return `<li data-id="${i.id}"><span><b>${esc(i.number)}</b> ${esc(i.from.name)} · invoice ${shortDate(i.date)} · work ${shortDate(d[0])}${d.length > 1 ? '–' + shortDate(d[d.length - 1]) : ''} → <b>${shortDate(to[0])}${to.length > 1 ? '–' + shortDate(to[to.length - 1]) : ''}</b></span> <button type="button" class="btn small" data-fixdate>Apply</button> <button type="button" class="btn small ghost" data-act="edit">Edit</button></li>`; }).join('')}</ul>
      <button type="button" class="btn small primary" id="fixAllDates">Apply all ${bad.length}</button>` : '';
  }
  document.addEventListener('click', e => {
    const one = e.target.closest('[data-fixdate]'), all = e.target.closest('#fixAllDates');
    if (!one && !all) return;
    const list = one ? [db.invoices.find(i => i.id === one.closest('li').dataset.id)] : db.invoices.filter(i => dateShift(i));
    list.forEach(i => { const k = dateShift(i); if (k) applyShift(i, k); });
    saveNow(); renderQueue(); refreshViews(); toast(`${list.length} invoice${list.length === 1 ? '' : 's'} corrected`);
  });
  $('#dateCheck').addEventListener('click', e => { const b = e.target.closest('[data-act="edit"]'); if (b) { const inv = db.invoices.find(i => i.id === b.closest('li').dataset.id); if (inv) loadForEdit(inv); } });
  // Totals across the top of Invoices: what is unpaid, the oldest one, and what was paid in the last 30 days
  function renderQueueBand() {
    const live = db.invoices.filter(i => !i.legacy), today = todayISO();
    const unpaid = live.filter(i => !i.paid), owed = unpaid.reduce((s, i) => s + totals(i).total, 0);
    const oldest = unpaid.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
    const ago = oldest ? Math.max(0, Math.round((Date.parse(today) - Date.parse(oldest.date)) / 864e5)) : 0;
    const cutoff = P.addDays(today, -30), paid = live.filter(i => i.paid && (i.paidDate || i.date) >= cutoff);
    const paidSum = paid.reduce((s, i) => s + totals(i).total, 0);
    $('#queueBand').innerHTML = live.length ? `
      <div class="band-item lead"><small>Unpaid</small><b>${gbp(owed)}</b><span>${unpaid.length} invoice${unpaid.length === 1 ? '' : 's'}</span></div>
      <div class="band-item"><small>Oldest unpaid</small><b>${oldest ? ago + '<em>day' + (ago === 1 ? '' : 's') + '</em>' : '–'}</b><span>${oldest ? esc(oldest.number) + ' · ' + esc(canonSub(oldest.from.name)) : 'Nothing outstanding'}</span></div>
      <div class="band-item"><small>Paid in the last 30 days</small><b>${gbp(paidSum)}</b><span>${paid.length} invoice${paid.length === 1 ? '' : 's'}</span></div>` : '';
  }
  const weekOpen = {};          // which weeks are open on the Invoices page
  let oldCutoff = '', bulkUndo = [];
  function renderQueue() {
    const items = queueItems();
    renderQueueBand();
    $('#queueEmpty').hidden = items.length > 0;
    renderDateCheck();
    const runs = {}; db.invoices.filter(i => !i.legacy && i.batch).forEach(i => { (runs[i.batch] = runs[i.batch] || []).push(i); });
    const runOrder = Object.keys(runs).sort((a, b) => (runs[a][0].batchAt || '').localeCompare(runs[b][0].batchAt || ''));
    const runPill = inv => { if (inv.legacy || !inv.batch || !runs[inv.batch]) return ''; const g = runs[inv.batch], at = new Date(inv.batchAt || g[0].createdAt); return ` · <span class="pill" title="Created together in one batch">Batch ${runOrder.indexOf(inv.batch) + 1} · ${g.length} invoices${isNaN(at) ? '' : ' · ' + at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>`; };
    const rowHtml = inv => {
      const t = totals(inv);
      const days = inv.items.map(i => i.date).filter(Boolean).sort();
      return `<li data-id="${inv.id}">
        <label class="toggle" title="Include in download"><input type="checkbox" data-sel${inv.selected ? ' checked' : ''}><span></span></label>
        <div class="q-main"><b>${esc(inv.number || 'Past record')} · ${esc(inv.from.name)}</b>
          <span>${longDate(inv.date)}${days.length ? ` · work ${shortDate(days[0])}–${shortDate(days[days.length - 1])}` : (inv.items.find(i => i.week) ? ` · week of ${shortDate(inv.items.find(i => i.week).week)}` : '')}
          ${inv.legacy && inv.number ? ' · <span class="pill">Past record</span>' : ''}${runPill(inv)}${inv.downloadedAt ? ' · <span class="pill ok">Downloaded</span>' : ''}${inv.archived ? ' · <span class="pill">Archived</span>' : ''}</span></div>
        <div class="q-amt">${gbp(t.total)}</div>
        <div class="q-act">
          ${inv.paid ? `<button class="pill paid pay-btn" data-act="paid" title="Change paid date or mark unpaid">Paid ${inv.paidDate ? shortDate(inv.paidDate) : ''}</button>`
            : `<button class="btn small pay-btn unpaid" data-act="paid" title="Mark as paid">Mark paid</button>`}
          ${dateShift(inv) ? `<button class="btn small danger ghost" data-act="shift" title="Work dates do not line up with the invoice date">Fix dates</button>` : ''}
          <button class="btn small ghost" data-act="pdf" title="Download">PDF</button>
          <button class="btn small ghost" data-act="edit">Edit</button>
          <button class="btn small ghost" data-act="dup" title="Copy for next week">Copy</button>
          <button class="x" data-act="del" title="Delete">×</button>
        </div></li>`;
    };
    // grouped by the week the work was done; the latest three weeks start open
    const weekOf = inv => { const d = inv.items.map(i => i.date).filter(Boolean).sort()[0] || (inv.items.find(i => i.week) || {}).week || inv.date; return P.mondayOf(d); };
    const groups = new Map(); items.forEach(inv => { const k = weekOf(inv); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(inv); });
    $('#queueList').innerHTML = [...groups.keys()].sort().reverse().map((k, gi) => {
      const list = groups.get(k), total = list.reduce((a, i) => a + totals(i).total, 0), unpaid = list.filter(i => !i.paid).length;
      if (!(k in weekOpen)) weekOpen[k] = gi < 3;
      return `<li class="q-group"><button type="button" class="q-gh" data-grp="${k}" aria-expanded="${weekOpen[k]}"><span class="q-chev" aria-hidden="true"></span><b>Week of ${longDate(k)}</b><span class="muted">${pl(list.length, 'invoice')} · ${gbp(total)}</span>${unpaid ? `<span class="tag-state warn">${unpaid} unpaid</span>` : '<span class="tag-state ok">All paid</span>'}</button></li>` + (weekOpen[k] ? list.map(rowHtml).join('') : '');
    }).join('');
    $('#selectAll').checked = items.length > 0 && items.every(i => i.selected);
    const qs = db.settings.qStatus || 'all'; $$('#qStatus button').forEach(b => b.classList.toggle('active', b.dataset.v === qs));
    const owed = db.invoices.filter(i => !i.paid);
    $('#queueEmpty').textContent = db.invoices.length ? 'Nothing matches this view.' : 'No invoices yet. Make one in Week.';
    const picked = items.filter(i => i.selected), pickedSum = picked.reduce((a, i) => a + totals(i).total, 0);
    $('#bulkInfo').textContent = picked.length ? `${picked.length} selected · ${gbp(pickedSum)}` : 'Nothing selected';
    $('#bulkBar').hidden = !items.length;
    renderOldUnpaid();
    $('#markSelPaid').disabled = !items.some(i => i.selected && !i.paid);
    $('#delSel').disabled = !items.some(i => i.selected);
    $('#queueCount').title = `${owed.length} unpaid`;
    const m = db.settings.dlMode; $$('#dlMode button').forEach(b => b.classList.toggle('active', b.dataset.v === m));
    updateBadge();
  }
  $('#showArchived').addEventListener('change', renderQueue);
  $('#queueList').addEventListener('click', e => { const g = e.target.closest('[data-grp]'); if (!g) return; weekOpen[g.dataset.grp] = !weekOpen[g.dataset.grp]; renderQueue(); });

  // Unpaid invoices from before a date: if they were paid but never marked, mark them in one go (and undo it)
  function renderOldUnpaid() {
    const box = $('#oldUnpaid'); if (!box) return;
    if (bulkUndo.length) { box.hidden = false; box.innerHTML = `<span>Marked ${pl(bulkUndo.length, 'invoice')} as paid.</span> <button type="button" class="btn small" id="undoOld">Undo</button>`; return; }
    const cutoff = oldCutoff || P.addDays(P.mondayOf(todayISO()), -14);
    const old = db.invoices.filter(i => !i.legacy && !i.paid && i.date < cutoff);
    if (!old.length) { box.hidden = true; return; }
    const sum = old.reduce((a, i) => a + totals(i).total, 0);
    box.hidden = false;
    box.innerHTML = `<span><b>${pl(old.length, 'invoice')} (${gbp(sum)}) unpaid, dated before</b> <input type="date" id="oldCut" value="${cutoff}" aria-label="Dated before"> If they were paid, mark them all at once. The paid date is set to the invoice date.</span> <button type="button" class="btn small" id="markOld">Mark ${old.length} as paid</button>`;
  }
  $('#oldUnpaid').addEventListener('change', e => { if (e.target.id === 'oldCut' && e.target.value) { oldCutoff = e.target.value; renderOldUnpaid(); } });
  $('#oldUnpaid').addEventListener('click', async e => {
    if (e.target.id === 'undoOld') { bulkUndo.forEach(id => { const i = db.invoices.find(x => x.id === id); if (i) { i.paid = false; delete i.paidDate; } }); bulkUndo = []; saveNow(); renderQueue(); refreshViews(); return; }
    if (e.target.id !== 'markOld') return;
    const cutoff = oldCutoff || P.addDays(P.mondayOf(todayISO()), -14);
    const old = db.invoices.filter(i => !i.legacy && !i.paid && i.date < cutoff), sum = old.reduce((a, i) => a + totals(i).total, 0);
    if (!(await ask(`Mark ${pl(old.length, 'invoice')} (${gbp(sum)}) dated before ${longDate(cutoff)} as paid? Each paid date is set to its invoice date. You can undo this straight after.`, 'Mark as paid'))) return;
    old.forEach(i => { i.paid = true; i.paidDate = i.date; });
    bulkUndo = old.map(i => i.id);
    saveNow(); renderQueue(); refreshViews();
  });
  $('#qStatus').addEventListener('click', e => { const v = e.target.dataset.v; if (v) { db.settings.qStatus = v; save(); renderQueue(); } });
  // Delete invoices; if the newest numbers are deleted, the next invoice reuses them
  function deleteInvoices(list) {
    const gone = new Set(list);
    db.invoices = db.invoices.filter(i => !gone.has(i));
    const numOf = i => +(String(i.number).match(/(\d+)\s*$/) || [])[1] || 0;
    const top = Math.max(0, ...db.invoices.filter(i => !i.legacy).map(numOf));   // past-record references never count
    const before = db.settings.nextNo;
    if (list.some(i => !i.legacy && numOf(i) === before - 1)) db.settings.nextNo = top + 1;
    saveNow(); renderQueue(); fillForm(); refreshViews();
    if (!editingId && !numberTouched) { cur.number = numberFor(); fillForm(); renderPreview(); }
    toast(`${pl(list.length, 'invoice')} deleted${db.settings.nextNo !== before ? ` · next number ${numberFor()}` : ''}`, 4000);
  }
  $('#delSel').addEventListener('click', async () => {
    const list = queueItems().filter(i => i.selected);
    if (!list.length) return toast('Toggle on the invoices to delete');
    if (await ask(`Delete ${pl(list.length, 'invoice')}: ${list.map(i => i.number).join(', ')}? They also leave the dashboard.`, 'Delete')) deleteInvoices(list);
  });
  $('#markSelPaid').addEventListener('click', () => markPaidFlow(queueItems().filter(i => i.selected && !i.paid)));

  // Mark one or several invoices paid (with a date), or back to unpaid
  async function markPaidFlow(list) {
    if (!list.length) return toast('Select at least one unpaid invoice');
    const d = $('#paidDialog'), one = list.length === 1 ? list[0] : null;
    const total = list.reduce((a, i) => a + totals(i).total, 0);
    $('#paidTitle').textContent = one ? `${one.number} · ${one.from.name}` : `Mark ${list.length} invoices paid`;
    $('#paidText').textContent = `${gbp(total)}${one ? '' : ' in total'}. The PDF will show PAID and a zero balance.`;
    $('#paidOn').value = (one && one.paidDate) || todayISO();
    $('#paidUndo').hidden = !list.some(i => i.paid);
    d.returnValue = ''; d.showModal();
    const res = await new Promise(r => { d.onclose = () => r(d.returnValue); });
    if (res === 'ok') list.forEach(i => { i.paid = true; i.paidDate = $('#paidOn').value || todayISO(); });
    else if (res === 'unpaid') list.forEach(i => { i.paid = false; delete i.paidDate; });
    else return;
    saveNow(); renderQueue();
    if (!$('[data-view="dash"]').hidden && window.Dashboard) window.Dashboard.render();
    toast(res === 'ok' ? `${pl(list.length, 'invoice')} marked paid` : 'Marked unpaid');
  }
  window.IM.markPaidFlow = markPaidFlow;
  $('#queueList').addEventListener('change', e => {
    if (!e.target.hasAttribute('data-sel')) return;
    const inv = db.invoices.find(i => i.id === e.target.closest('li').dataset.id); inv.selected = e.target.checked; save(); renderQueue();
  });
  $('#queueList').addEventListener('click', async e => {
    const act = e.target.dataset.act; if (!act) return;
    const inv = db.invoices.find(i => i.id === e.target.closest('li').dataset.id);
    if (act === 'del') { if (await ask(`Delete ${inv.number} for ${inv.from.name}? It will also leave the dashboard.`, 'Delete')) deleteInvoices([inv]); }
    if (act === 'edit') { loadForEdit(inv); }
    if (act === 'shift') { const k = dateShift(inv); if (k && await ask(`${inv.number}: work dates ${workRange(inv)} do not line up with the invoice date ${shortDate(inv.date)}. Move them ${Math.abs(k)} week${Math.abs(k) === 1 ? '' : 's'} ${k > 0 ? 'later' : 'earlier'}, keeping the weekdays?`, 'Move dates')) { applyShift(inv, k); saveNow(); renderQueue(); toast(`${inv.number} dates moved`); } }
    if (act === 'paid') { await markPaidFlow([inv]); }
    if (act === 'pdf') { await downloadInvoices([inv], 'separate'); }
    if (act === 'dup') {
      const sub = findSub(inv.from.name);
      cur = JSON.parse(JSON.stringify(inv)); cur.id = uid(); editingId = null; numberTouched = false;
      cur.number = numberFor(sub); cur.date = todayISO(); cur.due = '';
      cur.weekStart = P.addDays(inv.weekStart || P.mondayOf(inv.items[0]?.date || todayISO()), 7);
      cur.items = cur.items.map(it => ({ ...it, date: it.date ? P.addDays(it.date, 7) : '' }));
      delete cur.createdAt; delete cur.downloadedAt; delete cur.legacy; delete cur.batch;
      fillForm(); onChange(); showTab('create'); setMode('form'); showStep('details');
      toast('Copied with dates moved +1 week');
    }
  });
  // "Back to pasted text" in the form: returns to step 1 with the text this invoice was extracted from
  function updateBackToPaste() { const b = $('#backToPaste'); if (b) b.hidden = !(cur.src || $('#pasteBox').value.trim()); }
  document.addEventListener('click', e => {
    if (!e.target.closest('#backToPaste')) return;
    if (cur.src && !$('#pasteBox').value.trim()) $('#pasteBox').value = cur.src;
    setMode('paste'); showStep('details'); $('#pasteBox').focus();
  });
  function loadForEdit(inv) {
    cur = JSON.parse(JSON.stringify(inv)); editingId = inv.id; numberTouched = true;
    cur.vatAll = cur.vatAll || cur.items[0]?.vat || 'none';
    if (cur.src) $('#pasteBox').value = cur.src;
    fillForm(); onChange(); showTab('create'); setMode('form'); showStep('details'); updateBackToPaste();
  }
  window.IM.loadForEdit = loadForEdit;
  $('#selectAll').addEventListener('change', e => { queueItems().forEach(i => (i.selected = e.target.checked)); save(); renderQueue(); });
  $('#dlMode').addEventListener('click', e => { const v = e.target.dataset.v; if (v) { db.settings.dlMode = v; save(); renderQueue(); } });
  $('#archiveDone').addEventListener('click', () => { let n = 0; db.invoices.forEach(i => { if (i.downloadedAt && !i.archived) { i.archived = true; i.selected = false; n++; } }); save(); renderQueue(); toast(n ? `${n} archived (still counted in Dashboard)` : 'Nothing downloaded yet'); });
  $('#downloadBtn').addEventListener('click', async () => {
    const sel = queueItems().filter(i => i.selected);
    if (!sel.length) return toast('Toggle on at least one invoice');
    await downloadInvoices(sel, db.settings.dlMode);
    renderQueue();
  });

  /* ---------- PDF ---------- */
  const fileName = inv => `${inv.number || 'Past record ' + inv.date} - ${(inv.from.name || '').trim().replace(/\s+/g, ' ') || 'Invoice'}`.replace(/[\\/:*?"<>|]/g, '') + '.pdf';
  async function invoiceCanvas(inv, scale = 2.5) {
    const stage = $('#pdfStage');
    stage.innerHTML = renderInvoiceHTML(inv);
    const page = stage.firstElementChild;
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const canvas = await window.html2canvas(page, { scale, backgroundColor: '#ffffff', useCORS: true, logging: false });
    stage.innerHTML = '';
    return canvas;
  }
  window.IM.invoiceCanvas = invoiceCanvas;
  async function invoicePdfBlob(inv) {
    const stage = $('#pdfStage');
    const canvas = await invoiceCanvas(inv);
    const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    pdf.setProperties({ title: `${inv.number} - ${inv.from.name}`, author: inv.from.name, subject: 'Invoice' });
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0, 210, 297);
    stage.innerHTML = '';
    return pdf.output('blob');
  }
  // In a claude.ai artifact, files go through the viewer's save prompt; elsewhere a normal download link.
  const dlReady = window.claude && window.claude.use ? window.claude.use('downloads').catch(() => null) : Promise.resolve(null);
  async function saveBlob(blob, name) {
    const cap = await dlReady;
    if (cap) {
      try { await cap.save({ filename: name, data: blob }); return true; }
      catch (e) { if (e && e.code !== 'declined') toast('Could not save ' + name + ': ' + (e.message || e.code), 5000); return false; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return true;
  }
  // Open the saved invoice here, as it would appear in its PDF, without downloading anything
  let viewing = null;
  function viewInvoice(inv) {
    viewing = inv; $('#ivTitle').textContent = `${inv.number || 'Past record'} · ${inv.from.name}`;
    $('#ivBody').innerHTML = `<div class="iv-sizer">${renderInvoiceHTML(inv)}</div>`;
    $('#ivEdit').hidden = !!inv.legacy;
    $('#invView').showModal();
    requestAnimationFrame(() => { const w = $('#ivBody').firstElementChild, page = w.firstElementChild, k = Math.min(1, ($('#ivBody').clientWidth - 8) / page.offsetWidth); page.style.transformOrigin = 'top left'; page.style.transform = `scale(${k})`; w.style.height = page.offsetHeight * k + 'px'; });
  }
  $('#ivClose').addEventListener('click', () => $('#invView').close());
  $('#ivPdf').addEventListener('click', () => viewing && downloadInvoices([viewing], 'separate', { mark: false }));
  $('#ivEdit').addEventListener('click', () => { if (viewing) { $('#invView').close(); window.IM.loadForEdit(viewing); } });
  window.IM.viewInvoice = viewInvoice;
  window.IM.saveBlob = saveBlob; window.IM.fileName = fileName;
  window.IM.downloadInvoices = downloadInvoices; window.IM.toast = toast;
  async function downloadInvoices(list, mode, opts = {}) {
    if (!window.html2canvas || !window.jspdf) { toast('PDF library did not load. Reload the page and try again.', 5000); return; }
    const btns = $$('#downloadBtn, #downloadCurrent'); btns.forEach(b => (b.disabled = true));
    try {
      if (mode === 'zip' && list.length > 1) {
        if (!window.JSZip) throw new Error('ZIP library not loaded');
        const zip = new JSZip();
        for (const [i, inv] of list.entries()) { toast(`Building ${i + 1}/${list.length}…`, 60000); zip.file(fileName(inv), await invoicePdfBlob(inv)); }
        if (!(await saveBlob(await zip.generateAsync({ type: 'blob' }), `Invoices ${todayISO()}.zip`))) return;
      } else {
        for (const [i, inv] of list.entries()) {
          toast(`Building ${i + 1}/${list.length}…`, 60000);
          await saveBlob(await invoicePdfBlob(inv), fileName(inv));
          if (list.length > 1) await new Promise(r => setTimeout(r, 400));
        }
      }
      const now = new Date().toISOString();
      if (opts.mark !== false) list.forEach(inv => { const s = db.invoices.find(i => i.id === inv.id); if (s) s.downloadedAt = now; });
      saveNow(); updateBadge();
      toast(`Downloaded ${list.length} invoice${list.length > 1 ? 's' : ''}`);
    } catch (err) { console.error(err); toast('PDF failed: ' + err.message, 5000); }
    finally { btns.forEach(b => (b.disabled = false)); }
  }

  /* ---------- Subcontractors tab ---------- */
  function subStats(sub) {
    const inv = db.invoices.filter(i => canonSub(i.from.name).toLowerCase() === sub.name.toLowerCase());
    return { count: inv.length, total: inv.reduce((s, i) => s + totals(i).total, 0), owed: inv.filter(i => !i.paid).reduce((s, i) => s + totals(i).total, 0), days: inv.reduce((s, i) => s + i.items.reduce((a, it) => a + Hours.unitsOf(it), 0), 0) };
  }
  // The same person saved twice with the words in a different order ("Pisklov Oleksandr" / "Oleksandr Pisklov")
  const nameSet = n => String(n).toLowerCase().replace(/[^a-z\u0400-\u04ff ]/g, '').split(/\s+/).filter(Boolean).sort().join(' ');
  function dupGroups() {
    const g = {}; db.subs.forEach(s => { const k = nameSet(s.name); if (k) (g[k] = g[k] || []).push(s); });
    return Object.values(g).filter(a => a.length > 1);
  }
  const subWeight = s => db.invoices.filter(i => findSub(i.from.name) === s).length * 10 + ['addr', 'accNo', 'sort', 'rate', 'phone', 'email'].filter(k => s[k]).length;
  function renderDupSubs() {
    const box = $('#dupSubsBanner'); if (!box) return;
    const gs = dupGroups(); box.hidden = !gs.length;
    box.innerHTML = gs.length ? `<b>Saved twice with the words in a different order</b>` + gs.map((a, gi) => `<div class="dupsub" data-g="${gi}"><span>${a.map(s => `<b>${esc(s.name)}</b> (${db.invoices.filter(i => findSub(i.from.name) === s).length} invoices${s.accNo ? ', bank details' : ', no bank details'})`).join(' and ')}. Merge into one and keep the name:</span>${a.map(s => `<button type="button" class="btn small" data-mergename="${esc(s.name)}">${esc(s.name)}</button>`).join('')}</div>`).join('') : '';
  }
  $('#dupSubsBanner').addEventListener('click', e => {
    const b = e.target.closest('[data-mergename]'); if (!b) return;
    const grp = dupGroups()[+b.closest('[data-g]').dataset.g]; if (!grp) return;
    const name = b.dataset.mergename;
    const keep = grp.slice().sort((x, y) => subWeight(y) - subWeight(x))[0], others = grp.filter(s => s !== keep);
    const names = new Set(grp.flatMap(s => [s.name, ...(s.aliases || [])]).map(n => n.toLowerCase()));
    let moved = 0;
    db.invoices.forEach(i => { if (names.has(String(i.from.name).toLowerCase())) { if (i.from.accName === i.from.name || !i.from.accName) i.from.accName = name; if (i.from.name !== name) { i.from.name = name; moved++; } } });
    others.forEach(o => { ['addr', 'accName', 'accNo', 'sort', 'rate', 'vat', 'phone', 'email', 'notes'].forEach(k => { if (!keep[k] && o[k]) keep[k] = o[k]; }); });
    keep.aliases = [...new Set([...grp.flatMap(s => [s.name, ...(s.aliases || [])])])].filter(n => n.toLowerCase() !== name.toLowerCase());
    if (!keep.accName || names.has(String(keep.accName).toLowerCase())) keep.accName = name;   // an account name that was just the person's name follows the rename
    keep.name = name;
    db.subs = db.subs.filter(s => !others.includes(s)); window.IM.db.subs = db.subs;
    saveNow(); renderSubs(); fillSelects(); refreshViews(); toast(`Merged into ${name}${moved ? `, ${moved} invoice${moved === 1 ? '' : 's'} updated` : ''}`, 5000);
  });
  function renderSubs() {
    renderUnsaved(); renderDupSubs();
    const q = $('#subSearch').value.trim().toLowerCase();
    const list = db.subs.filter(s => !q || JSON.stringify(s).toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
    $('#subList').innerHTML = list.length ? `<table class="data ledger-table subs-table">
      <thead><tr><th>Subcontractor</th><th>Bank</th><th class="r">Rate</th><th class="r">Invoices</th><th class="r">Days</th><th class="r">Total</th><th class="r">Unpaid</th><th></th></tr></thead>
      <tbody>${list.map(s => {
        const st = subStats(s);
        return `<tr class="sub-row" data-id="${s.id}">
          <th scope="row"><b>${esc(s.name)}</b><span class="cell-sub">${esc((s.addr || 'No address').replace(/\n/g, ', '))}${(s.aliases || []).length ? ' · also ' + esc(s.aliases.join(', ')) : ''}</span></th>
          <td class="mono">${s.accNo ? esc(s.accNo) + '<span class="cell-sub">' + esc(s.sort || '') + '</span>' : '<span class="muted">Not saved</span>'}</td>
          <td class="r">${s.rate ? gbp(s.rate) : '<span class="muted">None</span>'}${s.vat && s.vat !== 'none' ? `<span class="cell-sub">${vatLabel(s.vat)}</span>` : ''}</td>
          <td class="r">${st.count}</td><td class="r">${Hours.trim(st.days)}</td><td class="r">${gbp(st.total)}</td>
          <td class="r${st.owed ? ' owed-txt' : ''}">${st.owed ? '<b>' + gbp(st.owed) + '</b>' : gbp(0)}</td>
          <td class="r nowrap"><button class="btn small ghost" data-sact="edit">Edit</button><button class="btn small" data-sact="new">New invoice</button></td>
        </tr>`;
      }).join('')}</tbody></table>` : '<p class="muted">No subcontractors yet. Add one, or they are saved automatically when you queue an invoice.</p>';
  }
  $('#subSearch').addEventListener('input', renderSubs);

  // Quick add: extract one or many subcontractors from pasted text
  const SUB_FIELDS = ['name', 'addr', 'accName', 'accNo', 'sort', 'rate', 'phone', 'email'];
  function subFromText(text) {
    const r = P.parse(text, { ...db, subs: [] });
    const f = { ...r.from, rate: r.rate || '' };
    if (!f.accName && f.name) f.accName = f.name;
    return f;
  }
  let subBatch = [];
  function renderSubBatch() {
    const box = $('#subExtractResult');
    box.hidden = !subBatch.length;
    if (!subBatch.length) return;
    const n = subBatch.filter(x => x._include).length;
    box.innerHTML = `<div class="small muted">Found ${pl(subBatch.length, 'subcontractor')}</div><div class="batch">${subBatch.map((c, i) => {
      const miss = [['Name', c.name], ['Address', c.addr], ['Account no.', c.accNo], ['Sort code', c.sort], ['Rate', c.rate]].filter(x => !x[1]).map(x => x[0]);
      const existing = findSub(c.name);
      return `<div class="batch-item sub-cand" data-si="${i}">
        <label class="toggle"><input type="checkbox" data-sinc${c._include ? ' checked' : ''}${c.name ? '' : ' disabled'}><span></span></label>
        <div><b>${esc(c.name || 'No name found')}</b>${existing ? ' <span class="pill">updates saved</span>' : ' <span class="pill ok">new</span>'}
          <div class="muted">${esc([(c.addr || '').replace(/\n/g, ', '), c.accNo && c.sort ? c.accNo + ' · ' + c.sort : '', c.rate ? '£' + money(c.rate) + '/day' : '', c.phone, c.email].filter(Boolean).join(' · '))}</div>
          ${miss.length ? `<div class="chips">${miss.map(m => `<span class="chip miss">${m}</span>`).join('')}</div>` : ''}</div>
        <button class="btn small ghost" data-sact2="edit">Edit</button>
        <button class="x" data-sact2="del" title="Remove">×</button></div>`;
    }).join('')}</div>
    <div class="batch-bar"><span></span><button class="btn small primary" id="subSaveAll"${n ? '' : ' disabled'}>Save ${n} subcontractor(s)</button></div>`;
  }
  function upsertSub(c) {
    const data = {};
    SUB_FIELDS.forEach(k => { if (c[k] !== undefined && c[k] !== '') data[k] = c[k]; });
    if (data.sort) data.sort = fmtSort(data.sort);
    if (data.rate) data.rate = +data.rate;
    const s = findSub(c.name);
    if (s) Object.assign(s, data); else db.subs.push({ id: uid(), vat: '', aliases: [], notes: '', accName: c.name, ...data });
    if (data.rate && !db.rates.includes(data.rate)) { db.rates.push(data.rate); db.rates.sort((a, b) => a - b); }
  }
  $('#subExtract').addEventListener('click', () => {
    const text = $('#subPaste').value.trim();
    if (!text) return toast('Paste some details first');
    const { header, segments } = P.splitBatch(text, { subs: [] });
    const parts = segments.length > 1 ? segments.map(sg => (header ? header + '\n' + sg : sg)) : [text];
    const found = parts.map(subFromText);
    if (found.length === 1) {
      const c = found[0];
      openSubDialog(findSub(c.name) || null, c);
      return;
    }
    subBatch = found.map(c => ({ ...c, _include: !!c.name }));
    renderSubBatch();
  });
  $('#subPasteClear').addEventListener('click', () => { $('#subPaste').value = ''; subBatch = []; renderSubBatch(); });
  $('#subExtractResult').addEventListener('change', e => { if (e.target.hasAttribute('data-sinc')) { subBatch[e.target.closest('[data-si]').dataset.si]._include = e.target.checked; renderSubBatch(); } });
  $('#subExtractResult').addEventListener('click', e => {
    const row = e.target.closest('[data-si]'), a = e.target.dataset.sact2;
    if (row && a === 'del') { subBatch.splice(+row.dataset.si, 1); renderSubBatch(); }
    if (row && a === 'edit') { const [c] = subBatch.splice(+row.dataset.si, 1); renderSubBatch(); openSubDialog(findSub(c.name) || null, c); }
    if (e.target.id === 'subSaveAll') {
      const picked = subBatch.filter(c => c._include && c.name);
      picked.forEach(upsertSub);
      subBatch = subBatch.filter(c => !picked.includes(c));
      if (!subBatch.length) $('#subPaste').value = '';
      saveNow(); renderSubBatch(); renderSubs(); fillSelects();
      toast(`${pl(picked.length, 'subcontractor')} saved`);
    }
  });
  $('#subDlgFill').addEventListener('click', () => {
    const text = $('#subDlgPaste').value.trim(); if (!text) return;
    const c = subFromText(text), f = $('#subForm');
    let n = 0;
    SUB_FIELDS.forEach(k => { if (c[k]) { f[k].value = k === 'sort' ? fmtSort(c[k]) : c[k]; n++; } });
    $('#subDlgPaste').value = ''; f.querySelector('.paste-fill').open = false;
    toast(n ? `Filled ${pl(n, 'field')}. Check and save.` : 'Nothing recognised');
  });
  $('#addSub').addEventListener('click', () => openSubDialog(null));
  $('#subList').addEventListener('click', e => {
    const a = e.target.dataset.sact; if (!a) return;
    const s = db.subs.find(x => x.id === e.target.closest('.sub-row').dataset.id);
    if (a === 'edit') openSubDialog(s);
    if (a === 'new') {
      cur = blankInvoice({ weekStart: cur.weekStart, to: cur.to, template: cur.template }); editingId = null; numberTouched = false;
      applySub(s); fillForm(); onChange(); showTab('create'); setMode('form'); showStep('details');
    }
  });
  let editingSub = null;
  function openSubDialog(s, prefill) {
    editingSub = s;
    const f = $('#subForm'); f.reset();
    f.querySelector('.paste-fill').open = false;
    f.vat.innerHTML = vatOptionsHtml((s && s.vat) || db.settings.vat);
    $('#subDialogTitle').textContent = s ? 'Edit subcontractor' : 'New subcontractor';
    $('#subDelete').hidden = !s;
    if (s) for (const k of ['name', 'addr', 'accName', 'accNo', 'sort', 'rate', 'phone', 'email', 'notes']) f[k].value = s[k] ?? '';
    f.aliases.value = s ? (s.aliases || []).join(', ') : '';
    if (prefill) SUB_FIELDS.forEach(k => { if (prefill[k]) f[k].value = k === 'sort' ? fmtSort(prefill[k]) : prefill[k]; });
    $('#subDialog').showModal(); f.name.focus();
  }
  $('#subForm').sort.addEventListener('blur', e => (e.target.value = fmtSort(e.target.value)));
  $('#subForm').addEventListener('submit', () => {
    const f = $('#subForm'); const data = {};
    for (const k of ['name', 'addr', 'accName', 'accNo', 'sort', 'rate', 'vat', 'phone', 'email', 'notes']) data[k] = f[k].value.trim();
    data.sort = fmtSort(data.sort); data.rate = data.rate ? +data.rate : '';
    data.aliases = f.aliases.value.split(',').map(x => x.trim()).filter(Boolean);
    if (!data.accName) data.accName = data.name;
    const clash = findSub(data.name);
    if (clash && clash !== editingSub) { toast('A subcontractor with that name exists'); return; }
    let renamed = 0;
    if (editingSub) {
      const oldName = editingSub.name;
      if (oldName && oldName.toLowerCase() !== data.name.toLowerCase()) {
        // A rename follows the person everywhere: every invoice and past record under the old name moves to the new one,
        // and the old spelling is kept as "also known as" so later pastes of it still land on this person.
        const mine = db.invoices.filter(i => findSub(i.from.name) === editingSub);
        mine.forEach(i => { if (i.from.accName === i.from.name || !i.from.accName) i.from.accName = data.name; i.from.name = data.name; });
        renamed = mine.length;
        if (data.accName === oldName) data.accName = data.name;
        data.aliases = [...new Set([...data.aliases, oldName])].filter(a => a.toLowerCase() !== data.name.toLowerCase());
      }
      Object.assign(editingSub, data);
    } else db.subs.push({ id: uid(), ...data });
    if (data.rate && !db.rates.includes(data.rate)) { db.rates.push(data.rate); db.rates.sort((a, b) => a - b); }
    saveNow(); renderSubs(); fillSelects(); refreshViews(); toast(renamed ? `Saved. ${renamed} invoice${renamed === 1 ? '' : 's'} and record${renamed === 1 ? '' : 's'} now use the new name` : 'Saved', renamed ? 5000 : undefined);
  });
  $('#subCancel').addEventListener('click', () => $('#subDialog').close());
  $('#subDelete').addEventListener('click', async () => {
    if (!editingSub) return;
    $('#subDialog').close();
    if (!(await ask(`Delete ${editingSub.name}? Their invoices stay.`, 'Delete'))) return;
    db.subs = db.subs.filter(s => s !== editingSub); window.IM.db.subs = db.subs; saveNow(); $('#subDialog').close(); renderSubs(); fillSelects();
  });

  /* ---------- Settings tab ---------- */
  let setTab = 'clients';
  $('#setTabs').addEventListener('click', e => { const t = e.target.dataset.set; if (!t) return; setTab = t; $$('#setTabs .mode').forEach(b => b.classList.toggle('active', b.dataset.set === t)); renderSettings(); });
  function renderSettings() {
    const b = $('#setBody');
    if (setTab === 'clients') {
      b.innerHTML = `<p class="hint">Companies you bill. The starred one is the default for new invoices.</p>` + db.clients.map(c => `
        <div class="set-row" data-id="${c.id}">
          <input data-cf="name" value="${esc(c.name)}"><textarea data-cf="addr" rows="3">${esc(c.addr)}</textarea>
          <div><button class="btn small ${db.settings.clientId === c.id ? 'primary' : 'ghost'}" data-cact="def" title="Default">★</button> <button class="x" data-cact="del">×</button></div>
        </div>`).join('') + `<button class="btn small" id="addClient">+ Add client</button>`;
      $('#addClient').onclick = () => { db.clients.push({ id: uid(), name: 'New client', addr: '' }); save(); renderSettings(); };
      b.oninput = e => { const f = e.target.dataset.cf; if (!f) return; db.clients.find(c => c.id === e.target.closest('.set-row').dataset.id)[f] = e.target.value; save(); fillSelects(); };
      b.onclick = async e => {
        const a = e.target.dataset.cact; if (!a) return; const id = e.target.closest('.set-row').dataset.id;
        if (a === 'def') db.settings.clientId = id;
        if (a === 'del' && await ask('Delete this client?', 'Delete')) db.clients = db.clients.filter(c => c.id !== id);
        window.IM.db.clients = db.clients; save(); renderSettings(); fillSelects();
      };
    } else if (setTab === 'sites') {
      b.innerHTML = `<div id="unsavedSitesBanner" class="notice" hidden></div><p class="hint">Site codes used on invoice lines. Pasted references are matched to these by code, property name or an “also typed as” spelling, and codes one letter off are corrected (a typo like 5CF is fixed to 5CD when 5CD is saved).</p><div class="set-row site-row set-head"><small>Code</small><small>First line</small><small>Area</small><small>Postcode</small><small>Also typed as</small><span></span></div>` + db.sites.map((s, i) => `
        <div class="set-row site-row" data-i="${i}"><input data-sf="code" value="${esc(s.code)}"><input data-sf="name" value="${esc(s.name || '')}" placeholder="First line"><input data-sf="area" value="${esc(s.area || '')}" placeholder="Area"><input data-sf="postcode" value="${esc(s.postcode || '')}" placeholder="Postcode"><input data-sf="aliases" value="${esc((s.aliases || []).join(', '))}" placeholder="Also typed as, e.g. 5CF"><button class="x" data-sdel>×</button></div>`).join('') + `<button class="btn small" id="addSite">+ Add site</button>`;
      renderUnsaved();
      $('#addSite').onclick = () => { db.sites.push({ code: '', name: '' }); renderSettings(); };
      b.oninput = e => { const f = e.target.dataset.sf; if (!f) return; db.sites[e.target.closest('.set-row').dataset.i][f] = f === 'code' ? e.target.value.toUpperCase() : f === 'aliases' ? e.target.value.split(',').map(x => x.trim()).filter(Boolean) : e.target.value; save(); fillSelects(); };
      b.onclick = e => { if (e.target.hasAttribute('data-sdel')) { db.sites.splice(e.target.closest('.set-row').dataset.i, 1); save(); renderSettings(); fillSelects(); } };
    } else if (setTab === 'shared') {
      b.oninput = null; b.onclick = null;
      window.SharedAdmin && window.SharedAdmin.renderSettings(b);
    } else if (setTab === 'rates') {
      b.innerHTML = `<p class="hint">Quick-pick day rates.</p><div class="tag-list">${db.rates.map((r, i) => `<span class="tag">${gbp(r)}<button class="x" data-rdel="${i}">×</button></span>`).join('')}</div>
        <div class="row gap" style="margin-top:12px"><input type="number" step="0.01" id="newRate" placeholder="e.g. 180"><button class="btn small" id="addRate">Add rate</button></div>`;
      $('#addRate').onclick = () => { const v = +$('#newRate').value; if (v && !db.rates.includes(v)) { db.rates.push(v); db.rates.sort((a, b) => a - b); save(); renderSettings(); fillSelects(); } };
      b.onclick = e => { const i = e.target.dataset.rdel; if (i != null) { db.rates.splice(+i, 1); save(); renderSettings(); fillSelects(); } };
      b.oninput = null;
    } else if (setTab === 'general') {
      b.innerHTML = `<p class="hint">One number sequence for all invoices, whoever the subcontractor is. The next invoice gets the number below.</p>
        <div class="grid3">
          <label>Reference prefix<input id="gPrefix" value="${esc(db.settings.prefix)}"></label>
          <label>Next number<input id="gNext" type="number" min="1" value="${db.settings.nextNo}"></label>
          <label>Default VAT<select id="gVat">${vatOptionsHtml(db.settings.vat)}</select></label>
        </div>`;
      b.oninput = () => { db.settings.prefix = $('#gPrefix').value; db.settings.nextNo = +$('#gNext').value || 1; db.settings.vat = $('#gVat').value; save(); };
      b.onchange = b.oninput; b.onclick = null;
    } else if (setTab === 'security') {
      b.innerHTML = `<p class="hint">Your data is encrypted with AES-256 using a key made from your password. The password itself is never stored, so it can't be recovered if forgotten.</p>
        <form id="pwForm" class="grid3" autocomplete="off">
          <label>Current password<input type="password" id="pwCur" autocomplete="current-password" required></label>
          <label>New password<input type="password" id="pwNew" autocomplete="new-password" minlength="8" required></label>
          <label>Confirm new<input type="password" id="pwNew2" autocomplete="new-password" minlength="8" required></label>
          <div><button class="btn primary">Change password</button></div>
        </form>
        <div class="grid3" style="margin-top:14px">
          <label>Lock automatically after<select id="autoLock">${[[5, '5 minutes idle'], [15, '15 minutes idle'], [30, '30 minutes idle'], [60, '1 hour idle'], [0, 'Never']].map(([v, l]) => `<option value="${v}"${+db.settings.autoLock === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        </div>`;
      b.oninput = b.onclick = null;
      b.onchange = e => { if (e.target.id === 'autoLock') { db.settings.autoLock = +e.target.value; save(); window.IM.resetIdle && window.IM.resetIdle(); toast('Auto-lock updated'); } };
      $('#pwForm').onsubmit = async e => {
        e.preventDefault();
        const c = $('#pwCur').value, n = $('#pwNew').value;
        if (n.length < 8) return toast('Use at least 8 characters');
        if (n !== $('#pwNew2').value) return toast('The new passwords don’t match');
        try { await window.Vault.changePassword(c, n, db); autoFile(); e.target.reset(); toast('Password changed. Old backups still need the old password.', 4000); }
        catch (x) { toast(x.message); }
      };
    } else if (setTab === 'backup') {
      b.innerHTML = `<p class="hint">Everything is stored in this browser only, encrypted with your password. Use a setup file as a backup or to load the same data in another browser.</p>
        <div class="row gap"><button class="btn primary" id="exportAllSet">Setup file…</button>
        <label class="btn">Import setup<input type="file" id="importData" hidden></label>
        <button class="btn danger ghost" id="wipeData">Erase all data</button></div>
        <div class="autosave-box" id="autosaveBox"></div>
        <p class="muted small" style="margin-top:12px">App ${APP_VERSION} · ${db.subs.length} subcontractors · ${db.clients.length} clients · ${db.invoices.length} invoices · ${db.sites.length} sites</p>`;
      b.oninput = b.onchange = b.onclick = null;
      $('#exportAllSet').onclick = () => openExport();
      renderAutosave();
      $('#autosaveBox').onclick = async e => {
        const a = e.target.dataset.as; if (!a) return;
        if (a === 'choose') { const ok = await window.AutoFile.choose(fileText); toast(ok ? 'Auto-save is on' : 'Auto-save was not set up'); }
        if (a === 'reconnect') { const ok = await window.AutoFile.reconnect(fileText); toast(ok ? 'Auto-save reconnected' : 'Permission was not given'); }
        if (a === 'now') { autoFile(); await window.AutoFile.flush(); toast('Saved to file'); }
        if (a === 'off') { await window.AutoFile.disable(); toast('Auto-save turned off'); }
        renderAutosave();
      };
      $('#importData').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importSetup(f); };
      $('#wipeData').onclick = async () => {
        if (!(await ask('Erase all subcontractors, invoices and settings from this browser?', 'Erase all'))) return;
        if (window.AutoFile) await window.AutoFile.disable();   // never overwrite the backup file with an empty tool
        window.Vault.eraseAll(); applyData(null);
        document.body.classList.remove('unlocked');
        await window.Vault.open();            // create a new password for the empty tool
        document.body.classList.add('unlocked'); saveNow(); toast('All data erased');
      };
    }
  }

  /* ---------- Auto-save file ---------- */
  const hhmm = d => d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
  function renderAutosave() {
    const box = $('#autosaveBox'), af = window.AutoFile; if (!box || !af) return;
    const st = af.state();
    let body;
    if (st.status === 'unsupported') body = '<p class="muted small">This browser can’t write to a file automatically. Use Chrome or Edge for auto-save, or export the setup file by hand after changes.</p>';
    else if (st.status === 'off') body = '<p class="muted small">Keep a file updated after every change. Pick a file once (a OneDrive, Dropbox or Google Drive folder works well); it is rewritten, encrypted with your password, each time you save anything.</p><button class="btn small primary" data-as="choose">Choose file…</button>';
    else if (st.status === 'needs-permission') body = `<p class="muted small">Auto-save to <b>${esc(st.name)}</b> is paused until you allow it again.</p><div class="row gap"><button class="btn small primary" data-as="reconnect">Allow and resume</button><button class="btn small ghost" data-as="off">Turn off</button></div>`;
    else if (st.status === 'error') body = `<p class="muted small">The last write to <b>${esc(st.name)}</b> failed (file moved or locked?).</p><div class="row gap"><button class="btn small primary" data-as="now">Try again</button><button class="btn small" data-as="choose">Choose another file…</button><button class="btn small ghost" data-as="off">Turn off</button></div>`;
    else body = `<p class="small"><span class="pill ok">On</span> Updating <b>${esc(st.name)}</b>${st.last ? ' · last saved ' + hhmm(st.last) : ''}</p><div class="row gap"><button class="btn small" data-as="now">Save now</button><button class="btn small" data-as="choose">Change file…</button><button class="btn small ghost" data-as="off">Turn off</button></div>`;
    box.innerHTML = `<h4>Auto-save to file</h4>${body}`;
  }
  function renderAutosaveBadge() {
    const el = $('#autosaveBadge'), af = window.AutoFile; if (!el || !af) return;
    const st = af.state();
    el.hidden = st.status === 'unsupported' || st.status === 'off';
    el.className = 'as-badge ' + st.status;
    el.textContent = st.status === 'on' ? `Saved to file ${hhmm(st.last)}` : st.status === 'needs-permission' ? 'Auto-save paused' : st.status === 'error' ? 'Auto-save failed' : '';
    el.title = st.name ? 'Auto-save file: ' + st.name : '';
  }

  /* ---------- Setup transfer (export / import) ---------- */
  function openExport() {
    $('#exportForm').reset(); $('#xpOther').hidden = true;
    const paid = db.invoices.filter(i => i.paid).length;
    const total = db.invoices.reduce((t, i) => t + totals(i).total, 0);
    const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    $('#xpCount').innerHTML = [
      `${pl(db.subs.length, 'subcontractor')} with bank details and rates`,
      `${pl(db.invoices.length, 'invoice')} (${paid} paid) · ${gbp(total)}`,
      `${(db.sites.length === 1 ? '1 property' : db.sites.length + ' properties')} · ${pl(db.clients.length, 'client')} · ${pl(db.rates.length, 'rate')}`,
      'Numbering and VAT settings'
    ].map(x => `<li>${esc(x)}</li>`).join('');
    $('#exportDialog').showModal();
  }
  window.IM.openExport = openExport;
  $('#exportForm').addEventListener('change', e => { if (e.target.name === 'xp') $('#xpOther').hidden = e.target.value !== 'other'; });
  ['#xpCancel', '#xpClose'].forEach(s => $(s).addEventListener('click', () => $('#exportDialog').close()));
  $('#xpData').addEventListener('click', async () => {
    let text;
    if ($('input[name=xp]:checked').value === 'other') {
      const a = $('#xpPw').value;
      if (a.length < 8) return toast('Use at least 8 characters for the file password');
      if (a !== $('#xpPw2').value) return toast('The file passwords don’t match');
      text = await window.Vault.exportWithPassword(db, a);
    } else text = await window.Vault.exportBackup(db);
    if (await saveBlob(new Blob([text], { type: 'application/json' }), `invoice-maker-setup-${todayISO()}.json`)) toast('Setup file saved');
  });
  $('#xpImport').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) { $('#exportDialog').close(); importSetup(f); } });

  // Replace all data in place and redraw every view (no page reload, which hosted pages may block)
  function applyData(data) {
    const fresh = normalize(data);
    Object.keys(db).forEach(k => delete db[k]); Object.assign(db, fresh);
    db.settings.template = 'modern';
    cur = blankInvoice(); editingId = null; numberTouched = false; batch = []; selBatch = -1; subBatch = [];
    $('#pasteBox').value = ''; $('#extractResult').hidden = true;
    saveNow(); fillForm(); updateBadge(); renderPreview();
    window.Dashboard && window.Dashboard.reset();
    window.Timesheet && window.Timesheet.reset();
    showTab(currentTab);
  }

  async function importSetup(file) {
    try {
      let data = JSON.parse(await file.text());
      if (window.Vault.isNewer(data)) throw new Error('this file was made by a newer version of the tool. Nothing was changed.');
      if (window.Vault.isEncrypted(data)) {
        const pw = await askPassword('Enter the password this setup file was exported with.');
        if (pw == null) return toast('Import cancelled');
        toast('Checking password…', 30000);
        try { data = await window.Vault.decryptBackup(data, pw); } catch (x) { throw new Error('wrong password for this file. Nothing was changed.'); }
      }
      if (!Array.isArray(data.subs) || !Array.isArray(data.invoices)) throw new Error('not an Invoice Maker setup file');
      $('#toast').hidden = true;
      if (!(await ask(`Replace all current data with this setup? (${data.subs.length} subcontractors, ${data.invoices.length} invoices)`, 'Replace'))) return toast('Import cancelled');
      Object.keys(db).forEach(k => delete db[k]); Object.assign(db, { ...SEED, ...data, settings: { ...SEED.settings, ...data.settings } });
      toast('Importing…', 30000);
      applyData(data); await window.Vault.flush();
      toast(`Setup imported: ${db.subs.length} subcontractors, ${db.invoices.length} invoices`, 4000);
    } catch (err) { toast('Import failed: ' + err.message, 6000); }
  }

  /* ---------- Step-by-step wizard ---------- */
  const WIZ = [
    { k: 'from.name', label: 'Subcontractor name', list: 'dl-subs', hint: 'Pick a saved one to auto-fill address and bank details.' },
    { k: 'from.addr', label: 'Subcontractor address', type: 'textarea', fmt: v => (v.includes('\n') ? v : v.split(',').map(s => s.trim()).filter(Boolean).join('\n')) },
    { k: 'from.accName', label: 'Account name' },
    { k: 'from.accNo', label: 'Account number' },
    { k: 'from.sort', label: 'Sort code', fmt: fmtSort },
    { k: 'to', label: 'Bill to', type: 'client' },
    { k: 'number', label: 'Reference number' },
    { k: 'date', label: 'Invoice date', type: 'date' },
    { k: 'due', label: 'Due date (optional)', type: 'date' },
    { k: 'weekStart', label: 'Which week?', type: 'week' },
    { k: 'rate', label: 'Day rate (£)', type: 'number', list: 'dl-rates' },
    { k: 'vatAll', label: 'VAT', type: 'vat' },
    { k: 'days', label: 'Days worked and site', type: 'days' }
  ];
  let wi = 0, wizWeek = null;
  function wizRender() {
    const s = WIZ[wi];
    $('#wizBar').style.width = ((wi + 1) / WIZ.length * 100) + '%';
    $('#wizCount').textContent = `Step ${wi + 1} of ${WIZ.length}`;
    $('#wizLabel').textContent = s.label;
    $('#wizBack').disabled = wi === 0;
    $('#wizNext').textContent = wi === WIZ.length - 1 ? 'Finish' : 'Next';
    const box = $('#wizField'); box.onclick = null;
    const v = get(cur, s.k) ?? '';
    if (s.type === 'textarea') box.innerHTML = `<textarea id="wizIn" rows="4">${esc(v)}</textarea>`;
    else if (s.type === 'client') box.innerHTML = `<div class="opt-list">${db.clients.map(c => `<label><input type="radio" name="wc" value="${c.id}"${c.name === cur.to.name ? ' checked' : ''}>${esc(c.name)}</label>`).join('')}
        <label><input type="radio" name="wc" value=""${db.clients.some(c => c.name === cur.to.name) ? '' : ' checked'}>Other…</label></div>
        <div id="wizOther" style="margin-top:8px"><input id="wizToName" placeholder="Company name" value="${esc(cur.to.name)}" style="margin-bottom:6px"><textarea id="wizToAddr" rows="3" placeholder="Address">${esc(cur.to.addr)}</textarea></div>`;
    else if (s.type === 'vat') box.innerHTML = `<div class="opt-list">${VAT_OPTIONS.map(([val, l]) => `<label><input type="radio" name="wv" value="${val}"${(cur.vatAll || 'none') === val ? ' checked' : ''}>${l}</label>`).join('')}</div>`;
    else if (s.type === 'week') {
      wizWeek = cur.weekStart || lastMonday();
      const draw = () => { const l = weekLabel(wizWeek); $('#wizWk').innerHTML = `<b>${l.title}</b><small>${l.sub}</small>`; };
      box.innerHTML = `<div class="weeknav"><button type="button" class="btn ghost" data-ww="-1">‹</button><div class="wk-label" id="wizWk"></div><button type="button" class="btn ghost" data-ww="1">›</button><button type="button" class="btn ghost small" data-ww="0">This week</button></div>`;
      draw();
      box.onclick = e => { const n = e.target.dataset.ww; if (n == null) return; wizWeek = +n === 0 ? weekKey(todayISO()) : P.addDays(wizWeek, 7 * +n); draw(); };
    }
    else if (s.type === 'days') {
      const ws = pickSun(cur.weekStart || lastMonday());
      const existing = {}; cur.items.forEach(it => { if (it.date) existing[it.date] = it.site; });
      const anyExisting = cur.items.length > 0;
      box.innerHTML = `<p class="muted small">Week starting Sunday ${longDate(ws)}. Tick days worked and set the site code.</p><div class="wiz-days">${SUN_NAMES.map((d, i) => {
        const date = P.addDays(ws, i); const on = anyExisting ? date in existing : i >= 1 && i <= 5;
        return `<label class="check"><input type="checkbox" data-wd="${i}"${on ? ' checked' : ''}> ${d} ${shortDate(date)}</label><input data-ws="${i}" list="dl-sites" placeholder="Site code" value="${esc(existing[date] || cur.site || '')}">`;
      }).join('')}</div>`;
    } else box.innerHTML = `<input id="wizIn" type="${s.type || 'text'}" ${s.type === 'number' ? 'step="0.01"' : ''} ${s.list ? `list="${s.list}"` : ''} value="${esc(v)}" autocomplete="off">`;
    if (s.hint) box.insertAdjacentHTML('beforeend', `<p class="muted small">${esc(s.hint)}</p>`);
    const first = box.querySelector('input:not([type=radio]):not([type=checkbox]), textarea, input:checked');
    setTimeout(() => first && first.focus(), 30);
  }
  function wizCommit() {
    const s = WIZ[wi];
    if (s.type === 'client') {
      const id = ($('input[name=wc]:checked') || {}).value;
      const c = db.clients.find(x => x.id === id);
      cur.to = c ? { name: c.name, addr: c.addr } : { name: $('#wizToName').value, addr: $('#wizToAddr').value };
    } else if (s.type === 'vat') {
      cur.vatAll = ($('input[name=wv]:checked') || {}).value || 'none'; cur.items.forEach(it => (it.vat = cur.vatAll));
    } else if (s.type === 'week') {
      cur.weekStart = wizWeek;
    } else if (s.type === 'days') {
      const ws = pickSun(cur.weekStart || lastMonday()); cur.weekStart = cur.weekStart || lastMonday();
      cur.items = SUN_NAMES.map((_, i) => i).filter(i => $(`[data-wd="${i}"]`).checked).map(i => ({
        date: P.addDays(ws, i), site: $(`[data-ws="${i}"]`).value.toUpperCase(), label: cur.label || 'Labour', qty: Hours.PER_DAY, price: Hours.hourly(cur.rate), vat: cur.vatAll || 'none'
      }));
    } else {
      let v = $('#wizIn').value; if (s.fmt) v = s.fmt(v);
      set(cur, s.k, v);
      if (s.k === 'number') numberTouched = true;
      if (s.k === 'from.name') { const sub = findSub(v); if (sub) applySub(sub); if (!cur.from.accName) cur.from.accName = v; }
      if (s.k === 'rate') cur.items.forEach(it => { if (!Hours.isMoney(it)) it.price = Hours.hourly(v); });
    }
    fillForm(); onChange();
  }
  $('#startWizard').addEventListener('click', () => { wi = 0; wizRender(); $('#wizard').showModal(); });
  $('#wizForm').addEventListener('submit', e => {
    e.preventDefault(); wizCommit();
    if (wi < WIZ.length - 1) { wi++; wizRender(); } else { $('#wizard').close(); setMode('form'); showStep('finish'); }
  });
  $('#wizForm').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'TEXTAREA' && !e.shiftKey) { e.preventDefault(); $('#wizForm').requestSubmit(); } });
  $('#wizBack').addEventListener('click', () => { wizCommit(); if (wi > 0) { wi--; wizRender(); } });
  $('#wizSkip').addEventListener('click', () => { if (wi < WIZ.length - 1) { wi++; wizRender(); } else { $('#wizard').close(); showStep('finish'); } });
  $('#wizClose').addEventListener('click', () => $('#wizard').close());

  /* ---------- Tooltip (shared with dashboard) ---------- */
  const tip = $('#tip');
  document.addEventListener('mousemove', e => {
    const el = e.target.closest('[data-tip]');
    if (!el) { tip.hidden = true; return; }
    tip.textContent = el.dataset.tip; tip.hidden = false;
    const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
    tip.style.left = x + 'px'; tip.style.top = (e.clientY + 14) + 'px';
  });

  /* ---------- Init ---------- */
  try { sessionStorage.removeItem('im.draft'); } catch (e) {}   // old unencrypted draft
  const d = await window.Vault.loadDraft();
  if (d && d.cur) { cur = (+d.schema || 1) >= Hours.SCHEMA ? d.cur : Hours.migrateInvoice(d.cur); cur.template = 'modern'; editingId = d.editingId; numberTouched = d.numberTouched; }
  fillForm(); updateBadge();
  let startTab = 'home'; try { startTab = sessionStorage.getItem('im.tab') || 'home'; } catch (e) {}
  $('#autosaveBadge').addEventListener('click', () => { setTab = 'backup'; $$('#setTabs .mode').forEach(b => b.classList.toggle('active', b.dataset.set === 'backup')); showTab('settings'); });
  window.AutoFile && window.AutoFile.init(() => { renderAutosaveBadge(); renderAutosave(); });
  window.initDashboard && window.initDashboard();
  window.initTimesheet && window.initTimesheet();
  window.IM.fillSelects = fillSelects; window.IM.ask = ask;
  window.IM.showTab = showTab; window.IM.showMode = setMode;
  window.IM.useWeek = iso => { cur.weekStart = P.mondayOf(iso); };   // the week the next daily log is read for
  window.initProperties && window.initProperties();
  window.initPropMap && window.initPropMap();
  window.initSheet && window.initSheet();
  window.initPay && window.initPay();
  window.initHome && window.initHome();
  showTab(startTab);
  renderPreview();

  /* ---------- Lock & auto-lock ---------- */
  async function lockNow() {
    if (!document.body.classList.contains('unlocked')) return;
    saveNow(); clearTimeout(idle);
    await window.Vault.flush(); window.AutoFile && await window.AutoFile.flush();
    $$('dialog[open]').forEach(d => d.close());
    document.body.classList.remove('unlocked');
    await window.Vault.lock();
    document.body.classList.add('unlocked'); resetIdle();
  }
  $('#lockBtn').addEventListener('click', lockNow);
  let idle;
  const resetIdle = () => {
    clearTimeout(idle);
    const mins = +db.settings.autoLock;
    if (mins > 0) idle = setTimeout(lockNow, mins * 60000);
  };
  ['pointerdown', 'keydown', 'mousemove', 'wheel', 'touchstart'].forEach(ev => document.addEventListener(ev, resetIdle, { passive: true }));
  resetIdle();
  window.IM.resetIdle = resetIdle;
})();
