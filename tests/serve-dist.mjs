// Serves dist/ the way the host will: static files plus the headers listed in dist/_headers.
// node tests/serve-dist.mjs   (PORT=4174 by default)
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';

const ROOT = 'dist', PORT = +process.env.PORT || 4174;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json' };

// _headers: a path pattern on its own line, then indented "Name: value" lines
function parseHeaders(text) {
  const rules = []; let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (/^\s/.test(raw)) { const i = raw.indexOf(':'); if (cur && i > 0) cur.headers.push([raw.slice(0, i).trim(), raw.slice(i + 1).trim()]); }
    else rules.push(cur = { pattern: raw.trim(), headers: [] });
  }
  return rules;
}
const matches = (pattern, path) => (pattern.endsWith('/*') ? path.startsWith(pattern.slice(0, -1)) : pattern === path);
const rules = parseHeaders(readFileSync(join(ROOT, '_headers'), 'utf8'));

createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = normalize(join(ROOT, path === '/' ? 'index.html' : path));
  if (!file.startsWith(ROOT) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not found'); }
  const h = { 'content-type': TYPES[extname(file)] || 'application/octet-stream' };
  for (const r of rules) if (matches(r.pattern, path)) for (const [k, v] of r.headers) h[k] = v;
  res.writeHead(200, h); res.end(readFileSync(file));
}).listen(PORT, '127.0.0.1', () => console.log(`dist served on http://127.0.0.1:${PORT}`));
