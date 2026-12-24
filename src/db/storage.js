import { DB_NAME, DB_VERSION, STORES, SQLITE_SCHEMA_SQL } from './schema.js';

/**
 * Unified LocalDB adapter:
 *  - When running inside Electron (Windows .exe) or Capacitor (Android .apk),
 *    `window.apnaNativeDb` is injected and backed by a real SQLite file on disk.
 *  - When running in a browser, it falls back seamlessly to IndexedDB.
 *
 * Every method is async so both backends expose the exact same API.
 */

let idbPromise = null;

function openIndexedDb() {
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      return reject(new Error('IndexedDB is not supported in this environment.'));
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      for (const [name, cfg] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          const store = db.createObjectStore(name, { keyPath: cfg.keyPath });
          for (const idx of cfg.indexes || []) {
            store.createIndex(idx, idx, { unique: false });
          }
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return idbPromise;
}

function hasNativeDb() {
  return typeof window !== 'undefined' && !!window.apnaNativeDb;
}

export const LocalDB = {
  driver() {
    return hasNativeDb() ? (window.apnaNativeDb.driver || 'sqlite') : 'indexeddb';
  },

  async init() {
    if (hasNativeDb()) {
      await window.apnaNativeDb.init(SQLITE_SCHEMA_SQL);
      return;
    }
    await openIndexedDb();
  },

  async getMeta(key, fallback = null) {
    if (hasNativeDb()) {
      return window.apnaNativeDb.getMeta(key, fallback);
    }
    const db = await openIndexedDb();
    return new Promise((resolve) => {
      const tx = db.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : fallback);
      req.onerror = () => resolve(fallback);
    });
  },

  async setMeta(key, value) {
    if (hasNativeDb()) {
      return window.apnaNativeDb.setMeta(key, value);
    }
    const db = await openIndexedDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async deleteMeta(key) {
    if (hasNativeDb()) {
      return window.apnaNativeDb.deleteMeta(key);
    }
    const db = await openIndexedDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async get(storeName, key) {
    if (hasNativeDb()) {
      return window.apnaNativeDb.get(storeName, key);
    }
    const db = await openIndexedDb();
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  },

  async getAll(storeName, workspaceId = null) {
    if (hasNativeDb()) {
      return window.apnaNativeDb.getAll(storeName, workspaceId);
    }
    const db = await openIndexedDb();
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = workspaceId !== null && store.indexNames.contains('workspace_id')
        ? store.index('workspace_id').getAll(workspaceId)
        : store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });
  },

  async put(storeName, record) {
    if (hasNativeDb()) {
      return window.apnaNativeDb.put(storeName, record);
    }
    const db = await openIndexedDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    });
  },

  async putMany(storeName, records) {
    if (!records || !records.length) return;
    if (hasNativeDb()) {
      return window.apnaNativeDb.putMany(storeName, records);
    }
    const db = await openIndexedDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const r of records) {
        store.put(r);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async remove(storeName, key) {
    if (hasNativeDb()) {
      return window.apnaNativeDb.remove(storeName, key);
    }
    const db = await openIndexedDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async clearWorkspace(workspaceId) {
    const names = ['accounts', 'classes', 'students', 'fee_invoices', 'attendance', 'products', 'parties', 'sales'];
    for (const storeName of names) {
      const rows = await this.getAll(storeName, workspaceId);
      const keyPath = STORES[storeName].keyPath;
      for (const r of rows) {
        // Preserve unsynced local-only rows (negative id) during bootstrap refresh
        if (typeof r.id === 'number' && r.id < 0) continue;
        await this.remove(storeName, r[keyPath]);
      }
    }
  },

  /**
   * Export the entire local workspace database as a portable JSON snapshot
   * (or native SQLite file bytes when running inside Electron/Capacitor).
   */
  async exportBackupPayload(workspaceId) {
    const [workspace, accounts, classes, students, fee_invoices, attendance, products, parties, sales, expenses, hc_patients, hc_appointments, svc_jobs, food_menu, food_orders, hosp_units, hosp_bookings, sync_queue] = await Promise.all([
      this.getMeta(`workspace_${workspaceId}`),
      this.getAll('accounts', workspaceId),
      this.getAll('classes', workspaceId),
      this.getAll('students', workspaceId),
      this.getAll('fee_invoices', workspaceId),
      this.getAll('attendance', workspaceId),
      this.getAll('products', workspaceId),
      this.getAll('parties', workspaceId),
      this.getAll('sales', workspaceId),
      this.getAll('expenses', workspaceId),
      this.getAll('hc_patients', workspaceId),
      this.getAll('hc_appointments', workspaceId),
      this.getAll('svc_jobs', workspaceId),
      this.getAll('food_menu', workspaceId),
      this.getAll('food_orders', workspaceId),
      this.getAll('hosp_units', workspaceId),
      this.getAll('hosp_bookings', workspaceId),
      this.getAll('sync_queue', workspaceId),
    ]);

    return {
      format: 'apna-bm-local-backup',
      version: 3,
      driver: this.driver(),
      exported_at: new Date().toISOString(),
      workspace_id: workspaceId,
      workspace,
      tables: { accounts, classes, students, fee_invoices, attendance, products, parties, sales, expenses, hc_patients, hc_appointments, svc_jobs, food_menu, food_orders, hosp_units, hosp_bookings, sync_queue },
    };
  },
};
