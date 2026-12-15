// A stand-in for Cloudflare D1 on node:sqlite, enough for the Worker: prepare/bind/all/first/run and batch
// (one transaction, like D1). Tests run the real Worker against it.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const SCHEMA = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');

class Stmt {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) { return new Stmt(this.db, this.sql, args); }
  #prep() { this.db.queries++; return this.db.sqlite.prepare(this.sql); }
  async all() { return this._all(); }
  _all() { const st = this.#prep(); return st.columns().length ? { results: st.all(...this.args), success: true } : { results: [], success: true, meta: this._run().meta }; }
  _run() { const r = this.#prep().run(...this.args); return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; }
  async first(col) { const row = this.#prep().get(...this.args) ?? null; return row && col ? row[col] : row; }
  async run() { return this._run(); }
}

export class FakeD1 {
  constructor(file = ':memory:') {
    this.sqlite = new DatabaseSync(file);
    this.queries = 0;
    if (file === ':memory:') this.sqlite.exec(SCHEMA);
  }
  prepare(sql) { return new Stmt(this, sql); }
  async batch(stmts) {
    this.sqlite.exec('BEGIN');
    try { const out = stmts.map(s => s._all()); this.sqlite.exec('COMMIT'); return out; }
    catch (e) { this.sqlite.exec('ROLLBACK'); throw e; }
  }
  async exec(sql) { this.sqlite.exec(sql); return { count: 1 }; }
}
