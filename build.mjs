// Builds the site into dist/ for hosting: node build.mjs
//
// No dependencies, no bundler. It copies only the files the page actually uses, gives every file a name that
// carries a short hash of its content (so a changed file is never served stale and an unchanged one is cached
// for a year), rewrites the references, and writes the security headers for the host.
//
//   dist/index.html           the page (hashed script and style names, noindex)
//   dist/css, js, vendor, fonts, assets   hashed files
//   dist/_headers             HTTP headers (Cloudflare Pages and Netlify read this file)
//   dist/robots.txt           asks search engines not to index it
//
// Nothing from data/ or any setup file is ever copied: only the folders listed below.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

const OUT = 'dist';
const hash = buf => createHash('sha256').update(buf).digest('hex').slice(0, 10);
const read = p => readFileSync(p);
const write = (p, data) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, data); };

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);

const PAGES = ['index.html', 'log.html'];
const pages = PAGES.map(f => ({ f, html: readFileSync(f, 'utf8') }));
const map = new Map();                       // source path -> hashed output path (relative to dist)

// Writes one source file under a hashed name and remembers the mapping
function emit(src, transform) {
  if (map.has(src)) return map.get(src);
  let data = read(src);
  if (transform) data = Buffer.from(transform(data.toString('utf8')), 'utf8');
  const dot = src.lastIndexOf('.');
  const out = `${src.slice(0, dot)}.${hash(data)}${src.slice(dot)}`;
  write(join(OUT, out), data);
  map.set(src, out);
  return out;
}

// 1. Leaf files first (fonts, images, libraries), then the CSS and JS that point at them, then the page
const refs = (text, re) => [...text.matchAll(re)].map(m => m[1]);
const strip = p => p.replace(/^\.\.\//, '').replace(/^\.\//, '');

const css = ['vendor/leaflet/leaflet.css', 'css/styles.css', 'css/theme.css', 'css/shell.css', 'css/vadim.css'];
const js = [...new Set(pages.flatMap(p => refs(p.html, /<script src="([^"]+)"/g)))];
const assetRe = /(?:\.\.\/|\/)?((?:assets|fonts)\/[A-Za-z0-9_.-]+)/g;

for (const f of css) {
  const t = readFileSync(f, 'utf8');
  for (const m of t.matchAll(assetRe)) if (existsSync(m[1])) emit(m[1]);
}
for (const f of js.filter(s => s.startsWith('js/'))) {
  const t = readFileSync(f, 'utf8');
  for (const m of t.matchAll(assetRe)) if (existsSync(m[1])) emit(m[1]);
}
for (const p of pages) for (const m of p.html.matchAll(assetRe)) if (existsSync(m[1])) emit(m[1]);
for (const f of js.filter(s => s.startsWith('vendor/'))) emit(f);

for (const f of css) {
  emit(f, t => t.replace(/url\((["']?)(?:\.\.\/)?((?:assets|fonts)\/[A-Za-z0-9_.-]+)\1\)/g, (all, q, p) => {
    const out = map.get(p); return out ? `url(${q}../${out}${q})` : all;
  }));
}
for (const f of js.filter(s => s.startsWith('js/'))) {
  emit(f, t => t.replace(/(["'`(])((?:assets|fonts)\/[A-Za-z0-9_.-]+)/g, (all, pre, p) => (map.has(p) ? pre + map.get(p) : all)));
}

// 2. The pages: hashed references, no indexing, one build stamp
const stamp = new Date().toISOString().slice(0, 10);
for (const p of pages) {
  let h = p.html;
  h = h.replace(/(href|src)="((?:css|js|vendor|assets|fonts)\/[^"]+)"/g, (all, attr, f) => (map.has(f) ? `${attr}="${map.get(f)}"` : all));
  h = h.replace('<meta name="referrer" content="no-referrer">', '<meta name="referrer" content="no-referrer">\n<meta name="robots" content="noindex, nofollow">');
  h = h.replace(/<body([^>]*)>/, `<body$1 data-build="${stamp}">`);
  write(join(OUT, p.f), h);
  p.out = h;
}
const html = pages[0].out;

// 3. Headers. The CSP is the one in the page, plus the directives a meta tag cannot carry.
const csp = (html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1];
if (!csp) throw new Error('No Content-Security-Policy meta tag found in index.html');
const headers = `# Security headers. Cloudflare Pages and Netlify apply this file; other hosts need the same headers set by hand.
/*
  Content-Security-Policy: ${csp}; frame-ancestors 'none'; upgrade-insecure-requests
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  X-Robots-Tag: noindex, nofollow

/index.html
  Cache-Control: no-cache

/
  Cache-Control: no-cache

/css/*
  Cache-Control: public, max-age=31536000, immutable

/js/*
  Cache-Control: public, max-age=31536000, immutable

/vendor/*
  Cache-Control: public, max-age=31536000, immutable

/fonts/*
  Cache-Control: public, max-age=31536000, immutable

/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;
write(join(OUT, '_headers'), headers);
write(join(OUT, 'robots.txt'), 'User-agent: *\nDisallow: /\n');

// 4. Summary, and a guard: nothing private may be in the output
const files = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = posix.join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(p); } })(OUT);
const bad = files.filter(f => /setup|backup|\.json$|\.env/i.test(f) && !/\.(css|js)$/.test(f));
if (bad.length) throw new Error('Private-looking files in the build: ' + bad.join(', '));
const size = files.reduce((s, f) => s + statSync(f).size, 0);
console.log(`Built ${files.length} files, ${(size / 1024).toFixed(0)} KB, into ${OUT}/`);
for (const [src, out] of map) console.log(`  ${src} -> ${out}`);
