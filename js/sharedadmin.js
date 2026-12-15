/*
 * Admin side of the shared log, inside the main app: connect with an admin token, publish the people, day rates and
 * property codes Vadim's page needs, make or revoke his private links, and pull what he sent into the Week page.
 * The server never receives invoices or bank details: only what is listed in "Publish" below.
 */
window.SharedAdmin = (function () {
  const $ = (s, r = document) => r.querySelector(s);
  const S = () => window.Shared, IM = () => window.IM;
  const esc = s => IM().esc(s);
  const token = () => (IM().db.settings.sharedToken || '');
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pretty = iso => { const d = new Date(iso + 'T00:00:00Z'); return `${DAYS[(d.getUTCDay() + 6) % 7]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
  const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${DAYS[(d.getDay() + 6) % 7]} ${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  /* ---------- Settings → Shared log ---------- */
  async function renderSettings(b) {
    const db = IM().db;
    b.innerHTML = `
      <p class="hint">Vadim sends his weekly log through a private link and sees the last two weeks and this one. The shared server keeps <b>names, day rates, property codes and the log text only</b>. Invoices and bank details never leave this browser.</p>
      <div class="sh-block">
        <label>Admin token<input type="password" id="shTok" autocomplete="off" value="${esc(token())}" placeholder="Paste the admin token"></label>
        <div class="row gap"><button class="btn small primary" id="shConnect">Connect</button><span id="shStatus" class="muted small"></span></div>
        <p class="muted small">The token is set on the server (Cloudflare Pages, secret ADMIN_TOKENS). It is saved here inside your encrypted data.</p>
      </div>
      <div class="sh-block" id="shAdmin" hidden>
        <h3>People, rates and properties</h3>
        <p class="muted small">Vadim's page needs your saved people (names, short names, <b>day rates</b>) and property codes to read his log and show what it adds up to. He can see each person's day rate. Publish again after changing a rate.</p>
        <div class="row gap"><button class="btn small" id="shPublish">Publish people, properties and day rates</button><span id="shPubStatus" class="muted small"></span></div>
        <h3 style="margin-top:20px">Vadim's links</h3>
        <div class="row gap"><input id="shLabel" placeholder="Name for this link, e.g. Vadim phone" maxlength="60" style="max-width:280px"><button class="btn small" id="shMake">Make a link</button></div>
        <div id="shNew" hidden></div>
        <div id="shTokens"></div>
      </div>`;
    b.onclick = async e => {
      const id = e.target.id, t = $('#shTok', b).value.trim();
      if (id === 'shConnect') return connect(b, t);
      if (id === 'shPublish') return publish(b);
      if (id === 'shMake') return make(b);
      if (id === 'shCopy') { const v = $('#shLink', b); v.select(); try { await navigator.clipboard.writeText(v.value); } catch (x) { document.execCommand('copy'); } IM().toast('Link copied'); return; }
      const rv = e.target.dataset.revoke;
      if (rv && await IM().ask('Stop this link working? Anyone using it is signed out at once.', 'Revoke')) {
        try { await S().call(token(), 'DELETE', '/tokens/' + rv); listTokens(b); } catch (x) { IM().toast(x.message, 5000); }
      }
    };
    if (token()) connect(b, token(), true);
  }

  async function connect(b, t, quiet) {
    const st = $('#shStatus', b);
    if (!t) { st.textContent = 'Paste the admin token first.'; return; }
    st.textContent = 'Connecting…';
    try {
      const me = await S().call(t, 'GET', '/me');
      if (me.role !== 'admin') throw Object.assign(new Error('That token is not an admin token.'), { status: 403 });
      if (IM().db.settings.sharedToken !== t) { IM().db.settings.sharedToken = t.replace(/[^A-Za-z0-9_-]/g, ''); IM().save(); }
      st.textContent = `Connected as ${me.label}.`;
      $('#shAdmin', b).hidden = false;
      listTokens(b); refreshBar();
    } catch (e) {
      $('#shAdmin', b).hidden = true;
      st.textContent = e.status === 401 ? 'That token was not accepted.' : e.message;
    }
  }

  async function publish(b) {
    const db = IM().db, st = $('#shPubStatus', b);
    const people = db.subs.map(s => ({ name: s.name, aliases: s.aliases || [], rate: +s.rate || 0 }));
    const sites = db.sites.filter(s => s.code).map(s => ({ code: s.code, name: s.name || '', aliases: s.aliases || [] }));
    st.textContent = 'Publishing…';
    try { const r = await S().call(token(), 'PUT', '/directory', { people, sites }); st.textContent = `Published ${r.people} people and ${r.sites} properties.`; }
    catch (e) { st.textContent = e.message; }
  }

  async function make(b) {
    const label = $('#shLabel', b).value.trim() || 'Vadim';
    try {
      const r = await S().call(token(), 'POST', '/tokens', { label });
      $('#shNew', b).hidden = false;
      $('#shNew', b).innerHTML = `<div class="notice"><b>Send this link to ${esc(label)}.</b> It is shown only now. He opens it once on his phone and it remembers him.
        <div class="row gap" style="margin-top:8px"><input id="shLink" readonly value="${esc(S().linkFor(r.token))}" style="flex:1;min-width:0"><button class="btn small" id="shCopy">Copy</button></div></div>`;
      listTokens(b);
    } catch (e) { IM().toast(e.message, 5000); }
  }

  async function listTokens(b) {
    const box = $('#shTokens', b); if (!box) return;
    try {
      const { tokens } = await S().call(token(), 'GET', '/tokens');
      box.innerHTML = tokens.length ? `<table class="data" style="margin-top:12px"><thead><tr><th>Link</th><th>Made</th><th>Last used</th><th></th></tr></thead><tbody>${tokens.map(t => `
        <tr><td><b>${esc(t.label)}</b>${t.revoked_at ? ' <span class="pill">Revoked</span>' : ''}</td><td>${esc(when(t.created_at))}</td><td>${t.last_seen ? esc(when(t.last_seen)) : '<span class="muted">Not yet</span>'}</td>
        <td class="r">${t.revoked_at ? '' : `<button class="btn small ghost" data-revoke="${esc(t.id)}">Revoke</button>`}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">No links yet.</p>';
    } catch (e) { box.innerHTML = `<p class="muted small">${esc(e.message)}</p>`; }
  }

  /* ---------- Week page: what Vadim has sent ---------- */
  let logs = [];
  async function refreshBar() {
    const bar = $('#sharedBar'); if (!bar) return;
    if (!token()) { bar.hidden = true; return; }
    try { logs = (await S().call(token(), 'GET', '/logs?weeks=8')).logs; } catch (e) { bar.hidden = true; return; }
    bar.hidden = false;
    if (!logs.length) { bar.innerHTML = '<span class="muted">Shared log: nothing sent yet.</span> <button type="button" class="btn small ghost" id="shbRefresh">Refresh</button>'; return; }
    bar.innerHTML = `<b>Shared log</b>
      <select id="shbWeek" aria-label="Week">${logs.map(l => `<option value="${esc(l.week)}">Week of ${esc(pretty(l.week))} · sent ${esc(when(l.created_at))} · ${l.author === 'vadim' ? 'Vadim' : 'admin'}${l.versions > 1 ? ' (' + l.versions + ' versions)' : ''}</option>`).join('')}</select>
      <button type="button" class="btn small primary" id="shbLoad">Load into the box</button>
      <button type="button" class="btn small ghost" id="shbRefresh">Refresh</button>`;
  }
  document.addEventListener('click', e => {
    if (e.target.id === 'shbRefresh') refreshBar();
    if (e.target.id === 'shbLoad') {
      const w = $('#shbWeek').value, l = logs.find(x => x.week === w); if (!l) return;
      IM().useWeek(l.week);
      $('#pasteBox').value = l.text;
      $('#extractBtn').click();
    }
  });

  // the logs from the shared server (admin token needed); [] when not connected or unreachable
  async function fetchLogs() {
    if (!token()) return [];
    try { logs = (await S().call(token(), 'GET', '/logs?weeks=8')).logs; return logs; } catch (e) { return []; }
  }
  const connected = () => !!token();
  return { renderSettings, refreshBar, fetchLogs, connected };
})();
