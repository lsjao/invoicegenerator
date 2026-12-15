/*
 * Vadim's page: paste the week's log, see what it adds up to, send it, and see the last two weeks and this one.
 * The log is read here in the browser with the same reader the main app uses; the server only stores the text.
 */
(function () {
  const $ = s => document.querySelector(s);
  const H = window.Hours, LP = window.LogParser, P = window.InvoiceParser, S = window.Shared;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KEY = 'imlog.token';
  const store = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private window: the link must be opened again */ } }, del: k => { try { localStorage.removeItem(k); } catch (e) {} } };
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pretty = iso => { const d = new Date(iso + 'T00:00:00Z'); return `${DAYS[(d.getUTCDay() + 6) % 7]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
  const stamp = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${DAYS[(d.getDay() + 6) % 7]} ${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const money = n => { const v = Math.round((+n || 0) * 100) / 100, t = Math.abs(v).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); return v < 0 ? `(£${t})` : `£${t}`; };
  const daysText = h => { const d = H.fmtDays(h); return `${d} day${d === '1' ? '' : 's'}`; };
  const localMonday = () => { const n = new Date(); const iso = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; return P.mondayOf(iso); };

  let token = null, me = null, db = { subs: [], sites: [], clients: [] }, logs = [], checked = null;

  const say = (text, bad) => { const m = $('#vMsg'); m.textContent = text; m.hidden = !text; m.classList.toggle('bad', !!bad); };
  function getToken() {
    const m = location.hash.match(/[#&]t=([A-Za-z0-9_-]{20,200})/);
    if (m) { store.set(KEY, m[1]); history.replaceState(null, '', location.pathname + location.search); return m[1]; }   // keep the link's secret out of the address bar and history
    return store.get(KEY);
  }

  function table(rows, withNotes) {
    const total = rows.reduce((s, r) => s + (r.logPay || 0), 0), anyPay = rows.some(r => r.logPay != null);
    return `<table class="v-table"><thead><tr><th>Name</th><th class="r">Days</th><th class="r">Pay</th></tr></thead><tbody>${rows.map(r => `
      <tr><td><b>${esc(r.person)}</b>${r.unknown ? '<small class="v-flag">not on the list</small>' : ''}${withNotes ? r.notes.map(n => `<small>${esc(n)}</small>`).join('') : ''}</td>
        <td class="r">${esc(daysText(r.logHours))}<small>${esc(H.fmtHours(r.logHours))}</small></td>
        <td class="r">${r.logPay == null ? '<span class="muted">–</span>' : money(r.logPay)}</td></tr>`).join('')}
      </tbody>${anyPay ? `<tfoot><tr><td colspan="2">Total</td><td class="r">${money(total)}</td></tr></tfoot>` : ''}</table>`;
  }
  const rowsOf = res => res.compare.map(c => ({ ...c, unknown: (res.matches.find(m => m.name === c.person) || {}).how === 'new' }));

  function check() {
    const text = $('#vText').value.trim();
    if (!text) { $('#vResult').hidden = true; return say('Paste the log into the box first.', true); }
    say('');
    const res = LP.parse(text, db, { week: $('#vWeek').value || localMonday() });
    checked = { text, res };
    if (res.weekFrom === 'text' || res.weekFrom === 'date') { $('#vWeek').value = res.week; }
    const w = me.window;
    const out = $('#vResult'); out.hidden = false;
    if (!res.entries.length && !res.amounts.length) {
      out.innerHTML = `<p class="v-msg bad">Nothing could be read from that. Check it has the day names (Monday:), the property names and the names.</p>`; return;
    }
    const outside = res.week < w.from || res.week > w.to;
    out.innerHTML = `
      <h2>This is what it adds up to</h2>
      <p class="muted">Week starting ${esc(pretty(res.week))}${res.weekFrom === 'text' || res.weekFrom === 'date' ? ' (from the log)' : ''}</p>
      ${outside ? `<p class="v-msg bad">That week is too far back or ahead to send. Change the date above.</p>` : ''}
      ${res.warnings.length ? `<ul class="v-warn">${res.warnings.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${table(rowsOf(res), true)}
      <div class="v-actions"><button type="button" class="btn primary v-big" id="vSend"${outside ? ' disabled' : ''}>Send</button></div>`;
    $('#vSend').addEventListener('click', send);
  }

  async function send() {
    if (!checked) return;
    const btn = $('#vSend'); btn.disabled = true; btn.textContent = 'Sending…';
    try {
      await S.call(token, 'POST', '/logs', { week: checked.res.week, text: checked.text });
      say(`Sent. Thank you. The week starting ${pretty(checked.res.week)} is saved.`);
      $('#vResult').hidden = true; checked = null;
      await refresh();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) { btn.disabled = false; btn.textContent = 'Send'; say(e.message, true); }
  }

  function renderWeeks() {
    const cur = localMonday();
    const list = logs.slice().sort((a, b) => b.week.localeCompare(a.week));
    let html = '';
    if (!list.some(l => l.week === cur)) html += `<div class="v-week-card"><h3>Week starting ${esc(pretty(cur))}</h3><p class="muted">Nothing sent yet for this week.</p></div>`;
    html += list.map(l => {
      const res = LP.parse(l.text, db, { week: l.week, force: true });
      const rows = rowsOf(res);
      return `<div class="v-week-card"><div class="v-week-top"><h3>Week starting ${esc(pretty(l.week))}</h3><button type="button" class="btn small" data-edit="${esc(l.week)}">Change</button></div>
        <p class="muted">Sent ${esc(stamp(l.created_at))}${l.versions > 1 ? ` · sent ${l.versions} times` : ''}</p>
        ${rows.length ? table(rows, false) : '<p class="muted">Nothing could be read from this one.</p>'}</div>`;
    }).join('');
    $('#vWeekList').innerHTML = html;
    $('#vWeeks').hidden = false;
  }
  $('#vWeekList').addEventListener('click', e => {
    const w = e.target.dataset && e.target.dataset.edit; if (!w) return;
    const l = logs.find(x => x.week === w); if (!l) return;
    $('#vText').value = l.text; $('#vWeek').value = w; $('#vResult').hidden = true; say('');
    $('#vText').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#vText').focus();
  });

  async function refresh() {
    const [dir, lg] = await Promise.all([S.call(token, 'GET', '/directory'), S.call(token, 'GET', '/logs')]);
    db = S.toDb(dir.directory); logs = lg.logs; renderWeeks();
  }

  async function start() {
    token = getToken();
    if (!token) return say('Open the link you were sent. It is the only way in.', true);
    try {
      me = await S.call(token, 'GET', '/me');
      $('#vWho').textContent = me.label;
      const wk = $('#vWeek'); wk.min = me.window.from; wk.max = me.window.to; wk.value = localMonday();
      $('#vEntry').hidden = false;
      await refresh();
    } catch (e) {
      if (e.status === 401) { store.del(KEY); say('This link is not valid any more. Ask for a new one.', true); }
      else say(e.message, true);
    }
  }
  $('#vWeek').addEventListener('change', e => { if (e.target.value) { e.target.value = P.mondayOf(e.target.value); $('#vWeekNote').textContent = 'Monday of that week'; } });
  $('#vCheck').addEventListener('click', check);
  $('#vClear').addEventListener('click', () => { $('#vText').value = ''; $('#vResult').hidden = true; checked = null; say(''); $('#vText').focus(); });
  start();
})();
