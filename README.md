# Invoice Maker

Static invoice tool for subcontractor labour invoices. Open `index.html` in a browser; no server or install needed, works offline.

## Pages
- **Week**: paste the site's daily log (or a by-person list, a roster, or fill a form). The log is read into hours per person per day per property and compared with its summary lines before anything is created. Then queue the invoices.
- **Invoices**: everything made so far, with unpaid totals. Download as PDFs or one ZIP, mark paid, edit, copy to next week, archive.
- **Pay**: what is paid at the end of Friday (weekend work is paid the following Friday). To pay, one row per invoice per property, and **Reconcile**: three sources side by side for the week of the log you last checked, the group's summary, the daily log, and the invoices already made. Each person shows Agrees, Not invoiced yet, Invoice is N days short or over, or Invoiced but not in the log; pink rows need a look. Copy as tab text or download a PDF.
- **People**: subcontractors with address, bank details, day rate, VAT and numbering.
- **Properties**: codes, names, areas and spend per property, as a list or on a **map**. The map (OpenStreetMap, drawn with the bundled Leaflet) sizes and colours each property by spend: gold and large is high, dark is medium, pale and small is low. Locations come from each property's postcode: one click sends just the postcodes to postcodes.io (a free UK service) and saves the coordinates with the property. The map pictures are requested from tile.openstreetmap.org as you pan and zoom. Nothing else leaves the browser.
- **Sheets**: Timesheet (days worked per person) and Weekly sheet (who worked where each day, as a PDF with the invoices attached).
- **Dashboard**: totals, what is waiting to be paid, calendar, line detail, CSV export.
- **Settings**: clients, properties, rates, numbering and VAT, password, backup and setup file.

Work is recorded in hours: 8 hours is one day. A line's price is per hour (the day rate divided by 8). Days are shown as decimals (2.625).

## Data and security
Stored only in this browser, encrypted with AES-256-GCM using a key derived from your password (PBKDF2-SHA256, 600,000 iterations). The password is never stored and can't be recovered. The app locks after inactivity (Settings → Password) or with the Lock button. **Setup file** (Dashboard or Settings → Backup) exports or imports one encrypted file with all contacts, properties, invoice records, rates and settings, protected by your password or a different one.

## Templates
Invoices use the Modern template. Templates are defined in `js/templates.js`. Each entry has a name, CSS and a `render()` function; add a new entry to add a design.

## Libraries
Vendored in `vendor/`: html2canvas 1.4.1, jsPDF 4.2.1, JSZip 3.10.1.

## Security
- **No outside network:** the page never contacts another site. Libraries (html2canvas, jsPDF, JSZip) and the Inter font are bundled in this repo. The Content Security Policy allows connections to this site's own address (the optional shared log, which does nothing until an admin token is entered) and to postcodes.io (only when you click Find locations on the map), and map pictures from tile.openstreetmap.org (only when the map is open). Other websites' scripts and form posts are blocked.
- **Data stays in the browser:** saved data is encrypted (AES-256-GCM, key from your password via PBKDF2-SHA256, 600,000 rounds) before it is written to browser storage. The password is never stored and can't be recovered. Older files are upgraded to the current round count at the next unlock.
- **Imported files are cleaned:** ids, dates, numbers and text are validated on load and import, and all text is escaped when shown.
- **Auto-save file (optional):** on Chromium browsers (Chrome, Edge) Settings → Backup can keep an encrypted setup file updated after every change. Only the file you choose is written.
- **The repo holds code only.** Never commit a setup file; it contains bank details (encrypted, but still private).

## Hosting on GitHub Pages
Settings → Pages → Deploy from a branch → pick the branch and the `/ (root)` folder. The site is static, so it is live within a minute or two. Each person who opens it has their own empty tool and their own browser storage; share data with a setup file.

## Shared log (Vadim's page)
Vadim pastes the site's weekly log on his phone at `/log`, sees what it adds up to, and sends it. You and Ray load it into the Week page (Week, shared log bar) and carry on as usual.

What is shared, and what is not: the server keeps the **log text, names, short names, day rates and property codes**, plus a hash of each link's token. **Invoices, bank details and your setup file never leave your browser.** Vadim can see each person's day rate (that is how his page shows pay). Every version of a log is kept, so a change can be traced.

Access: Vadim gets a private link (`/log#t=...`). The part after `#` is never sent to a server and is removed from his address bar once opened; his phone remembers him. Revoke it in Settings, Shared log, and it stops working at once. You and Ray use admin tokens. Vadim's link can only read and send the current week and the two before it.

Set up on Cloudflare (once):
1. Create a D1 database (Workers and Pages, D1) and run the contents of `server/schema.sql` in its console.
2. In your Pages project, Settings, Bindings: add a D1 binding named `DB` pointing at it.
3. Settings, Variables and Secrets: add a secret `ADMIN_TOKENS`. Use one long random value per admin (you, Ray), separated by commas. Make them with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
4. Deploy. `functions/api/[[route]].js` becomes the `/api` address of the same site.
5. In the app: Settings, Shared log, paste your admin token, Connect, Publish people, properties and day rates, then Make a link and send it to Vadim. Publish again after you change a rate or add someone.

The code is `server/api.mjs` (one function; D1 plus the secret) and the tests run it against a local SQLite stand-in, so nothing needs a Cloudflare account to develop.

## Build and host
```
node build.mjs        # writes dist/
```
`dist/` is the whole site: hashed file names (a changed file is never served stale), only the files the page uses, a `_headers` file with the security headers, `robots.txt` and a noindex tag. No dependencies and no data are copied in.

Cloudflare Pages: connect the repository, build command `node build.mjs`, output directory `dist`, no environment variables. Add your domain under Custom domains. Cloudflare reads `_headers` itself (Content-Security-Policy with `frame-ancestors 'none'`, nosniff, no referrer, HSTS, long caching for hashed files and none for the page). The Content-Security-Policy tag also stays in the page. Any other host needs the same headers set by hand.

A new address is a new browser origin, so saved data does not follow you. On the first visit the lock screen offers **Import setup file**: choose the setup file you exported, enter its password, and everything opens. That password becomes the password for that browser. Keep setup files out of the repository (they are git-ignored).

## Tests
Needs Node 20+. Put the password of your setup file in the `INVOICE_PW` environment variable and the file in `data/` (never commit either).
```
npm install
npx playwright install chromium
npx playwright test        # every test twice: the source files, and dist/ served with its real headers
node --test tests/         # parser, hours migration, payment calculations and the shared log API, no browser
```
