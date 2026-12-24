const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const TABLE_COLS = {
  accounts: ['id', 'workspace_id', 'name', 'type', 'is_default'],
  classes: ['id', 'workspace_id', 'client_tx_id', 'name', 'section', 'monthly_fee', 'teacher_name', 'is_active', 'updated_at'],
  students: [
    'id', 'workspace_id', 'client_tx_id', 'class_id', 'class_ref', 'roll_no', 'family_code',
    'name', 'guardian_name', 'phone', 'guardian_email', 'address', 'admission_date',
    'monthly_fee', 'balance', 'status', 'portal_pin', 'updated_at',
  ],
  fee_invoices: [
    'id', 'workspace_id', 'client_tx_id', 'student_id', 'student_ref', 'number',
    'billing_month', 'date', 'due_date', 'amount', 'paid', 'due', 'status', 'account_id', 'updated_at',
  ],
  attendance: ['key', 'id', 'workspace_id', 'student_id', 'student_ref', 'class_id', 'date', 'status', 'updated_at'],
  products: [
    'id', 'workspace_id', 'client_tx_id', 'name', 'sku', 'barcode', 'category', 'unit',
    'cost_price', 'sale_price', 'wholesale_price', 'stock_qty', 'low_stock_alert', 'track_stock', 'is_active', 'updated_at',
  ],
  parties: [
    'id', 'workspace_id', 'client_tx_id', 'type', 'name', 'phone', 'address',
    'price_tier', 'credit_limit', 'balance', 'is_active', 'updated_at',
  ],
  sales: [
    'id', 'workspace_id', 'client_tx_id', 'number', 'offline_ref', 'date',
    'party_id', 'party_ref', 'customer_name', 'total', 'paid', 'due', 'status', 'account_id', 'updated_at',
  ],
  expenses: ['id', 'workspace_id', 'date', 'category', 'amount', 'account_id', 'note', 'updated_at'],
  hc_patients: ['id', 'workspace_id', 'mr_no', 'name', 'phone', 'age', 'gender', 'notes', 'updated_at'],
  hc_appointments: ['id', 'workspace_id', 'token_no', 'patient_id', 'patient_name', 'doctor_name', 'date', 'fee', 'paid', 'status', 'notes', 'updated_at'],
  svc_jobs: ['id', 'workspace_id', 'job_no', 'customer_name', 'phone', 'item_name', 'issue', 'estimate', 'paid', 'status', 'date', 'updated_at'],
  food_menu: ['id', 'workspace_id', 'name', 'category', 'price', 'is_active', 'updated_at'],
  food_orders: ['id', 'workspace_id', 'order_no', 'table_no', 'order_type', 'items', 'total', 'paid', 'status', 'date', 'updated_at'],
  hosp_units: ['id', 'workspace_id', 'name', 'type', 'rate', 'status', 'updated_at'],
  hosp_bookings: ['id', 'workspace_id', 'unit_id', 'unit_name', 'guest_name', 'phone', 'cnic', 'check_in', 'check_out', 'total', 'paid', 'status', 'updated_at'],
  sync_queue: [
    'client_tx_id', 'workspace_id', 'type', 'data', 'status',
    'entity_type', 'entity_id', 'message', 'created_at', 'synced_at',
  ],
};

const KEY_COLS = {
  accounts: 'id',
  classes: 'id',
  students: 'id',
  fee_invoices: 'id',
  attendance: 'key',
  products: 'id',
  parties: 'id',
  sales: 'id',
  expenses: 'id',
  hc_patients: 'id',
  hc_appointments: 'id',
  svc_jobs: 'id',
  food_menu: 'id',
  food_orders: 'id',
  hosp_units: 'id',
  hosp_bookings: 'id',
  sync_queue: 'client_tx_id',
};

const BOOL_COLS = new Set(['is_default', 'is_active', 'track_stock']);
const JSON_COLS = new Set(['data', 'items']);

function todayTag() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

class SqliteStore {
  constructor(dbFilePath, backupDir) {
    this.dbFilePath = dbFilePath;
    this.backupDir = backupDir;
    this.db = null;
    this.lastDailyBackupTag = null;
  }

  async init(schemaSql) {
    if (!this.db) {
      const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm').replace('app.asar', 'app.asar.unpacked');
      const SQL = await initSqlJs({ locateFile: () => wasmPath });

      fs.mkdirSync(path.dirname(this.dbFilePath), { recursive: true });
      if (fs.existsSync(this.dbFilePath)) {
        const buf = fs.readFileSync(this.dbFilePath);
        this.db = new SQL.Database(buf);
      } else {
        this.db = new SQL.Database();
      }
    }

    if (schemaSql) {
      this.db.run(schemaSql);
      this.flush();
    }
    this.ensureDailyBackup();
    return true;
  }

  flush() {
    if (!this.db) return;
    const data = this.db.export();
    const tmp = `${this.dbFilePath}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(data));
    fs.renameSync(tmp, this.dbFilePath);
    this.ensureDailyBackup();
  }

  ensureDailyBackup() {
    const tag = todayTag();
    if (this.lastDailyBackupTag === tag || !fs.existsSync(this.dbFilePath)) return;
    try {
      fs.mkdirSync(this.backupDir, { recursive: true });
      const dest = path.join(this.backupDir, `apna-school-${tag}.sqlite`);
      if (!fs.existsSync(dest)) {
        fs.copyFileSync(this.dbFilePath, dest);
      }
      this.lastDailyBackupTag = tag;
      // Prune old daily backups (keep latest 30)
      const files = fs
        .readdirSync(this.backupDir)
        .filter((f) => f.startsWith('apna-school-') && f.endsWith('.sqlite'))
        .sort();
      while (files.length > 30) {
        const oldest = files.shift();
        try {
          fs.unlinkSync(path.join(this.backupDir, oldest));
        } catch {}
      }
    } catch {}
  }

  saveManualBackup() {
    this.flush();
    fs.mkdirSync(this.backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const dest = path.join(this.backupDir, `apna-manual-${stamp}.sqlite`);
    fs.copyFileSync(this.dbFilePath, dest);
    return dest;
  }

  readRawBytes() {
    this.flush();
    return fs.readFileSync(this.dbFilePath);
  }

  getMeta(key, fallback = null) {
    const stmt = this.db.prepare('SELECT value FROM meta WHERE key = ?');
    stmt.bind([String(key)]);
    let result = fallback;
    if (stmt.step()) {
      const row = stmt.getAsObject();
      try {
        result = JSON.parse(row.value);
      } catch {
        result = row.value;
      }
    }
    stmt.free();
    return result;
  }

  setMeta(key, value) {
    const stmt = this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
    stmt.run([String(key), JSON.stringify(value)]);
    stmt.free();
    this.flush();
  }

  deleteMeta(key) {
    const stmt = this.db.prepare('DELETE FROM meta WHERE key = ?');
    stmt.run([String(key)]);
    stmt.free();
    this.flush();
  }

  normalizeRow(table, row) {
    if (!row) return null;
    const out = { ...row };
    for (const col of Object.keys(out)) {
      if (BOOL_COLS.has(col) && out[col] !== null && out[col] !== undefined) {
        out[col] = Boolean(out[col]);
      }
      if (JSON_COLS.has(col) && typeof out[col] === 'string') {
        try {
          out[col] = JSON.parse(out[col]);
        } catch {}
      }
    }
    return out;
  }

  get(table, key) {
    const keyCol = KEY_COLS[table];
    if (!keyCol) throw new Error(`Unknown table: ${table}`);
    const stmt = this.db.prepare(`SELECT * FROM ${table} WHERE ${keyCol} = ?`);
    stmt.bind([key]);
    let row = null;
    if (stmt.step()) {
      row = this.normalizeRow(table, stmt.getAsObject());
    }
    stmt.free();
    return row;
  }

  getAll(table, workspaceId = null) {
    if (!TABLE_COLS[table]) throw new Error(`Unknown table: ${table}`);
    const sql =
      workspaceId !== null && workspaceId !== undefined
        ? `SELECT * FROM ${table} WHERE workspace_id = ?`
        : `SELECT * FROM ${table}`;
    const stmt = this.db.prepare(sql);
    if (workspaceId !== null && workspaceId !== undefined) {
      stmt.bind([workspaceId]);
    }
    const rows = [];
    while (stmt.step()) {
      rows.push(this.normalizeRow(table, stmt.getAsObject()));
    }
    stmt.free();
    return rows;
  }

  bindValues(table, record) {
    const cols = TABLE_COLS[table];
    return cols.map((c) => {
      let v = record[c];
      if (v === undefined) return null;
      if (BOOL_COLS.has(c)) return v ? 1 : 0;
      if (JSON_COLS.has(c) && v !== null && typeof v !== 'string') return JSON.stringify(v);
      return v;
    });
  }

  put(table, record) {
    const cols = TABLE_COLS[table];
    if (!cols) throw new Error(`Unknown table: ${table}`);
    const placeholders = cols.map(() => '?').join(', ');
    const stmt = this.db.prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`);
    stmt.run(this.bindValues(table, record));
    stmt.free();
    this.flush();
    return record;
  }

  putMany(table, records) {
    if (!records || !records.length) return;
    const cols = TABLE_COLS[table];
    if (!cols) throw new Error(`Unknown table: ${table}`);
    const placeholders = cols.map(() => '?').join(', ');
    const stmt = this.db.prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`);
    this.db.run('BEGIN TRANSACTION');
    try {
      for (const r of records) {
        stmt.run(this.bindValues(table, r));
      }
      this.db.run('COMMIT');
    } catch (e) {
      this.db.run('ROLLBACK');
      throw e;
    } finally {
      stmt.free();
    }
    this.flush();
  }

  remove(table, key) {
    const keyCol = KEY_COLS[table];
    if (!keyCol) throw new Error(`Unknown table: ${table}`);
    const stmt = this.db.prepare(`DELETE FROM ${table} WHERE ${keyCol} = ?`);
    stmt.run([key]);
    stmt.free();
    this.flush();
  }
}

module.exports = { SqliteStore };
