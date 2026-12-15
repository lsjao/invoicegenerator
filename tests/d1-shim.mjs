// A stand-in for Cloudflare D1 on top of node:sqlite, so the API can be tested locally without an account.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export function createDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync('server/schema.sql', 'utf8'));
  const stmt = (sql, params = []) => ({
    bind: (...p) => stmt(sql, p),
    first: async () => db.prepare(sql).get(...params) || null,
    all: async () => ({ results: db.prepare(sql).all(...params).map(r => ({ ...r })) }),
    run: async () => { const r = db.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
  });
  return { prepare: sql => stmt(sql), raw: db };
}
