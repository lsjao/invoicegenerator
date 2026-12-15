/*
 * Home: the week in three steps. Log (what was worked), Invoices (what has been invoiced for it), Pay (what is due on Friday),
 * with a ledger of the week's people and a payment slip for Friday.
 * The log comes from the shared server when an admin is connected, otherwise from the last log checked on the Week page.
 */
window.initHome = function () {
  const $ = s => document.querySelector(s);
  const IM = window.IM, C = window.PayCalc, H = window.Hours, LP = window.LogParser, esc = IM.esc;
  const state = { week: null, logs: [], fetching: false };
  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const thisMonday = () => IM.P.mondayOf(iso(new Date()));
  const long = d => { const x = new Date(d + 'T00:00:00Z'); return `${DAYS[(x.getUTCDay() + 6) % 7]} ${x.getUTCDate()} ${MON[x.getUTCMonth()]}`; };
  const short = d => { const x = new Date(d + 'T00:00:00Z'); return `${x.getUTCDate()} ${MON[x.getUTCMonth()].slice(0, 3)}`; };
  const when = s => { const d = new Date(s); return isNaN(d) ? '' : `${DAYS[(d.getDay() + 6) % 7].slice(0, 3)} ${d.getDate()} ${MON[d.getMonth()].slice(0, 3)}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const money = n => IM.gbp(n);
  const word = (n, w) => (w === 'person' ? `${n} ${n === 1 ? 'person' : 'people'}` : IM.pl(n, w));

  const rows = () => C.build(IM.db, { canonSub: IM.canonSub, canonSite: IM.canonSite, fileName: IM.fileName });

  // The week shown: the latest week anything happened in, unless the user has moved
  function pickWeek(all) {
    if (state.week) return state.week;
    const c = [];
    const f = C.latestWeek(all); if (f) c.push(C.addDays(f, -4));
    state.logs.forEach(l => c.push(l.week));
    if (IM.lastLog) c.push(IM.lastLog.week);
    return (c.length ? c.sort().pop() : thisMonday());
  }

  // The log for a week: from the shared server, else the one last checked here
  function logFor(week) {
    const l = state.logs.find(x => x.week === week);
    if (l) return { res: LP.parse(l.text, IM.db, { week, force: true }), text: l.text, from: l.author === 'vadim' ? 'Vadim' : 'an admin', sent: l.created_at, shared: true };
    if (IM.lastLog && IM.lastLog.week === week) return { res: IM.lastLog, text: null, from: 'the Week page', sent: null, shared: false };
    return null;
  }

  function openLog(log, week) {
    IM.showTab('create');
    IM.showMode('paste');
    if (log && log.text) { IM.useWeek(week); $('#pasteBox').value = log.text; $('#extractBtn').click(); }
    else if (log && log.res) { IM.useWeek(week); }
  }

  function model() {
    const all = rows(), week = pickWeek(all), friday = C.addDays(week, 4), log = logFor(week);
    const rec = C.reconcile(log ? log.res : { week, compare: [] }, { invoices: IM.db.invoices, canonSub: IM.canonSub });
    const tp = C.toPay(all, friday, { unpaidOnly: true }), tpAll = C.toPay(all, friday, {});
    return { all, week, friday, log, rec, tp, tpAll };
  }

  function steps(m) {
    const people = m.rec.filter(r => r.status !== 'invonly'), n = people.length;
    const days = people.reduce((s, r) => s + (r.perDayRaw || []).reduce((a, d) => a + d.hours, 0), 0) / H.PER_DAY;
    const agree = people.filter(r => r.invoice && r.invoice.status === 'match').length;
    const none = people.filter(r => r.invoice && r.invoice.status === 'none').length;
    const differs = people.filter(r => r.invoice && r.invoice.status === 'differs').length;
    const only = m.log ? m.rec.filter(r => r.status === 'invonly').length : 0;   // with no log there is nothing to be missing from
    const invCount = new Set(m.rec.flatMap(r => (r.invoice ? r.invoice.ids : []))).size;
    const invDone = !!m.log && n > 0 && !none && !differs && !only;
    const owed = m.tp.grand, anyRows = m.tpAll.groups.length > 0;
    const payDone = anyRows && m.tp.groups.length === 0;
    return [
      { key: 'log', name: 'Log', done: !!m.log,
        line: m.log ? `${word(n, 'person')} · ${H.trim(days)} days` : 'No log for this week yet',
        sub: m.log ? (m.log.sent ? `Sent ${when(m.log.sent)} by ${m.log.from}` : `From ${m.log.from}`) : (window.SharedAdmin && window.SharedAdmin.connected() ? 'Waiting for Vadim' : 'Paste it on the Week page'),
        act: m.log ? ['Open the log', 'open'] : ['Paste a log', 'paste'] },
      { key: 'inv', name: 'Invoices', done: invDone,
        line: m.log ? `${agree} of ${n} agree with the log` : invCount ? `${word(invCount, 'invoice')} made` : 'None made yet',
        sub: m.log ? [none ? `${none} not invoiced yet` : '', differs ? `${word(differs, 'invoice')} differ` : '', only ? `${only} not in the log` : ''].filter(Boolean).join(' · ') || (invDone ? 'Everything agrees' : '') : 'No log to compare with',
        act: none ? [`Make ${word(none, 'invoice')}`, 'make'] : (differs || only) ? ['Review the differences', 'review'] : ['Open invoices', 'queue'] },
      { key: 'pay', name: 'Pay', done: payDone,
        line: payDone ? 'All paid' : money(owed),
        sub: payDone ? long(m.friday) : anyRows ? `${word(m.tp.groups.length, 'person')} · due ${long(m.friday)}` : `Due ${long(m.friday)}`,
        act: ['Open the pay table', 'pay'] },
    ];
  }

  const check = '<svg class="step-done" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-label="Done"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg>';
  function renderSteps(m) {
    $('#homeSteps').innerHTML = steps(m).map((s, i) => `
      <div class="home-step${s.done ? ' done' : ''}">
        <div class="step-top"><span class="step-n">${i + 1}</span><b>${s.name}</b>${s.done ? check : ''}</div>
        <div class="step-line">${esc(s.line)}</div>
        <div class="step-sub">${esc(s.sub || '')}</div>
        <button type="button" class="btn small${s.done ? ' ghost' : ''}" data-step="${s.key}" data-do="${s.act[1]}">${esc(s.act[0])}</button>
      </div>`).join('');
  }

  function renderLedger(m) {
    const box = $('#homeLedger');
    if (!m.rec.length) { box.innerHTML = '<p class="muted home-empty">Nothing logged or invoiced for this week yet.</p>'; return; }
    box.innerHTML = `<table class="data home-table"><thead><tr><th>Person</th><th>${UI.dayHeads()}</th><th class="r">Days</th><th>Invoice</th><th class="r">Amount</th></tr></thead><tbody>${m.rec.map(r => {
      const perDay = r.perDayRaw && r.perDayRaw.length ? r.perDayRaw : (r.invoice && r.invoice.perDay) || [];
      const hours = perDay.reduce((a, d) => a + d.hours, 0);
      const chips = (m.log ? C.checks(r, v => money(v)) : []).map(([k, t]) => `<span class="tag-state ${k}">${esc(t)}</span>`).join(' ');
      const nums = r.invoice && r.invoice.numbers.length ? r.invoice.numbers.map((nn, i) => `<a href="#" data-inv="${esc(r.invoice.ids[i])}">${esc(nn)}</a>`).join(', ') : '';
      const amount = r.invoice && r.invoice.pay != null ? r.invoice.pay : r.total;
      return `<tr class="${m.log && r.mismatch ? 'log-diff' : ''}"><th scope="row">${esc(r.person)}</th><td>${UI.dayCells(perDay)}</td><td class="r">${hours ? H.fmtDays(hours) : '<span class="muted">–</span>'}</td>
        <td>${chips}${nums ? `<span class="cell-sub">${nums}</span>` : ''}</td><td class="r">${amount == null ? '<span class="muted">–</span>' : money(amount)}</td></tr>`;
    }).join('')}</tbody></table>`;
  }

  function renderSlip(m) {
    const g = m.tp.groups, grand = m.tp.grand;
    $('#homeSlip').innerHTML = `<div class="slip">
      <div class="slip-head"><span class="muted">Paid at the end of</span><b>${esc(long(m.friday))}</b></div>
      ${g.length ? `<ul class="slip-list">${g.map(x => `<li><span>${esc(x.contact)}</span><b>${money(x.total)}</b></li>`).join('')}</ul>
        <div class="slip-total"><span>To pay</span><b>${money(grand)}</b></div>`
        : `<p class="slip-none">${m.tpAll.groups.length ? 'Everything for this Friday is paid' : 'No invoices for this Friday yet'}</p>`}
      <div class="slip-foot">Weekend work is paid the following Friday.</div>
      <div class="slip-act"><button type="button" class="btn small" id="slipCopy"${g.length ? '' : ' disabled'}>Copy table</button><button type="button" class="btn small ghost" id="slipPay">Open Pay</button></div>
    </div>`;
  }

  let last = null;
  function render() {
    if (!$('#homeSteps')) return;
    const m = model(); last = m;
    $('#pageTitle').textContent = long(m.friday); $('#pageSub').textContent = `Week of ${long(m.week)}`; $('#mbarTitle').textContent = 'Friday'; document.title = long(m.friday) + ' · Invoice Maker';
    $('#homeWeekTitle').textContent = `Week of ${short(m.week)}`;
    renderSteps(m); renderLedger(m); renderSlip(m);
    // the shared log is fetched after the first draw, then the page is drawn again with it
    if (window.SharedAdmin && window.SharedAdmin.connected() && !state.fetching && !state.fetched) {
      state.fetching = true;
      window.SharedAdmin.fetchLogs().then(l => { state.logs = l; state.fetching = false; state.fetched = true; render(); }).catch(() => { state.fetching = false; });
    }
  }

  const move = n => { state.week = C.addDays((last && last.week) || thisMonday(), 7 * n); render(); };
  $('#homePrev').addEventListener('click', () => move(-1));
  $('#homeNext').addEventListener('click', () => move(1));
  $('#homeThis').addEventListener('click', () => { state.week = thisMonday(); render(); });

  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-do]');
    if (b && last && b.closest('#homeSteps')) {
      const act = b.dataset.do;
      if (act === 'open' || act === 'make') openLog(last.log, last.week);
      else if (act === 'paste') { IM.showTab('create'); IM.showMode('paste'); $('#pasteBox').focus(); }
      else if (act === 'queue') IM.showTab('queue');
      else if (act === 'review') { if (last.log) IM.lastLog = last.log.res; IM.showTab('pay'); document.querySelector('[data-payview=reconcile]').click(); }
      else if (act === 'pay') { window.Pay.state.friday = last.friday; window.Pay.state.view = 'topay'; window.Pay.state.unpaidOnly = true; IM.showTab('pay'); }
    }
    if (e.target.id === 'slipPay' && last) { window.Pay.state.friday = last.friday; window.Pay.state.view = 'topay'; IM.showTab('pay'); }
    if (e.target.id === 'slipCopy' && last) {
      const text = C.tsvToPay(last.tp, true);
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => IM.toast('Table copied. Paste it into an email.', 3500)).catch(() => IM.toast('Could not copy. Open Pay and copy from there.', 4000));
    }
    const a = e.target.closest && e.target.closest('#homeLedger [data-inv]');
    if (a) { e.preventDefault(); const inv = IM.db.invoices.find(i => i.id === a.dataset.inv); if (inv) IM.viewInvoice(inv); }
  });

  window.Home = { render, show: () => { state.fetched = false; render(); }, reset: () => { state.week = null; state.fetched = false; }, state };
};
