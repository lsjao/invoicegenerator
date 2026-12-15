// Local server for tests: static files (the source tree or dist/ with its real _headers) plus the shared log API
// backed by an in-memory stand-in for D1.   node tests/devserver.mjs <root> <port>
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, normalize, resolve, sep } from 'node:path';
import { handleApi } from '../server/api.mjs';
import { createDb } from './d1-shim.mjs';
import { ADMIN_TOKEN } from './lib.mjs';

const ROOT = process.argv[2] || '.', PORT = +process.argv[3] || 4173;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const SOURCE_DIRS = ['css', 'js', 'vendor', 'fonts', 'assets'];       // the source tree is served without data/, tests/ or node_modules/
const env = { DB: createDb(), ADMIN_TOKENS: process.env.ADMIN_TOKENS || ADMIN_TOKEN };

// _headers: a path pattern on its own line, then indented "Name: value" lines
const headerFile = join(ROOT, '_headers');
const rules = [];
if (existsSync(headerFile)) {
  let cur = null;
  for (const raw of readFileSync(headerFile, 'utf8').split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (/^\s/.test(raw)) { const i = raw.indexOf(':'); if (cur && i > 0) cur.headers.push([raw.slice(0, i).trim(), raw.slice(i + 1).trim()]); }
    else rules.push(cur = { pattern: raw.trim(), headers: [] });
  }
}
const matches = (pattern, path) => (pattern.endsWith('/*') ? path.startsWith(pattern.slice(0, -1)) : pattern === path);

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const path = decodeURIComponent(url.pathname);
  if (path.startsWith('/api/')) {
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await new Promise(r => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => r(Buffer.concat(c))); });
    const out = await handleApi(new Request('http://x' + req.url, { method: req.method, headers: req.headers, body }), env);
    res.writeHead(out.status, Object.fromEntries(out.headers)); return res.end(Buffer.from(await out.arrayBuffer()));
  }
  const rel = path === '/' ? 'index.html' : path === '/log' ? 'log.html' : path.slice(1);
  const file = normalize(join(ROOT, rel));
  const top = rel.split('/')[0];
  const allowed = ROOT === 'dist' || ['index.html', 'log.html'].includes(rel) || SOURCE_DIRS.includes(top);
  if (!allowed || !resolve(file).startsWith(resolve(ROOT)) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not found'); }
  const h = { 'content-type': TYPES[extname(file)] || 'application/octet-stream' };
  for (const r of rules) if (matches(r.pattern, path === '/log' ? '/log.html' : path)) for (const [k, v] of r.headers) h[k] = v;
  res.writeHead(200, h); res.end(readFileSync(file));
}).listen(PORT, '127.0.0.1', () => console.log(`${ROOT} served on http://127.0.0.1:${PORT}`));
