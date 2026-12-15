# Invoice Maker

Static invoice tool for subcontractor labour invoices. Open `index.html` in a browser; no server or install needed, works offline.

## Pages
- **Week**: paste the site's daily log (or a by-person list, a roster, or fill a form). The log is read into hours per person per day per property and compared with its summary lines before anything is created. Then queue the invoices.
- **Invoices**: everything made so far, with unpaid totals. Download as PDFs or one ZIP, mark paid, edit, copy to next week, archive.
- **Pay**: what is paid at the end of Friday (weekend work is paid the following Friday). To pay, one row per invoice per property, and a reconcile table for the log against its summary. Copy as tab text or download a PDF.
- **People**: subcontractors with address, bank details, day rate, VAT and numbering.
- **Properties**: codes, names, areas and spend per property.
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
- **No server, no network:** the page makes no requests to any site. Libraries (html2canvas, jsPDF, JSZip) and the Inter font are bundled in this repo. A Content Security Policy in `index.html` blocks outside connections, other websites' scripts and form posts, so data has nowhere to be sent.
- **Data stays in the browser:** saved data is encrypted (AES-256-GCM, key from your password via PBKDF2-SHA256, 600,000 rounds) before it is written to browser storage. The password is never stored and can't be recovered. Older files are upgraded to the current round count at the next unlock.
- **Imported files are cleaned:** ids, dates, numbers and text are validated on load and import, and all text is escaped when shown.
- **Auto-save file (optional):** on Chromium browsers (Chrome, Edge) Settings → Backup can keep an encrypted setup file updated after every change. Only the file you choose is written.
- **The repo holds code only.** Never commit a setup file; it contains bank details (encrypted, but still private).

## Hosting on GitHub Pages
Settings → Pages → Deploy from a branch → pick the branch and the `/ (root)` folder. The site is static, so it is live within a minute or two. Each person who opens it has their own empty tool and their own browser storage; share data with a setup file.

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
node --test tests/         # parser, hours migration and payment calculations, no browser
```
