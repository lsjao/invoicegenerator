/*
 * Shared log client: talks to this site's own /api (same address, nothing else). Used by Vadim's page and by the
 * admin side of the main app. The token travels in an Authorization header; in a link it sits after the # so it is
 * never sent to any server as part of the address.
 */
window.Shared = (function () {
  async function call(token, method, path, body) {
    let res;
    try {
      res = await fetch('/api' + path, { method, cache: 'no-store', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) { throw Object.assign(new Error('Could not reach the server. Check the connection and try again.'), { status: 0 }); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong (' + res.status + ').'), { status: res.status });
    return data;
  }
  const linkFor = token => `${location.origin}/log#t=${token}`;
  // the directory the log reader needs: people (with aliases and day rates) as saved subcontractors, and properties
  const toDb = dir => ({ subs: (dir.people || []).map(p => ({ name: p.name, aliases: p.aliases || [], rate: p.rate || '' })), sites: (dir.sites || []).map(s => ({ code: s.code, name: s.name || '', aliases: s.aliases || [] })), clients: [] });
  return { call, linkFor, toDb };
})();
