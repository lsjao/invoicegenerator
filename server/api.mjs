/*
 * Shared daily log API. One function, used by the Cloudflare Pages Function (functions/api/[[route]].js)
 * and by the local test server. Storage is Cloudflare D1 (env.DB); secrets come from env.ADMIN_TOKENS.
 *
 *   Vadim: a private link carrying a token. Can read the directory, post a log for the current week
 *          and the two before it, and read those weeks back.
 *   Admin: a token in ADMIN_TOKENS (comma separated, one per person). Everything, including the
 *          directory, the history of a log, and creating or revoking Vadim's links.
 */
const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: HEADERS });
const fail = (status, error) => json({ error }, status);

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(String(s))));
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const newToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const newId = () => b64url(crypto.getRandomValues(new Uint8Array(9)));

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const isMonday = iso => ISO.test(iso) && !isNaN(Date.parse(iso)) && new Date(iso + 'T00:00:00Z').getUTCDay() === 1 && new Date(iso + 'T00:00:00Z').toISOString().slice(0, 10) === iso;
const mondayOf = iso => { const d = new Date(iso + 'T00:00:00Z'); return addDays(iso, -((d.getUTCDay() + 6) % 7)); };

const LIMITS = { logChars: 30000, body: 200000, people: 200, sites: 300, label: 60, postsPerHour: 120 };
const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, n);
const today = env => (env.NOW && ISO.test(env.NOW) ? env.NOW : new Date().toISOString().slice(0, 10));
// The weeks Vadim may work with: this week and the two before it (and next Monday, in case he starts early)
const window_ = env => { const m = mondayOf(today(env)); return { from: addDays(m, -14), to: addDays(m, 7) }; };

async function identify(request, env) {
  const m = (request.headers.get('authorization') || '').match(/^Bearer\s+([A-Za-z0-9_-]{20,200})$/);
  if (!m) return null;
  const h = await sha256(m[1]);
  const admins = String(env.ADMIN_TOKENS || '').split(',').map(s => s.trim()).filter(Boolean);
  for (let i = 0; i < admins.length; i++) if (await sha256(admins[i]) === h) return { role: 'admin', label: `Admin ${i + 1}`, id: 'admin' + (i + 1) };
  const row = await env.DB.prepare('SELECT id, label FROM tokens WHERE hash = ? AND revoked_at IS NULL').bind(h).first();
  if (!row) return null;
  await env.DB.prepare('UPDATE tokens SET last_seen = ? WHERE id = ?').bind(new Date().toISOString(), row.id).run();
  return { role: 'vadim', label: row.label, id: row.id };
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > LIMITS.body) throw Object.assign(new Error('Too large'), { status: 413 });
  try { return JSON.parse(text || '{}'); } catch (e) { throw Object.assign(new Error('Body must be JSON'), { status: 400 }); }
}

function cleanDirectory(b) {
  const people = (Array.isArray(b.people) ? b.people : []).slice(0, LIMITS.people).map(p => ({
    name: str(p.name, 120).trim(), aliases: (Array.isArray(p.aliases) ? p.aliases : []).slice(0, 10).map(a => str(a, 120).trim()).filter(Boolean),
    rate: Number.isFinite(+p.rate) && +p.rate >= 0 && +p.rate <= 5000 ? +p.rate : 0
  })).filter(p => p.name);
  const sites = (Array.isArray(b.sites) ? b.sites : []).slice(0, LIMITS.sites).map(s => ({
    code: str(s.code, 20).trim(), name: str(s.name, 120).trim(), aliases: (Array.isArray(s.aliases) ? s.aliases : []).slice(0, 10).map(a => str(a, 60).trim()).filter(Boolean)
  })).filter(s => s.code);
  return { people, sites };
}

async function latestLogs(env, from, to) {
  const rows = await env.DB.prepare(`SELECT l.week, l.text, l.author, l.created_at,
      (SELECT COUNT(*) FROM logs x WHERE x.week = l.week) AS versions
    FROM logs l WHERE l.id IN (SELECT MAX(id) FROM logs WHERE week >= ? AND week <= ? GROUP BY week) ORDER BY l.week DESC`).bind(from, to).all();
  return rows.results || [];
}

export async function handleApi(request, env) {
  try {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api/, '').replace(/\/+$/, '') || '/';
    const method = request.method.toUpperCase();
    if (path === '/health') return json({ ok: true });

    const who = await identify(request, env);
    if (!who) return fail(401, 'This link is not valid any more. Ask for a new one.');
    const admin = who.role === 'admin';

    if (path === '/me' && method === 'GET') return json({ role: who.role, label: who.label, today: today(env), window: window_(env) });

    if (path === '/directory') {
      if (method === 'GET') {
        const row = await env.DB.prepare("SELECT value, updated_at FROM kv WHERE key = 'directory'").first();
        return json({ directory: row ? JSON.parse(row.value) : { people: [], sites: [] }, updated_at: row ? row.updated_at : null });
      }
      if (method === 'PUT') {
        if (!admin) return fail(403, 'Admin only');
        const dir = cleanDirectory(await readBody(request)), now = new Date().toISOString();
        await env.DB.prepare("INSERT INTO kv (key, value, updated_at) VALUES ('directory', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(JSON.stringify(dir), now).run();
        return json({ ok: true, people: dir.people.length, sites: dir.sites.length, updated_at: now });
      }
    }

    if (path === '/logs') {
      if (method === 'GET') {
        const w = window_(env);
        if (!admin) return json({ logs: await latestLogs(env, w.from, w.to), window: w });
        const weeks = Math.min(52, Math.max(1, parseInt(url.searchParams.get('weeks'), 10) || 8));
        return json({ logs: await latestLogs(env, addDays(mondayOf(today(env)), -7 * weeks), addDays(mondayOf(today(env)), 14)), window: w });
      }
      if (method === 'POST') {
        const b = await readBody(request), week = str(b.week, 10), text = str(b.text, LIMITS.logChars + 1);
        if (!isMonday(week)) return fail(400, 'The week must be a Monday date (YYYY-MM-DD).');
        if (!text.trim()) return fail(400, 'The log is empty.');
        if (text.length > LIMITS.logChars) return fail(413, 'That log is too long.');
        const w = window_(env);
        if (!admin && (week < w.from || week > w.to)) return fail(403, 'That week is outside the weeks you can log.');
        const since = new Date(Date.now() - 3600e3).toISOString();
        const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM logs WHERE token_id = ? AND created_at > ?').bind(who.id, since).first();
        if (n && n.n >= LIMITS.postsPerHour) return fail(429, 'Too many sends this hour. Try again later.');
        const now = new Date().toISOString();
        await env.DB.prepare('INSERT INTO logs (week, text, author, token_id, created_at) VALUES (?, ?, ?, ?, ?)').bind(week, text, who.role, who.id, now).run();
        return json({ ok: true, week, created_at: now });
      }
    }

    if (path === '/logs/history' && method === 'GET') {
      if (!admin) return fail(403, 'Admin only');
      const week = str(url.searchParams.get('week'), 10);
      if (!isMonday(week)) return fail(400, 'The week must be a Monday date.');
      const r = await env.DB.prepare('SELECT id, text, author, created_at FROM logs WHERE week = ? ORDER BY id DESC').bind(week).all();
      return json({ week, versions: r.results || [] });
    }

    if (path === '/tokens') {
      if (!admin) return fail(403, 'Admin only');
      if (method === 'GET') {
        const r = await env.DB.prepare('SELECT id, role, label, created_at, revoked_at, last_seen FROM tokens ORDER BY created_at DESC').all();
        return json({ tokens: r.results || [] });
      }
      if (method === 'POST') {
        const label = str((await readBody(request)).label, LIMITS.label).trim() || 'Vadim';
        const token = newToken(), id = newId();
        await env.DB.prepare('INSERT INTO tokens (id, role, label, hash, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, 'vadim', label, await sha256(token), new Date().toISOString()).run();
        return json({ id, label, token });   // the only time the token is shown
      }
    }
    const del = path.match(/^\/tokens\/([A-Za-z0-9_-]{4,40})$/);
    if (del && method === 'DELETE') {
      if (!admin) return fail(403, 'Admin only');
      const r = await env.DB.prepare('UPDATE tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(new Date().toISOString(), del[1]).run();
      return json({ ok: true, revoked: (r.meta && r.meta.changes) || 0 });
    }

    return fail(path.startsWith('/') && ['/me', '/directory', '/logs', '/logs/history', '/tokens'].includes(path) ? 405 : 404, 'Not found');
  } catch (e) {
    return fail(e.status || 500, e.status ? e.message : 'Something went wrong');
  }
}
