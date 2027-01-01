import { LocalDB } from '../db/storage.js';
import { Api } from './api.js';
import { Auth, detectPlatform } from './auth.js';
import { APP_VERSION } from '../config/version.js';

const listeners = new Set();

export const SyncState = {
  serverOnline: false,
  syncing: false,
  lastCheckedAt: null,
  lastSyncedAt: null,
  lastError: null,
  pendingCount: 0,
  rejectedCount: 0,
};

function emit() {
  for (const fn of listeners) {
    try {
      fn({ ...SyncState });
    } catch {}
  }
}

export function onSyncChange(fn) {
  listeners.add(fn);
  fn({ ...SyncState });
  return () => listeners.delete(fn);
}

async function computeSha256(blob) {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await blob.arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return null;
}

function attKey(studentIdOrRef, date) {
  return `${studentIdOrRef}::${date}`;
}

async function recordConflict(workspaceId, conflict) {
  try {
    const key = `sync_conflicts_${workspaceId}`;
    const existing = await LocalDB.getMeta(key, []);
    const list = Array.isArray(existing) ? existing : [];
    list.unshift({
      ...conflict,
      detected_at: new Date().toISOString(),
    });
    await LocalDB.setMeta(key, list.slice(0, 30));
  } catch {
    // ignore
  }
}

async function mergeSafeRows(table, workspaceId, incomingRows, pendingIds) {
  if (!Array.isArray(incomingRows) || incomingRows.length === 0) return;
  const toSave = [];
  for (const row of incomingRows) {
    const rid = String(row.id ?? '');
    if (pendingIds.has(`${table}:${rid}`)) {
      await recordConflict(workspaceId, {
        table,
        record_id: rid,
        label: row.name || row.number || `#${rid}`,
        resolution: 'Preserved local unsynced edit until push completes',
      });
      continue;
    }
    toSave.push({ ...row, workspace_id: workspaceId });
  }
  if (toSave.length > 0) {
    await LocalDB.putMany(table, toSave);
  }
}

async function storeSnapshotRows(workspaceId, payload, replace = false) {
  if (replace) {
    await LocalDB.clearWorkspace(workspaceId);
  }

  // Phase 4: Build set of locally pending record IDs so multi-device pull never clobbers unsynced local edits
  const pendingIds = new Set();
  if (!replace) {
    const queue = await LocalDB.getAll('sync_queue', workspaceId);
    for (const q of queue) {
      if (q.status !== 'pending') continue;
      const d = q.data || {};
      if (d.student_id) pendingIds.add(`students:${d.student_id}`);
      if (d.class_id) pendingIds.add(`classes:${d.class_id}`);
      if (d.product_id) pendingIds.add(`products:${d.product_id}`);
      if (d.party_id) pendingIds.add(`parties:${d.party_id}`);
      if (d.invoice_id) pendingIds.add(`fee_invoices:${d.invoice_id}`);
    }
  }

  if (payload.workspace) {
    await LocalDB.setMeta(`workspace_${workspaceId}`, payload.workspace);
  }
  if (payload.permissions) {
    await LocalDB.setMeta(`permissions_${workspaceId}`, payload.permissions);
  }
  if (payload.role) {
    await LocalDB.setMeta(`role_${workspaceId}`, payload.role);
  }

  if (Array.isArray(payload.accounts)) {
    await LocalDB.putMany(
      'accounts',
      payload.accounts.map((a) => ({ ...a, workspace_id: workspaceId }))
    );
  }
  await mergeSafeRows('classes', workspaceId, payload.classes, pendingIds);
  await mergeSafeRows('students', workspaceId, payload.students, pendingIds);
  await mergeSafeRows('enrollments', workspaceId, payload.enrollments, pendingIds);
  await mergeSafeRows('fee_invoices', workspaceId, payload.fee_invoices, pendingIds);
  if (Array.isArray(payload.attendance)) {
    await LocalDB.putMany(
      'attendance',
      payload.attendance.map((a) => ({
        ...a,
        key: attKey(a.student_id, a.date),
        workspace_id: workspaceId,
      }))
    );
  }
  await mergeSafeRows('products', workspaceId, payload.products, pendingIds);
  await mergeSafeRows('parties', workspaceId, payload.parties, pendingIds);
  await mergeSafeRows('sales', workspaceId, payload.sales, pendingIds);

  // Prune server-deleted rows during pull
  if (payload.existing_ids) {
    for (const table of ['classes', 'students', 'products', 'parties']) {
      if (Array.isArray(payload.existing_ids[table])) {
        const keep = new Set(payload.existing_ids[table]);
        const localRows = await LocalDB.getAll(table, workspaceId);
        for (const r of localRows) {
          if (r.id > 0 && !keep.has(r.id)) await LocalDB.remove(table, r.id);
        }
      }
    }
  }

  if (payload.server_time) {
    await LocalDB.setMeta(`cursor_${workspaceId}`, payload.server_time);
    SyncState.lastSyncedAt = payload.server_time;
  }
}

/**
 * When an offline-created record (negative temp id) is applied on the server,
 * replace the temp row with the real server row and rewrite local FKs.
 */
async function reconcileAppliedOperation(workspaceId, op, result) {
  const realData = result.data;
  if (!realData) return;

  if (op.type === 'class.create') {
    const all = await LocalDB.getAll('classes', workspaceId);
    const temp = all.find((c) => c.client_tx_id === op.client_tx_id && c.id < 0);
    if (temp) {
      await LocalDB.remove('classes', temp.id);
      const students = await LocalDB.getAll('students', workspaceId);
      for (const s of students) {
        if (s.class_id === temp.id || s.class_ref === op.client_tx_id) {
          await LocalDB.put('students', { ...s, class_id: realData.id, class_ref: null });
        }
      }
    }
    await LocalDB.put('classes', { ...realData, workspace_id: workspaceId, client_tx_id: op.client_tx_id });
  } else if (op.type === 'student.admit') {
    const all = await LocalDB.getAll('students', workspaceId);
    const temp = all.find((s) => s.client_tx_id === op.client_tx_id && s.id < 0);
    if (temp) {
      await LocalDB.remove('students', temp.id);
      const invoices = await LocalDB.getAll('fee_invoices', workspaceId);
      for (const inv of invoices) {
        if (inv.student_id === temp.id || inv.student_ref === op.client_tx_id) {
          await LocalDB.put('fee_invoices', { ...inv, student_id: realData.id, student_ref: null });
        }
      }
      const atts = await LocalDB.getAll('attendance', workspaceId);
      for (const a of atts) {
        if (a.student_id === temp.id || a.student_ref === op.client_tx_id) {
          await LocalDB.remove('attendance', a.key);
          await LocalDB.put('attendance', {
            ...a,
            key: attKey(realData.id, a.date),
            student_id: realData.id,
            student_ref: null,
          });
        }
      }
    }
    await LocalDB.put('students', { ...realData, workspace_id: workspaceId, client_tx_id: op.client_tx_id });
  } else if (op.type === 'student.update') {
    await LocalDB.put('students', { ...realData, workspace_id: workspaceId });
  } else if (op.type === 'attendance.mark') {
    await LocalDB.put('attendance', {
      ...realData,
      key: attKey(realData.student_id, realData.date),
      workspace_id: workspaceId,
    });
  } else if (op.type === 'enrollment.create') {
    const all = await LocalDB.getAll('enrollments', workspaceId);
    const temp = all.find((e) => e.client_tx_id === op.client_tx_id && e.id < 0);
    if (temp) {
      await LocalDB.remove('enrollments', temp.id);
      const invoices = await LocalDB.getAll('fee_invoices', workspaceId);
      for (const inv of invoices) {
        if (String(inv.enrollment_id) === String(temp.id) || inv.enrollment_ref === op.client_tx_id) {
          await LocalDB.put('fee_invoices', { ...inv, enrollment_id: realData.id, enrollment_ref: null });
        }
      }
    }
    await LocalDB.put('enrollments', { ...realData, workspace_id: workspaceId, client_tx_id: op.client_tx_id });
  } else if (op.type === 'fee.invoice') {
    const all = await LocalDB.getAll('fee_invoices', workspaceId);
    const temp = all.find((i) => i.client_tx_id === op.client_tx_id && i.id < 0);
    if (temp) await LocalDB.remove('fee_invoices', temp.id);
    await LocalDB.put('fee_invoices', { ...realData, workspace_id: workspaceId, client_tx_id: op.client_tx_id });
  } else if (op.type === 'fee.collect') {
    await LocalDB.put('fee_invoices', { ...realData, workspace_id: workspaceId });
  } else if (op.type === 'product.create') {
    const all = await LocalDB.getAll('products', workspaceId);
    const temp = all.find((p) => p.client_tx_id === op.client_tx_id && p.id < 0);
    if (temp) await LocalDB.remove('products', temp.id);
    await LocalDB.put('products', { ...realData, workspace_id: workspaceId, client_tx_id: op.client_tx_id });
  } else if (op.type === 'stock.adjust') {
    await LocalDB.put('products', { ...realData, workspace_id: workspaceId });
  } else if (op.type === 'party.create') {
    const all = await LocalDB.getAll('parties', workspaceId);
    const temp = all.find((p) => p.client_tx_id === op.client_tx_id && p.id < 0);
    if (temp) {
      await LocalDB.remove('parties', temp.id);
      const sales = await LocalDB.getAll('sales', workspaceId);
      for (const s of sales) {
        if (s.party_id === temp.id || s.party_ref === op.client_tx_id) {
          await LocalDB.put('sales', { ...s, party_id: realData.id, party_ref: null });
        }
      }
    }
    await LocalDB.put('parties', { ...realData, workspace_id: workspaceId, client_tx_id: op.client_tx_id });
  } else if (op.type === 'sale.create') {
    const all = await LocalDB.getAll('sales', workspaceId);
    const temp = all.find((s) => s.client_tx_id === op.client_tx_id && s.id < 0);
    if (temp) await LocalDB.remove('sales', temp.id);
    await LocalDB.put('sales', { ...realData, workspace_id: workspaceId, client_tx_id: op.client_tx_id });
  } else if (op.type === 'khata.receive' || op.type === 'khata.pay') {
    await LocalDB.put('parties', { ...realData, workspace_id: workspaceId });
  }
}

let heartbeatTimer = null;

export const SyncEngine = {
  async refreshCounts(workspaceId) {
    if (!workspaceId) return;
    const queue = await LocalDB.getAll('sync_queue', workspaceId);
    SyncState.pendingCount = queue.filter((q) => q.status === 'pending').length;
    SyncState.rejectedCount = queue.filter((q) => q.status === 'rejected').length;
    SyncState.lastSyncedAt = await LocalDB.getMeta(`cursor_${workspaceId}`, null);
    emit();
  },

  async sendDevicePing(event = 'ping') {
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const [deviceId, session, active, fcmToken] = await Promise.all([
        Auth.getDeviceId(),
        Auth.getSession(),
        Auth.getActiveWorkspace(),
        LocalDB.getMeta('fcm_token', null),
      ]);
      await Api.devicePing(session?.token || null, {
        device_id: deviceId,
        platform: detectPlatform(),
        device_name: `ApnaApp-${detectPlatform()}`,
        app_version: APP_VERSION,
        fcm_token: fcmToken || undefined,
        workspace_id: active && !active.is_demo ? active.workspace_id : null,
        template: active?.template || null,
        event,
      });
    } catch {
      // Never block app if offline or server down
    }
  },

  async checkHealth() {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      SyncState.serverOnline = false;
      SyncState.lastCheckedAt = new Date().toISOString();
      emit();
      return false;
    }
    try {
      const res = await Api.health();
      SyncState.serverOnline = !!res?.ok;
      SyncState.lastCheckedAt = new Date().toISOString();
      if (SyncState.serverOnline) SyncState.lastError = null;
    } catch {
      SyncState.serverOnline = false;
      SyncState.lastCheckedAt = new Date().toISOString();
    }
    emit();
    return SyncState.serverOnline;
  },

  async bootstrap(businessId, workspaceId, template = 'education') {
    const session = await Auth.getSession();
    if (!session?.token) throw new Error('Not logged in.');
    SyncState.syncing = true;
    SyncState.lastError = null;
    emit();
    try {
      const payload =
        template === 'education'
          ? await Api.schoolBootstrap(session.token, businessId)
          : await Api.posBootstrap(session.token, businessId);
      const wsId = payload.workspace?.id || workspaceId;
      await storeSnapshotRows(wsId, payload, true);
      SyncState.serverOnline = true;
      await this.refreshCounts(wsId);
      return payload;
    } catch (e) {
      SyncState.lastError = e.message;
      throw e;
    } finally {
      SyncState.syncing = false;
      emit();
    }
  },

  async syncNow() {
    if (SyncState.syncing) return { skipped: true };
    const session = await Auth.getSession();
    const active = await Auth.getActiveWorkspace();
    if (!session?.token || !active) return { skipped: true };

    const online = await this.checkHealth();
    if (!online) return { offline: true };

    SyncState.syncing = true;
    SyncState.lastError = null;
    emit();

    const workspaceId = active.workspace_id;
    const businessId = active.business_id;
    const deviceId = await Auth.getDeviceId();

    try {
      // 1. Push pending operations in chronological order
      const allQueue = await LocalDB.getAll('sync_queue', workspaceId);
      const pending = allQueue
        .filter((q) => q.status === 'pending')
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));

      let pushed = 0;
      let rejected = 0;

      const isSchool = active.template === 'education';

      if (pending.length > 0) {
        const batch = pending.slice(0, 200);
        const opsPayload = batch.map((q) => ({
          client_tx_id: q.client_tx_id,
          type: q.type,
          data: q.data,
          created_at: q.created_at,
        }));
        const res = isSchool
          ? await Api.schoolPush(session.token, businessId, deviceId, opsPayload)
          : await Api.posPush(session.token, businessId, deviceId, opsPayload);

        const byId = new Map(batch.map((q) => [q.client_tx_id, q]));
        for (const r of res.results || []) {
          const orig = byId.get(r.client_tx_id);
          if (!orig) continue;
          if (r.status === 'applied') {
            await reconcileAppliedOperation(workspaceId, orig, r);
            await LocalDB.put('sync_queue', {
              ...orig,
              status: 'synced',
              entity_type: r.entity_type || null,
              entity_id: r.entity_id || null,
              message: r.duplicate ? 'Already synced on server' : null,
              synced_at: new Date().toISOString(),
            });
            pushed++;
          } else if (r.status === 'rejected') {
            await LocalDB.put('sync_queue', {
              ...orig,
              status: 'rejected',
              message: r.message || 'Rejected by server',
              synced_at: new Date().toISOString(),
            });
            rejected++;
          }
          // status === 'retry' stays pending for next cycle
        }
      }

      // 2. Pull server updates since last cursor (or bootstrap if never synced)
      const cursor = await LocalDB.getMeta(`cursor_${workspaceId}`, null);
      if (cursor) {
        const pullRes = isSchool
          ? await Api.schoolPull(session.token, businessId, cursor)
          : await Api.posPull(session.token, businessId, cursor);
        await storeSnapshotRows(workspaceId, pullRes, false);
      } else {
        const bootRes = isSchool
          ? await Api.schoolBootstrap(session.token, businessId)
          : await Api.posBootstrap(session.token, businessId);
        await storeSnapshotRows(workspaceId, bootRes, true);
      }

      await this.refreshCounts(workspaceId);

      // Phase 4: Automatic Daily Cloud Backup for Paid Plans
      if (active.cloud_backup_enabled) {
        const lastBk = await LocalDB.getMeta(`last_backup_${workspaceId}`, null);
        const ageMs = lastBk ? Date.now() - new Date(lastBk).getTime() : Infinity;
        if (ageMs > 24 * 60 * 60 * 1000) {
          this.uploadOnlineBackup('Auto Daily Cloud Backup').catch(() => {});
        }
      }

      return { ok: true, pushed, rejected };
    } catch (e) {
      SyncState.lastError = e.message;
      if (!e.status || e.status >= 500) {
        SyncState.serverOnline = false;
      }
      return { ok: false, error: e.message };
    } finally {
      SyncState.syncing = false;
      emit();
    }
  },

  async downloadLocalBackup() {
    if (typeof window !== 'undefined' && window.apnaNativeDb?.saveManualBackup) {
      const dest = await window.apnaNativeDb.saveManualBackup();
      if (window.apnaNativeDb.openBackupFolder) {
        window.apnaNativeDb.openBackupFolder().catch(() => {});
      }
      return dest;
    }

    const active = await Auth.getActiveWorkspace();
    if (!active) throw new Error('No active workspace.');
    const payload = await LocalDB.exportBackupPayload(active.workspace_id);
    const jsonStr = JSON.stringify(payload, null, 2);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `apna-school-backup-${active.business_id}-${stamp}.json`;

    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return filename;
  },

  async uploadOnlineBackup(note = 'Manual app backup') {
    const session = await Auth.getSession();
    const active = await Auth.getActiveWorkspace();
    if (!session?.token || !active) throw new Error('Not logged in.');

    const online = await this.checkHealth();
    if (!online) throw new Error('Server is offline. Backup saved locally only. / سرور آف لائن ہے۔');

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    let blob;
    let filename;
    if (typeof window !== 'undefined' && window.apnaNativeDb?.readRawBytes) {
      const raw = await window.apnaNativeDb.readRawBytes();
      blob = new Blob([new Uint8Array(raw)], { type: 'application/x-sqlite3' });
      filename = `backup_${active.business_id}_${stamp}.sqlite`;
    } else {
      const payload = await LocalDB.exportBackupPayload(active.workspace_id);
      blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      filename = `backup_${active.business_id}_${stamp}.json`;
    }

    const sha256 = await computeSha256(blob);
    const deviceId = await Auth.getDeviceId();

    const fd = new FormData();
    fd.append('file', blob, filename);
    fd.append('device_id', deviceId);
    fd.append('device_name', `ApnaApp (${detectPlatform()})`);
    fd.append('platform', detectPlatform());
    fd.append('app_version', APP_VERSION);
    fd.append('note', note);
    if (sha256) fd.append('sha256', sha256);

    const res = await Api.uploadBackup(session.token, active.business_id, fd);
    await LocalDB.setMeta(`last_backup_${active.workspace_id}`, new Date().toISOString());
    return res;
  },

  async retryRejected(workspaceId) {
    const queue = await LocalDB.getAll('sync_queue', workspaceId);
    let count = 0;
    for (const q of queue) {
      if (q.status === 'rejected') {
        await LocalDB.put('sync_queue', { ...q, status: 'pending', message: 'Retrying…' });
        count++;
      }
    }
    await this.refreshCounts(workspaceId);
    if (count > 0) {
      await this.syncNow();
    }
    return count;
  },

  async discardQueueItem(workspaceId, clientTxId) {
    await LocalDB.remove('sync_queue', clientTxId);
    await this.refreshCounts(workspaceId);
  },

  async getConflicts(workspaceId) {
    const list = await LocalDB.getMeta(`sync_conflicts_${workspaceId}`, []);
    return Array.isArray(list) ? list : [];
  },

  async clearConflicts(workspaceId) {
    await LocalDB.setMeta(`sync_conflicts_${workspaceId}`, []);
  },

  async restoreFromCloud() {
    const active = await Auth.getActiveWorkspace();
    if (!active) throw new Error('No active workspace.');
    return this.bootstrap(active.business_id, active.workspace_id, active.template);
  },

  startAutoSync(intervalMs = 30000) {
    if (heartbeatTimer) clearInterval(heartbeatTimer);

    const trigger = () => {
      this.syncNow().catch(() => {});
    };

    window.addEventListener('online', trigger);
    window.addEventListener('offline', () => {
      SyncState.serverOnline = false;
      emit();
    });

    this.checkHealth().then((ok) => {
      if (ok) trigger();
    });

    heartbeatTimer = setInterval(trigger, intervalMs);
  },
};
