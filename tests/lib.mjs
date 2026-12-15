// Shared helpers for tests. Password comes from the INVOICE_PW environment variable only.
import { webcrypto as crypto } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const SETUP_FILE = process.env.SETUP_FILE || 'data/invoice-maker-setup-2026-12-12.json';

export async function decryptSetup(path = SETUP_FILE, pw = process.env.INVOICE_PW) {
  if (!pw) throw new Error('INVOICE_PW is not set. Run setx INVOICE_PW "..." in PowerShell and restart the terminal.');
  const box = JSON.parse(readFileSync(path, 'utf8'));
  const unb64 = s => Uint8Array.from(Buffer.from(s, 'base64'));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: unb64(box.salt), iterations: box.iter || 600000, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

// Same arithmetic as totals() in js/app.js (qty x price, VAT per rate)
export function invoiceTotal(inv) {
  let sub = 0, vat = 0;
  for (const it of inv.items || []) {
    const a = (+it.qty || 0) * (+it.price || 0); sub += a;
    if (it.vat !== 'none' && +it.vat > 0) vat += a * (+it.vat) / 100;
  }
  return { sub, vat, total: sub + vat };
}

// Loads a browser script that attaches itself to window (e.g. js/hours.js) into a sandbox and returns that window
import vm from 'node:vm';
export function loadBrowserScript(path) {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path, 'utf8'), sandbox);
  return sandbox.window;
}
