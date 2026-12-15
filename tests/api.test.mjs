// The shared log API: who can do what, what is stored, and what is refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApi } from '../server/api.mjs';
import { createDb } from './d1-shim.mjs';

const ADMIN = 'admin-token-aaaaaaaaaaaaaaaaaaaaaaaa', ADMIN2 = 'second-admin-bbbbbbbbbbbbbbbbbbbbbbbb';
const env = { DB: createDb(), ADMIN_TOKENS: `${ADMIN}, ${ADMIN2}`, NOW: '2026-12-16' };   // a Wednesday: this week is Monday 14 Dec
const call = async (method, path, { token, body, raw } = {}) => {
  const res = await handleApi(new Request('http://x' + path, { method, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), 'content-type': 'application/json' }, body: raw ?? (body ? JSON.stringify(body) : undefined) }), env);
  return { status: res.status, body: await res.json() };
};
let vadim;

test('health needs no token; everything else does', async () => {
  assert.equal((await call('GET', '/api/health')).status, 200);
  assert.equal((await call('GET', '/api/me')).status, 401);
  assert.equal((await call('GET', '/api/me', { token: 'x'.repeat(30) })).status, 401);
  assert.equal((await call('GET', '/api/logs')).status, 401);
});

test('both admin tokens work and are labelled', async () => {
  assert.deepEqual((await call('GET', '/api/me', { token: ADMIN })).body.label, 'Admin 1');
  assert.deepEqual((await call('GET', '/api/me', { token: ADMIN2 })).body.label, 'Admin 2');
});

test('an admin makes a link for Vadim; only the hash is stored', async () => {
  const r = await call('POST', '/api/tokens', { token: ADMIN, body: { label: 'Vadim phone' } });
  assert.equal(r.status, 200);
  vadim = r.body.token;
  assert.ok(vadim.length >= 40);
  const stored = JSON.stringify(env.DB.raw.prepare('SELECT * FROM tokens').all());
  assert.equal(stored.includes(vadim), false);
  const me = await call('GET', '/api/me', { token: vadim });
  assert.equal(me.body.role, 'vadim'); assert.equal(me.body.label, 'Vadim phone');
  assert.deepEqual(me.body.window, { from: '2026-11-30', to: '2026-12-21' });
  const list = (await call('GET', '/api/tokens', { token: ADMIN })).body.tokens;
  assert.equal(list.length, 1); assert.equal(list[0].hash, undefined);
});

test('Vadim cannot do admin things', async () => {
  assert.equal((await call('PUT', '/api/directory', { token: vadim, body: { people: [] } })).status, 403);
  assert.equal((await call('GET', '/api/tokens', { token: vadim })).status, 403);
  assert.equal((await call('POST', '/api/tokens', { token: vadim, body: {} })).status, 403);
  assert.equal((await call('GET', '/api/logs/history?week=2026-12-14', { token: vadim })).status, 403);
  assert.equal((await call('DELETE', '/api/tokens/abcd1234', { token: vadim })).status, 403);
});

test('the directory (people, rates, properties) is cleaned, stored and readable by Vadim', async () => {
  const put = await call('PUT', '/api/directory', { token: ADMIN, body: { people: [{ name: 'Anna Kowal', aliases: ['Anna'], rate: 160 }, { name: 'X'.repeat(500), rate: -5 }, { name: '', rate: 1 }], sites: [{ code: '19MR', name: '19 Mill Road' }, { code: '' }] } });
  assert.equal(put.body.people, 2); assert.equal(put.body.sites, 1);
  const got = (await call('GET', '/api/directory', { token: vadim })).body.directory;
  assert.equal(got.people[0].rate, 160);
  assert.equal(got.people[1].name.length, 120);
  assert.equal(got.people[1].rate, 0);
  assert.deepEqual(got.sites, [{ code: '19MR', name: '19 Mill Road', aliases: [] }]);
});

test('Vadim posts a log for this week; bad weeks and bad bodies are refused', async () => {
  const ok = await call('POST', '/api/logs', { token: vadim, body: { week: '2026-12-14', text: 'Monday:\n19mr:\n- Anna' } });
  assert.equal(ok.status, 200);
  assert.equal((await call('POST', '/api/logs', { token: vadim, body: { week: '2026-12-15', text: 'x' } })).status, 400);        // not a Monday
  assert.equal((await call('POST', '/api/logs', { token: vadim, body: { week: '2026-12-14', text: '   ' } })).status, 400);       // empty
  assert.equal((await call('POST', '/api/logs', { token: vadim, body: { week: '2026-11-23', text: 'old' } })).status, 403);       // three weeks back
  assert.equal((await call('POST', '/api/logs', { token: vadim, body: { week: '2027-01-11', text: 'far' } })).status, 403);       // far ahead
  assert.equal((await call('POST', '/api/logs', { token: vadim, body: { week: '2026-12-14', text: 'a'.repeat(30001) } })).status, 413);
  assert.equal((await call('POST', '/api/logs', { token: vadim, raw: 'not json' })).status, 400);
  assert.equal((await call('POST', '/api/logs', { token: vadim, raw: JSON.stringify({ week: '2026-12-14', text: 'a'.repeat(250000) }) })).status, 413);
});

test('Vadim sees only the last two weeks and this one; the latest version of a week wins; admin sees the history', async () => {
  await call('POST', '/api/logs', { token: ADMIN, body: { week: '2026-10-05', text: 'an old week' } });
  await call('POST', '/api/logs', { token: vadim, body: { week: '2026-12-14', text: 'second version' } });
  await call('POST', '/api/logs', { token: vadim, body: { week: '2026-12-07', text: 'last week' } });
  const v = (await call('GET', '/api/logs', { token: vadim })).body.logs;
  assert.deepEqual(v.map(l => l.week), ['2026-12-14', '2026-12-07']);
  assert.equal(v[0].text, 'second version'); assert.equal(v[0].versions, 2); assert.equal(v[0].author, 'vadim');
  const a = (await call('GET', '/api/logs?weeks=12', { token: ADMIN })).body.logs;
  assert.ok(a.some(l => l.week === '2026-10-05'));
  const h = (await call('GET', '/api/logs/history?week=2026-12-14', { token: ADMIN })).body.versions;
  assert.deepEqual(h.map(x => x.text), ['second version', 'Monday:\n19mr:\n- Anna']);
});

test('a revoked link stops working at once', async () => {
  const id = (await call('GET', '/api/tokens', { token: ADMIN })).body.tokens[0].id;
  assert.equal((await call('DELETE', '/api/tokens/' + id, { token: ADMIN })).body.revoked, 1);
  assert.equal((await call('GET', '/api/me', { token: vadim })).status, 401);
  assert.equal((await call('POST', '/api/logs', { token: vadim, body: { week: '2026-12-14', text: 'x' } })).status, 401);
  assert.equal((await call('DELETE', '/api/tokens/' + id, { token: ADMIN })).body.revoked, 0);
});

test('too many sends in an hour are refused', async () => {
  const t = (await call('POST', '/api/tokens', { token: ADMIN, body: { label: 'busy' } })).body.token;
  let last;
  for (let i = 0; i < 121; i++) last = await call('POST', '/api/logs', { token: t, body: { week: '2026-12-14', text: 'v' + i } });
  assert.equal(last.status, 429);
});

test('unknown paths and wrong methods', async () => {
  assert.equal((await call('GET', '/api/nothing', { token: ADMIN })).status, 404);
  assert.equal((await call('DELETE', '/api/logs', { token: ADMIN })).status, 405);
});
