import { LocalDB } from '../db/storage.js';
import { SchoolStore, todayStr, currentMonthStr } from '../services/school.js';
import { SyncEngine, SyncState } from '../services/sync.js';
import { Auth } from '../services/auth.js';
import { Branding } from '../services/branding.js';
import { getServerUrl, setServerUrl } from '../services/api.js';
import {
  importStudentsFromExcel,
  downloadStudentExcelTemplate,
  getStudentImportBatchesOffline,
  bulkDeleteStudentsOffline,
  undoStudentImportBatchOffline,
  findDuplicateStudentGroupsOffline,
} from '../services/excelImport.js';
import { esc, money, shortTime, showToast, shareOnWhatsApp } from './helpers.js';

export async function renderDashboard(el, ws, navigate) {
  const stats = await SchoolStore.getDashboardStats(ws.workspace_id);
  const wsMeta = await LocalDB.getMeta(`workspace_${ws.workspace_id}`, {});
  const cur = wsMeta?.currency || 'Rs.';

  el.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card stat-clickable" role="button" tabindex="0" data-go="students" data-clear-stu="1">
        <div class="stat-label">Active Students / کل طلبہ <span class="stat-go">→</span></div>
        <div class="stat-value">${stats.totalStudents}</div>
      </div>
      <div class="stat-card stat-clickable" role="button" tabindex="0" data-go="classes">
        <div class="stat-label">Classes / کلاسز <span class="stat-go">→</span></div>
        <div class="stat-value">${stats.totalClasses}</div>
      </div>
      <div class="stat-card stat-clickable" role="button" tabindex="0" data-go="attendance" data-today="1">
        <div class="stat-label">Today Present / آج حاضر <span class="stat-go">→</span></div>
        <div class="stat-value" style="color:var(--ok);">${stats.presentToday} <span style="font-size:14px;color:var(--danger);">/ ${stats.absentToday} A</span></div>
      </div>
      <div class="stat-card stat-clickable" role="button" tabindex="0" data-go="fees" data-fee-status="unpaid">
        <div class="stat-label">Pending Fees / بقایا فیس <span class="stat-go">→</span></div>
        <div class="stat-value" style="color:var(--warn);">${esc(money(stats.totalDue, cur))}</div>
      </div>
      <div class="stat-card stat-clickable" role="button" tabindex="0" data-go="sync">
        <div class="stat-label">Pending Sync / اپ لوڈ باقی <span class="stat-go">→</span></div>
        <div class="stat-value" style="color:${stats.pendingSync > 0 ? 'var(--warn)' : 'var(--ok)'};">${stats.pendingSync}</div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">Quick Actions / فوری کام</h3>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button class="btn btn-primary" data-go="attendance">Mark Attendance / حاضری لگائیں</button>
        <button class="btn btn-primary" data-go="fees">Collect Fees / فیس وصول کریں</button>
        <button class="btn btn-outline" data-go="students">Admit Student / نیا داخلہ</button>
        <button class="btn btn-outline" data-go="classes">Add Class / نئی کلاس</button>
        <button class="btn btn-outline" data-go="sync">Sync &amp; Backup / بیک اپ</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">Offline Protection / آف لائن سسٹم کی حالت</h3>
      </div>
      <p style="margin:0;font-size:13.5px;color:var(--muted);line-height:1.6;">
        Storage Driver: <strong>${esc(LocalDB.driver().toUpperCase())}</strong> &bull;
        Last Synced: <strong>${esc(shortTime(SyncState.lastSyncedAt))}</strong><br/>
        All entries save directly on this device first. Even if the internet or website server is completely down, your school work continues uninterrupted and syncs automatically when back online.
      </p>
    </div>
  `;

  el.querySelectorAll('[data-go]').forEach((b) => {
    const trigger = () => {
      const opts = {};
      if (b.dataset.feeStatus) opts.feeStatus = b.dataset.feeStatus;
      if (b.dataset.today) opts.attDate = todayStr();
      if (b.dataset.clearStu) opts.clearStudentFilters = true;
      navigate(b.dataset.go, opts);
    };
    b.addEventListener('click', trigger);
    b.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        trigger();
      }
    });
  });
}

export async function renderClasses(el, ws, rerender) {
  const [classes, students] = await Promise.all([
    LocalDB.getAll('classes', ws.workspace_id),
    LocalDB.getAll('students', ws.workspace_id),
  ]);
  classes.sort((a, b) => String(a.name).localeCompare(String(b.name)));

  const countByClass = new Map();
  for (const s of students) {
    if (s.status !== 'left' && s.class_id != null) {
      countByClass.set(String(s.class_id), (countByClass.get(String(s.class_id)) || 0) + 1);
    }
  }

  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h3 class="card-title">Add New Class / Course — نئی کلاس یا کورس بنائیں</h3></div>
      <form id="cls-form">
        <div class="form-grid">
          <div class="field"><label>Class / Course Name *</label><input id="cls-name" placeholder="e.g. Class 9 or AutoCAD" required /></div>
          <div class="field"><label>Section / Batch</label><input id="cls-section" placeholder="A / Morning / Evening" /></div>
          <div class="field">
            <label>Billing Type / فیس کی قسم</label>
            <select id="cls-billing-type">
              <option value="monthly">Monthly Fee (School / ماہانہ)</option>
              <option value="course">Full Course Fee (Academy / یکمشت کورس)</option>
            </select>
          </div>
          <div class="field"><label id="cls-fee-label">Monthly Fee (Rs.)</label><input id="cls-fee" type="number" min="0" value="0" /></div>
          <div class="field" id="cls-dur-val-wrap" style="display:none;"><label>Duration Value / مدت</label><input id="cls-dur-val" type="number" min="1" placeholder="e.g. 3" /></div>
          <div class="field" id="cls-dur-unit-wrap" style="display:none;">
            <label>Duration Unit</label>
            <select id="cls-dur-unit">
              <option value="months">Months / مہینے</option>
              <option value="weeks">Weeks / ہفتے</option>
              <option value="days">Days / دن</option>
            </select>
          </div>
          <div class="field"><label>Teacher / Instructor</label><input id="cls-teacher" placeholder="Optional" /></div>
        </div>
        <button type="submit" class="btn btn-primary">Save Class / Course Offline</button>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Classes &amp; Courses (${classes.length})</h3></div>
      ${
        classes.length === 0
          ? `<div class="empty-state">No classes or courses yet. Add your first one above.</div>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Class / Course</th><th>Type &amp; Duration</th><th>Fee</th><th>Students</th><th>Sync</th></tr></thead>
              <tbody>
                ${classes
                  .map((c) => {
                    const isCourse = (c.billing_type || 'monthly') === 'course';
                    const durText = isCourse && c.duration_value ? `${c.duration_value} ${c.duration_unit || 'months'}` : '—';
                    return `<tr>
                      <td><strong>${esc(c.name)}</strong>${c.section ? ` <small style="color:var(--muted);">(${esc(c.section)})</small>` : ''}${c.teacher_name ? `<br/><small style="color:var(--muted);">${esc(c.teacher_name)}</small>` : ''}</td>
                      <td><span class="pill ${isCourse ? 'pill-info' : 'pill-ok'}">${isCourse ? 'Course' : 'Monthly'}</span>${isCourse && durText !== '—' ? ` <small style="color:var(--muted);">${esc(durText)}</small>` : ''}</td>
                      <td>${esc(money(c.monthly_fee))}<br/><small style="color:var(--muted);">${isCourse ? 'Full Course' : '/ month'}</small></td>
                      <td>${countByClass.get(String(c.id)) || 0}</td>
                      <td>${c.id < 0 ? `<span class="pill pill-off">Pending</span>` : `<span class="pill pill-ok">Synced</span>`}</td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table></div>`
      }
    </div>
  `;

  const billingTypeSel = el.querySelector('#cls-billing-type');
  const feeLabel = el.querySelector('#cls-fee-label');
  const durValWrap = el.querySelector('#cls-dur-val-wrap');
  const durUnitWrap = el.querySelector('#cls-dur-unit-wrap');
  const syncClsForm = () => {
    const isCourse = billingTypeSel.value === 'course';
    feeLabel.textContent = isCourse ? 'Total Course Fee (Rs.)' : 'Monthly Fee (Rs.)';
    durValWrap.style.display = isCourse ? '' : 'none';
    durUnitWrap.style.display = isCourse ? '' : 'none';
  };
  billingTypeSel.addEventListener('change', syncClsForm);
  syncClsForm();

  el.querySelector('#cls-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await SchoolStore.createClass(ws.workspace_id, {
        name: el.querySelector('#cls-name').value,
        section: el.querySelector('#cls-section').value,
        billing_type: billingTypeSel.value,
        duration_value: el.querySelector('#cls-dur-val').value || null,
        duration_unit: el.querySelector('#cls-dur-unit').value || 'months',
        monthly_fee: el.querySelector('#cls-fee').value,
        teacher_name: el.querySelector('#cls-teacher').value,
      });
      showToast(billingTypeSel.value === 'course' ? 'Course saved locally! / کورس محفوظ ہو گیا' : 'Class saved locally! / کلاس محفوظ ہو گئی');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });
}

export async function renderStudents(el, ws, rerender, state) {
  const [classes, students, importBatches] = await Promise.all([
    LocalDB.getAll('classes', ws.workspace_id),
    LocalDB.getAll('students', ws.workspace_id),
    getStudentImportBatchesOffline(ws.workspace_id),
  ]);
  const classMap = new Map(classes.map((c) => [String(c.id), c]));
  students.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  const filterCls = state.stuClass || '';
  const selectedIds = new Set();

  const editing = state.editingStudentId
    ? students.find((s) => String(s.id) === String(state.editingStudentId))
    : null;

  el.innerHTML = `
    <div class="card" style="border-left:4px solid var(--primary);">
      <div class="card-head">
        <h3 class="card-title">📥 One-Tap Excel / CSV Student Import / ایکسل سے طلبہ امپورٹ</h3>
        <button type="button" id="dl-stu-tpl" class="btn btn-outline btn-sm">Download Sample Excel</button>
      </div>
      <div class="toolbar" style="margin-bottom:0;">
        <input type="file" id="stu-excel-file" accept=".xlsx,.xls,.csv" style="flex:1;" />
        <button type="button" id="stu-excel-btn" class="btn btn-primary btn-sm">Import All Students / امپورٹ کریں</button>
      </div>
      ${
        importBatches.length > 0
          ? `<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);">
              <div style="font-size:11px;font-weight:700;color:var(--muted);margin-bottom:6px;">↩️ Recent Excel Imports (1-Click Undo / غلط فائل ہٹائیں):</div>
              <div style="display:flex;flex-wrap:wrap;gap:8px;">
                ${importBatches
                  .map(
                    (b) => `<div style="display:inline-flex;align-items:center;gap:8px;padding:6px 10px;border-radius:10px;background:#f8fafc;border:1px solid var(--border);font-size:11px;">
                      <strong>📄 ${esc(b.file_name)}</strong>
                      <span style="color:var(--muted);">(${b.imported} طلبہ • ${b.created_at ? esc(new Date(b.created_at).toLocaleDateString()) : ''})</span>
                      <button type="button" class="btn btn-danger btn-sm undo-import-btn" data-batch="${esc(b.id)}" style="padding:3px 8px;font-size:11px;">↩️ Undo Import</button>
                    </div>`
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">${editing ? `Edit Student: ${esc(editing.name)}` : 'Admit New Student / نیا طالب علم داخل کریں'}</h3>
        ${editing ? `<button type="button" id="cancel-edit" class="btn btn-outline btn-sm">Cancel Edit</button>` : ''}
      </div>
      <form id="stu-form">
        <div class="form-grid">
          <div class="field"><label>Student Name *</label><input id="stu-name" value="${esc(editing?.name || '')}" required /></div>
          <div class="field"><label>Class</label>
            <select id="stu-class">
              <option value="">— Select Class —</option>
              ${classes
                .map(
                  (c) =>
                    `<option value="${c.id}" ${String(editing?.class_id || '') === String(c.id) ? 'selected' : ''}>${esc(c.name)}${c.section ? ` (${esc(c.section)})` : ''}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="field"><label>Roll No</label><input id="stu-roll" value="${esc(editing?.roll_no || '')}" /></div>
          <div class="field"><label>Guardian Name / والد کا نام</label><input id="stu-guardian" value="${esc(editing?.guardian_name || '')}" /></div>
          <div class="field"><label>Phone / موبائل نمبر</label><input id="stu-phone" value="${esc(editing?.phone || '')}" /></div>
          <div class="field"><label>Monthly Fee (Rs.)</label><input id="stu-fee" type="number" min="0" value="${esc(editing?.monthly_fee ?? '')}" placeholder="Auto from class" /></div>
          <div class="field"><label>Address</label><input id="stu-address" value="${esc(editing?.address || '')}" /></div>
          ${
            editing
              ? `<div class="field"><label>Status</label>
                  <select id="stu-status">
                    <option value="active" ${editing.status !== 'left' ? 'selected' : ''}>Active</option>
                    <option value="left" ${editing.status === 'left' ? 'selected' : ''}>Left</option>
                  </select>
                </div>`
              : ''
          }
        </div>
        <button type="submit" class="btn btn-primary">${editing ? 'Save Changes / تبدیلی محفوظ کریں' : 'Admit Student / داخلہ محفوظ کریں'}</button>
      </form>
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title" id="stu-count">Students (${students.length})</h3>
        <button type="button" id="stu-dedupe-btn" class="btn btn-outline btn-sm" style="color:#b45309;border-color:#fde68a;background:#fffbeb;">🧹 Remove Duplicates / ڈبل صاف کریں</button>
      </div>
      <div class="toolbar">
        <input id="stu-search" placeholder="Search name, roll #, family #, phone…" value="${esc(state.stuSearch || '')}" style="min-width:240px;flex:1;max-width:360px;" />
        <select id="stu-filter-cls">
          <option value="">All Classes</option>
          ${classes.map((c) => `<option value="${c.id}" ${filterCls === String(c.id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
        </select>
      </div>
      <div id="stu-bulk-bar" style="display:none;margin-bottom:10px;padding:10px 12px;border-radius:10px;background:#fff1f2;border:1px solid #fecdd3;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
        <div style="font-size:12px;font-weight:700;color:#9f1239;">
          <span id="stu-sel-count">0 Selected</span>
          <button type="button" id="stu-sel-all-matched" class="btn btn-outline btn-sm" style="margin-left:8px;font-size:11px;">Select All Matching</button>
        </div>
        <div style="display:flex;gap:8px;">
          <button type="button" id="stu-sel-clear" class="btn btn-outline btn-sm">Cancel</button>
          <button type="button" id="stu-bulk-del-btn" class="btn btn-danger btn-sm">🗑️ Delete Selected</button>
        </div>
      </div>
      <div id="stu-list-wrap"></div>
    </div>
  `;

  const listWrap = el.querySelector('#stu-list-wrap');
  const countEl = el.querySelector('#stu-count');
  const bulkBar = el.querySelector('#stu-bulk-bar');
  const selCountEl = el.querySelector('#stu-sel-count');
  let lastMatched = [];

  function syncBulkBar() {
    if (selectedIds.size > 0) {
      bulkBar.style.display = 'flex';
      selCountEl.textContent = `☑ ${selectedIds.size} Selected / منتخب`;
    } else {
      bulkBar.style.display = 'none';
    }
  }

  function updateStudentTable() {
    const q = (state.stuSearch || '').trim().toLowerCase();
    const clsFilter = state.stuClass || '';

    const matched = students.filter((s) => {
      if (clsFilter && String(s.class_id || '') !== clsFilter) return false;
      if (!q) return true;
      return (
        String(s.roll_no || '').toLowerCase().includes(q) ||
        String(s.family_code || '').toLowerCase().includes(q) ||
        String(s.name || '').toLowerCase().includes(q) ||
        String(s.phone || '').toLowerCase().includes(q) ||
        String(s.guardian_name || '').toLowerCase().includes(q)
      );
    });

    // Prioritize exact roll_no match at the very top
    if (q) {
      matched.sort((a, b) => {
        const aExact = String(a.roll_no || '').toLowerCase() === q ? 0 : 1;
        const bExact = String(b.roll_no || '').toLowerCase() === q ? 0 : 1;
        return aExact - bExact;
      });
    }

    lastMatched = matched;
    const showing = matched.slice(0, 100);
    countEl.textContent =
      matched.length > showing.length
        ? `Students (${matched.length} — showing first ${showing.length}, type to filter)`
        : `Students (${matched.length})`;

    if (showing.length === 0) {
      listWrap.innerHTML = `<div class="empty-state">No students found.</div>`;
      syncBulkBar();
      return;
    }

    const allShowingSelected = showing.length > 0 && showing.every((s) => selectedIds.has(String(s.id)));

    listWrap.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th style="width:32px;"><input type="checkbox" id="stu-check-all" ${allShowingSelected ? 'checked' : ''} /></th><th>Student</th><th>Class</th><th>Phone</th><th>Fee / Balance</th><th>Child Access (PIN)</th><th></th></tr></thead>
      <tbody>
        ${showing
          .map((s) => {
            const cls = classMap.get(String(s.class_id));
            const pin = s.portal_pin || String((Math.abs(Number(s.id || 1000)) % 9000) + 1000);
            const phone = String(s.phone || '').replace(/[^0-9]/g, '');
            const waPhone = phone.startsWith('0') ? `92${phone.slice(1)}` : phone;
            const waText = encodeURIComponent(`Assalam-o-Alaikum! Parent Portal Access for ${s.name} (${ws.name}):\nRoll/Family: ${s.family_code || s.roll_no || s.id}\nPortal PIN: ${pin}\nLink: https://apnasahiwal.com/download-app`);
            return `<tr>
              <td><input type="checkbox" class="stu-row-chk" data-id="${s.id}" ${selectedIds.has(String(s.id)) ? 'checked' : ''} /></td>
              <td><strong>${esc(s.name)}</strong>${s.roll_no ? ` <small style="color:var(--muted);">#${esc(s.roll_no)}</small>` : ''}${s.family_code ? ` <span class="pill pill-info" style="padding:2px 6px;font-size:10px;">Fam: ${esc(s.family_code)}</span>` : ''}${s.guardian_name ? `<br/><small style="color:var(--muted);">${esc(s.guardian_name)}</small>` : ''}</td>
              <td>${esc(cls?.name || '—')}</td>
              <td>${esc(s.phone || '—')}</td>
              <td>${esc(money(s.monthly_fee))}<br/><small style="color:${Number(s.balance) > 0 ? 'var(--danger)' : 'var(--muted)'};">Due: ${esc(money(s.balance))}</small></td>
              <td>
                <span class="pill pill-ok" style="font-family:monospace;">PIN: ${esc(pin)}</span>
                ${waPhone ? `<a href="https://wa.me/${waPhone}?text=${waText}" target="_blank" class="btn btn-outline btn-sm" style="text-decoration:none;margin-left:4px;">WhatsApp</a>` : ''}
              </td>
              <td>
                <button type="button" class="btn btn-primary btn-sm enroll-stu" data-id="${s.id}" style="margin-right:4px;">+ Course</button>
                <button type="button" class="btn btn-outline btn-sm edit-stu" data-id="${s.id}">Edit</button>
              </td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table></div>`;
    syncBulkBar();
  }

  updateStudentTable();

  listWrap.addEventListener('change', (e) => {
    if (e.target.id === 'stu-check-all') {
      const checked = e.target.checked;
      lastMatched.slice(0, 100).forEach((s) => {
        if (checked) selectedIds.add(String(s.id));
        else selectedIds.delete(String(s.id));
      });
      updateStudentTable();
      return;
    }
    const rowChk = e.target.closest('.stu-row-chk');
    if (rowChk) {
      if (rowChk.checked) selectedIds.add(String(rowChk.dataset.id));
      else selectedIds.delete(String(rowChk.dataset.id));
      syncBulkBar();
    }
  });

  el.querySelector('#stu-sel-all-matched')?.addEventListener('click', () => {
    lastMatched.forEach((s) => selectedIds.add(String(s.id)));
    updateStudentTable();
  });

  el.querySelector('#stu-sel-clear')?.addEventListener('click', () => {
    selectedIds.clear();
    updateStudentTable();
  });

  el.querySelector('#stu-bulk-del-btn')?.addEventListener('click', async () => {
    if (selectedIds.size === 0) return;
    if (!window.confirm(`Delete ${selectedIds.size} selected student(s)? Students with fee invoices are kept safe.`)) return;
    const res = await bulkDeleteStudentsOffline(ws.workspace_id, Array.from(selectedIds));
    showToast(`Deleted ${res.deleted} student(s)${res.protected ? ` (${res.protected} protected)` : ''}.`);
    rerender();
  });

  el.querySelector('#stu-dedupe-btn')?.addEventListener('click', async () => {
    const groups = await findDuplicateStudentGroupsOffline(ws.workspace_id);
    if (groups.length === 0) {
      showToast('No duplicate students found! / کوئی ڈبل طالب علم نہیں ملا');
      return;
    }

    const selectedDup = new Set();
    groups.forEach((g) => g.duplicates.forEach((d) => { if (!d.has_invoices) selectedDup.add(String(d.id)); }));

    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,0.72);display:flex;align-items:center;justify-content:center;padding:16px;';
    document.body.appendChild(overlay);

    let searchVal = '';

    function renderDupModal() {
      const q = searchVal.trim().toLowerCase();
      const visible = groups.filter((g) => {
        if (!q) return true;
        return [g.keep, ...g.duplicates].some((r) =>
          `${r.name} ${r.roll_no} ${r.phone} ${r.class_name} ${r.guardian_name}`.toLowerCase().includes(q)
        );
      });

      overlay.innerHTML = `
        <div style="width:100%;max-width:680px;max-height:88vh;background:#ffffff;color:#0f172a;border-radius:16px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 24px 60px rgba(0,0,0,0.35);">
          <div style="padding:14px 18px;background:#fffbeb;border-bottom:1px solid #fde68a;display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <div>
              <div style="font-weight:800;font-size:14px;color:#78350f;">🧹 Review Duplicate Students / ڈبل طلبہ کی جانچ پڑتال</div>
              <div style="font-size:11px;color:#92400e;">Uncheck any student you want to KEEP. Only checked rows will be deleted.</div>
            </div>
            <button type="button" id="dup-close" class="btn btn-outline btn-sm">✕ Close</button>
          </div>
          <div style="padding:10px 16px;border-bottom:1px solid #e2e8f0;background:#f8fafc;display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
            <input type="text" id="dup-search" value="${esc(searchVal)}" placeholder="🔍 Filter by name, class, roll #, phone…" style="flex:1;min-width:200px;padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:12px;" />
            <button type="button" id="dup-sel-all" class="btn btn-outline btn-sm">☑ Select All</button>
            <button type="button" id="dup-sel-none" class="btn btn-outline btn-sm">☐ Unselect All</button>
          </div>
          <div style="padding:12px 16px;overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:10px;">
            ${
              visible.length === 0
                ? `<div style="text-align:center;color:#64748b;padding:24px;font-size:12px;">No duplicates match your search.</div>`
                : visible
                    .map(
                      (g) => `
                  <div style="border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
                    <div style="padding:8px 12px;background:#f0fdf4;border-bottom:1px solid #bbf7d0;font-size:12px;color:#166534;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;">
                      <div>✅ <strong>KEEP:</strong> ${esc(g.keep.name)} ${g.keep.roll_no ? `#${esc(g.keep.roll_no)}` : ''} • ${esc(g.keep.class_name)} • ${esc(g.keep.phone || '—')}</div>
                      <span style="font-size:10px;font-weight:800;background:#dcfce7;padding:2px 8px;border-radius:999px;">SAFE</span>
                    </div>
                    <div>
                      ${g.duplicates
                        .map(
                          (d) => `
                        <label style="padding:8px 12px;border-top:1px solid #f1f5f9;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;cursor:pointer;">
                          <span style="display:flex;align-items:center;gap:8px;">
                            <input type="checkbox" class="dup-chk" data-id="${d.id}" ${d.has_invoices ? 'disabled' : selectedDup.has(String(d.id)) ? 'checked' : ''} />
                            <strong>${esc(d.name)}</strong> ${d.roll_no ? `<small>#${esc(d.roll_no)}</small>` : ''} • <small style="color:#64748b;">${esc(d.class_name)} • ${esc(d.phone || '—')}</small>
                          </span>
                          ${d.has_invoices ? `<span style="font-size:10px;font-weight:700;background:#fef3c7;color:#92400e;padding:2px 8px;border-radius:999px;">🔒 Protected</span>` : `<span style="font-size:10px;font-weight:700;background:#ffe4e6;color:#be123c;padding:2px 8px;border-radius:999px;">Duplicate</span>`}
                        </label>`
                        )
                        .join('')}
                    </div>
                  </div>`
                    )
                    .join('')
            }
          </div>
          <div style="padding:12px 16px;border-top:1px solid #e2e8f0;background:#f8fafc;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
            <div style="font-size:12px;color:#475569;">Selected to Delete: <strong style="color:#dc2626;">${selectedDup.size}</strong></div>
            <div style="display:flex;gap:8px;">
              <button type="button" id="dup-cancel" class="btn btn-outline btn-sm">Cancel</button>
              <button type="button" id="dup-confirm" class="btn btn-danger btn-sm" ${selectedDup.size === 0 ? 'disabled' : ''}>🗑️ Delete Selected (${selectedDup.size})</button>
            </div>
          </div>
        </div>
      `;

      overlay.querySelector('#dup-close').onclick = () => overlay.remove();
      overlay.querySelector('#dup-cancel').onclick = () => overlay.remove();
      overlay.querySelector('#dup-search').oninput = (e) => {
        searchVal = e.target.value;
        const pos = e.target.selectionStart;
        renderDupModal();
        const inp = overlay.querySelector('#dup-search');
        if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
      };
      overlay.querySelector('#dup-sel-all').onclick = () => {
        visible.forEach((g) => g.duplicates.forEach((d) => { if (!d.has_invoices) selectedDup.add(String(d.id)); }));
        renderDupModal();
      };
      overlay.querySelector('#dup-sel-none').onclick = () => {
        selectedDup.clear();
        renderDupModal();
      };
      overlay.querySelectorAll('.dup-chk').forEach((chk) => {
        chk.onchange = () => {
          if (chk.checked) selectedDup.add(String(chk.dataset.id));
          else selectedDup.delete(String(chk.dataset.id));
          renderDupModal();
        };
      });
      overlay.querySelector('#dup-confirm').onclick = async () => {
        if (selectedDup.size === 0) return;
        if (!window.confirm(`Permanently delete ${selectedDup.size} selected duplicate student(s)?`)) return;
        const res = await bulkDeleteStudentsOffline(ws.workspace_id, Array.from(selectedDup));
        overlay.remove();
        showToast(`Removed ${res.deleted} selected duplicate student(s)!`);
        rerender();
      };
    }

    renderDupModal();
  });

  el.querySelectorAll('.undo-import-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!window.confirm('Undo this entire Excel import? All students from this file (without paid invoices) will be removed.')) return;
      const res = await undoStudentImportBatchOffline(ws.workspace_id, btn.dataset.batch);
      showToast(`Undo complete: removed ${res.deleted} student(s)${res.classesRemoved ? ` & ${res.classesRemoved} empty class(es)` : ''}.`);
      rerender();
    });
  });

  listWrap.addEventListener('click', async (e) => {
    const enrollBtn = e.target.closest('.enroll-stu');
    if (enrollBtn) {
      const stu = students.find((s) => String(s.id) === enrollBtn.dataset.id);
      if (!stu) return;
      const existingEnrs = (await LocalDB.getAll('enrollments', ws.workspace_id)).filter(
        (x) => String(x.student_id) === String(stu.id)
      );
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.68);display:flex;align-items:center;justify-content:center;padding:16px;';
      overlay.innerHTML = `
        <div style="width:100%;max-width:480px;max-height:90vh;overflow:auto;background:#fff;color:#0f172a;border-radius:16px;padding:18px;box-shadow:0 24px 60px rgba(0,0,0,.35);">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <h3 style="margin:0;font-size:16px;">Enroll in Course / کورس میں داخلہ</h3>
            <button type="button" id="enr-close" class="btn btn-outline btn-sm">✕</button>
          </div>
          <div style="font-size:12px;color:#475569;margin-bottom:10px;">
            Student: <strong>${esc(stu.name)}</strong> ${stu.roll_no ? `(#${esc(stu.roll_no)})` : ''}
            ${existingEnrs.length ? `<div style="margin-top:6px;">Enrolled (${existingEnrs.length}): ${existingEnrs.map((x) => { const c = classMap.get(String(x.class_id)); return `<span class="pill pill-info" style="font-size:10px;margin:2px;">${esc(c?.name || 'Course')} (${esc(money(x.final_fee))})</span>`; }).join('')}</div>` : ''}
          </div>
          <form id="enr-form" class="form-grid" style="grid-template-columns:1fr 1fr;gap:10px;">
            <div class="field" style="grid-column:1/-1;">
              <label>Select Class / Course *</label>
              <select id="enr-class" required>
                <option value="">-- Choose Course / Class --</option>
                ${classes.map((c) => `<option value="${c.id}" data-fee="${c.monthly_fee}" data-type="${c.billing_type || 'monthly'}" data-dv="${c.duration_value || ''}" data-du="${c.duration_unit || 'months'}">${esc(c.name)} — ${money(c.monthly_fee)} (${(c.billing_type || 'monthly') === 'course' ? `Course${c.duration_value ? ` ${c.duration_value} ${c.duration_unit || 'mo'}` : ''}` : 'Monthly'})</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Total Fee (Rs.) *</label>
              <input id="enr-total-fee" type="number" min="0" required />
            </div>
            <div class="field">
              <label>Discount (Rs.)</label>
              <input id="enr-discount" type="number" min="0" value="0" />
            </div>
            <div class="field">
              <label>Duration</label>
              <input id="enr-dur-val" type="number" min="1" placeholder="e.g. 3" />
            </div>
            <div class="field">
              <label>Unit</label>
              <select id="enr-dur-unit">
                <option value="months">Months</option>
                <option value="weeks">Weeks</option>
                <option value="days">Days</option>
              </select>
            </div>
            <div class="field" style="grid-column:1/-1;">
              <label>Payment Plan / ادائیگی کا طریقہ</label>
              <select id="enr-plan">
                <option value="full">Full Course Payment (accepts partial receipts too)</option>
                <option value="installments">Installments Plan (اقساط)</option>
              </select>
            </div>
            <div class="field" id="enr-inst-wrap" style="display:none;grid-column:1/-1;">
              <label>Number of Installments / قسطوں کی تعداد</label>
              <input id="enr-inst-count" type="number" min="2" max="24" value="2" />
            </div>
            <div class="field" style="grid-column:1/-1;">
              <label>Start Date</label>
              <input id="enr-start" type="date" value="${todayStr()}" />
            </div>
            <div style="grid-column:1/-1;display:flex;justify-content:flex-end;gap:8px;margin-top:6px;">
              <button type="button" id="enr-cancel" class="btn btn-outline btn-sm">Cancel</button>
              <button type="submit" class="btn btn-primary btn-sm">Enroll &amp; Create Challan</button>
            </div>
          </form>
        </div>
      `;
      document.body.appendChild(overlay);
      const close = () => overlay.remove();
      overlay.querySelector('#enr-close').onclick = close;
      overlay.querySelector('#enr-cancel').onclick = close;

      const clsSel = overlay.querySelector('#enr-class');
      const feeInp = overlay.querySelector('#enr-total-fee');
      const dvInp = overlay.querySelector('#enr-dur-val');
      const duSel = overlay.querySelector('#enr-dur-unit');
      const planSel = overlay.querySelector('#enr-plan');
      const instWrap = overlay.querySelector('#enr-inst-wrap');

      clsSel.addEventListener('change', () => {
        const opt = clsSel.selectedOptions[0];
        if (!opt || !opt.value) return;
        feeInp.value = opt.dataset.fee || '0';
        dvInp.value = opt.dataset.dv || '';
        duSel.value = opt.dataset.du || 'months';
      });
      planSel.addEventListener('change', () => {
        instWrap.style.display = planSel.value === 'installments' ? '' : 'none';
      });

      overlay.querySelector('#enr-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const cls = classes.find((c) => String(c.id) === clsSel.value);
        if (!cls) return showToast('Select a course first.');
        try {
          const res = await SchoolStore.enrollStudent(ws.workspace_id, stu, cls, {
            billing_type: cls.billing_type === 'course' ? 'course' : 'course',
            total_fee: Number(feeInp.value || 0),
            discount: Number(overlay.querySelector('#enr-discount').value || 0),
            duration_value: dvInp.value ? Number(dvInp.value) : null,
            duration_unit: duSel.value,
            payment_plan_type: planSel.value,
            installment_count: planSel.value === 'installments' ? Number(overlay.querySelector('#enr-inst-count').value || 2) : null,
            start_date: overlay.querySelector('#enr-start').value || todayStr(),
            generateInvoice: true,
          });
          close();
          showToast(`Enrolled in ${cls.name}! Generated ${res.invoices.length} challan(s).`);
          rerender();
        } catch (err) {
          showToast(err.message);
        }
      });
      return;
    }

    const btn = e.target.closest('.edit-stu');
    if (!btn) return;
    state.editingStudentId = btn.dataset.id;
    rerender();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  el.querySelector('#dl-stu-tpl')?.addEventListener('click', () => {
    downloadStudentExcelTemplate();
    showToast('Sample Excel downloaded!');
  });

  el.querySelector('#stu-excel-btn')?.addEventListener('click', async () => {
    const fileInput = el.querySelector('#stu-excel-file');
    const file = fileInput?.files?.[0];
    if (!file) return showToast('Select an Excel (.xlsx) or CSV file first.');
    try {
      showToast('Importing students…');
      const res = await importStudentsFromExcel(ws.workspace_id, file);
      showToast(`Imported ${res.imported} student(s) offline! / ${res.imported} طلبہ شامل ہو گئے`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  el.querySelector('#cancel-edit')?.addEventListener('click', () => {
    state.editingStudentId = null;
    rerender();
  });

  el.querySelector('#stu-search').addEventListener('input', (e) => {
    state.stuSearch = e.target.value;
    updateStudentTable();
  });

  el.querySelector('#stu-filter-cls').addEventListener('change', (e) => {
    state.stuClass = e.target.value;
    updateStudentTable();
  });

  el.querySelector('#stu-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      name: el.querySelector('#stu-name').value,
      class_id: el.querySelector('#stu-class').value || null,
      roll_no: el.querySelector('#stu-roll').value,
      guardian_name: el.querySelector('#stu-guardian').value,
      phone: el.querySelector('#stu-phone').value,
      monthly_fee: el.querySelector('#stu-fee').value,
      address: el.querySelector('#stu-address').value,
    };
    try {
      if (editing) {
        payload.status = el.querySelector('#stu-status').value;
        await SchoolStore.updateStudent(ws.workspace_id, editing, payload);
        state.editingStudentId = null;
        showToast('Student updated locally! / ریکارڈ اپ ڈیٹ ہو گیا');
      } else {
        await SchoolStore.admitStudent(ws.workspace_id, payload);
        showToast('Student admitted locally! / داخلہ محفوظ ہو گیا');
      }
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });
}

export async function renderAttendance(el, ws, rerender, state) {
  const date = state.attDate || todayStr();
  const classId = state.attClass || '';
  const [classes, students, attendance] = await Promise.all([
    LocalDB.getAll('classes', ws.workspace_id),
    LocalDB.getAll('students', ws.workspace_id),
    LocalDB.getAll('attendance', ws.workspace_id),
  ]);

  const attMap = new Map(
    attendance.filter((a) => a.date === date).map((a) => [String(a.student_id), a.status])
  );
  const classMap = new Map(classes.map((c) => [String(c.id), c.name]));

  const list = students
    .filter((s) => s.status !== 'left' && (!classId || String(s.class_id || '') === classId))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));

  el.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">Daily Attendance / روزانہ حاضری</h3>
        <button type="button" id="mark-all-btn" class="btn btn-ok btn-sm">Mark All Present / سب کو حاضر لگائیں</button>
      </div>
      <div class="toolbar">
        <input type="date" id="att-date" value="${esc(date)}" />
        <select id="att-class">
          <option value="">All Classes</option>
          ${classes.map((c) => `<option value="${c.id}" ${classId === String(c.id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
        </select>
      </div>
      ${
        list.length === 0
          ? `<div class="empty-state">No active students in this class.</div>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Student</th><th>Class</th><th>Status (${esc(date)})</th></tr></thead>
              <tbody>
                ${list
                  .map((s) => {
                    const st = attMap.get(String(s.id)) || '';
                    return `<tr>
                      <td><strong>${esc(s.name)}</strong>${s.roll_no ? ` <small style="color:var(--muted);">#${esc(s.roll_no)}</small>` : ''}</td>
                      <td>${esc(classMap.get(String(s.class_id)) || '—')}</td>
                      <td>
                        <div class="att-group" data-stu="${s.id}">
                          <button type="button" class="att-btn present ${st === 'present' ? 'active' : ''}" data-st="present">P</button>
                          <button type="button" class="att-btn absent ${st === 'absent' ? 'active' : ''}" data-st="absent">A</button>
                          <button type="button" class="att-btn leave ${st === 'leave' ? 'active' : ''}" data-st="leave">L</button>
                        </div>
                      </td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table></div>`
      }
    </div>
  `;

  el.querySelector('#att-date').addEventListener('change', (e) => {
    state.attDate = e.target.value;
    rerender();
  });
  el.querySelector('#att-class').addEventListener('change', (e) => {
    state.attClass = e.target.value;
    rerender();
  });

  el.querySelector('#mark-all-btn').addEventListener('click', async () => {
    const count = await SchoolStore.markAllPresent(ws.workspace_id, date, classId || null);
    showToast(`${count} students marked Present! / حاضری لگ گئی`);
    rerender();
  });

  el.querySelectorAll('.att-group button').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const stuId = btn.closest('.att-group').dataset.stu;
      const stu = students.find((s) => String(s.id) === stuId);
      if (!stu) return;
      await SchoolStore.markAttendance(ws.workspace_id, stu, date, btn.dataset.st);
      rerender();
    });
  });
}

export async function renderFees(el, ws, rerender, state) {
  const month = state.feeMonth || currentMonthStr();
  const statusFilter = state.feeStatus || 'all';
  const typeFilter = state.feeType || 'all';
  const [students, invoices, accounts, payments] = await Promise.all([
    LocalDB.getAll('students', ws.workspace_id),
    LocalDB.getAll('fee_invoices', ws.workspace_id),
    LocalDB.getAll('accounts', ws.workspace_id),
    LocalDB.getAll('fee_payments', ws.workspace_id),
  ]);

  const stuMap = new Map(students.map((s) => [String(s.id), s]));
  const defaultAcc = accounts.find((a) => a.is_default) || accounts[0] || null;
  const paymentsByInv = new Map();
  for (const p of payments) {
    const k = String(p.invoice_id);
    if (!paymentsByInv.has(k)) paymentsByInv.set(k, []);
    paymentsByInv.get(k).push(p);
  }

  const list = invoices
    .filter((i) => {
      const iType = i.invoice_type || 'monthly';
      if (typeFilter !== 'all' && iType !== typeFilter) return false;
      if (statusFilter !== 'all' && i.status !== statusFilter) return false;
      if (month && iType === 'monthly' && i.billing_month !== month) return false;
      if (month && iType !== 'monthly' && typeFilter !== 'course' && typeFilter !== 'installment' && i.billing_month !== month && Number(i.due || 0) <= 0) return false;
      return true;
    })
    .sort((a, b) => Number(b.due || 0) - Number(a.due || 0));

  el.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">Fee Challans — Monthly &amp; Course Fees</h3>
        <button type="button" id="gen-fees-btn" class="btn btn-primary btn-sm">Generate ${esc(month)} Monthly Challans</button>
      </div>
      <div class="toolbar">
        <input type="month" id="fee-month" value="${esc(month)}" />
        <select id="fee-type">
          <option value="all" ${typeFilter === 'all' ? 'selected' : ''}>All Types</option>
          <option value="monthly" ${typeFilter === 'monthly' ? 'selected' : ''}>Monthly (School)</option>
          <option value="course" ${typeFilter === 'course' ? 'selected' : ''}>Full Course (Academy)</option>
          <option value="installment" ${typeFilter === 'installment' ? 'selected' : ''}>Installments (اقساط)</option>
        </select>
        <select id="fee-status">
          <option value="all" ${statusFilter === 'all' ? 'selected' : ''}>All Status</option>
          <option value="unpaid" ${statusFilter === 'unpaid' ? 'selected' : ''}>Unpaid</option>
          <option value="partial" ${statusFilter === 'partial' ? 'selected' : ''}>Partial</option>
          <option value="paid" ${statusFilter === 'paid' ? 'selected' : ''}>Paid</option>
        </select>
        ${
          accounts.length
            ? `<select id="fee-account">
                ${accounts.map((a) => `<option value="${a.id}" ${defaultAcc && a.id === defaultAcc.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
              </select>`
            : ''
        }
      </div>

      ${
        list.length === 0
          ? `<div class="empty-state">No challans found. Use "Generate Monthly Challans" or enroll a student in a course from Students tab.</div>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Challan #</th><th>Student</th><th>Amount</th><th>Paid</th><th>Due</th><th>Status</th><th></th></tr></thead>
              <tbody>
                ${list
                  .map((inv) => {
                    const stu = stuMap.get(String(inv.student_id));
                    const iType = inv.invoice_type || 'monthly';
                    const pillCls = inv.status === 'paid' ? 'pill-ok' : inv.status === 'partial' ? 'pill-info' : 'pill-off';
                    const typeBadge = iType === 'course'
                      ? `<span class="pill pill-info" style="padding:1px 6px;font-size:10px;margin-left:4px;">Course</span>`
                      : iType === 'installment'
                        ? `<span class="pill pill-off" style="padding:1px 6px;font-size:10px;margin-left:4px;">Inst #${esc(inv.installment_no || '')}</span>`
                        : '';
                    return `<tr>
                      <td><strong>${esc(inv.number || '—')}</strong>${typeBadge}<br/><small style="color:var(--muted);">${esc(inv.period_label || inv.billing_month)}</small></td>
                      <td>${esc(stu?.name || `#${inv.student_id}`)}</td>
                      <td>${esc(money(inv.amount))}</td>
                      <td>${esc(money(inv.paid))}</td>
                      <td><strong>${esc(money(inv.due))}</strong></td>
                      <td><span class="pill ${pillCls}">${esc(inv.status)}</span></td>
                      <td>
                        ${
                          Number(inv.due) > 0 && inv.status !== 'void'
                            ? `<button type="button" class="btn btn-ok btn-sm collect-btn" data-id="${inv.id}">Collect</button>`
                            : ''
                        }
                        <button type="button" class="btn btn-outline btn-sm print-fee-btn" data-id="${inv.id}">Print</button>
                        <button type="button" class="btn btn-wa btn-sm wa-fee-btn" data-id="${inv.id}" title="Send Challan / Reminder on WhatsApp">💬 WhatsApp</button>
                      </td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table></div>`
      }
    </div>
  `;

  el.querySelector('#fee-month').addEventListener('change', (e) => {
    state.feeMonth = e.target.value;
    rerender();
  });
  el.querySelector('#fee-type').addEventListener('change', (e) => {
    state.feeType = e.target.value;
    rerender();
  });
  el.querySelector('#fee-status').addEventListener('change', (e) => {
    state.feeStatus = e.target.value;
    rerender();
  });

  el.querySelector('#gen-fees-btn').addEventListener('click', async () => {
    const count = await SchoolStore.generateMonthlyInvoices(ws.workspace_id, month);
    showToast(`Generated ${count} challan(s) locally! / ${count} چالان بن گئے`);
    rerender();
  });

  el.querySelectorAll('.collect-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const inv = invoices.find((i) => String(i.id) === btn.dataset.id);
      if (!inv) return;
      const entered = window.prompt(`Collect fee for ${inv.number} (Due: Rs. ${inv.due}):`, String(inv.due));
      if (entered === null) return;
      const accEl = el.querySelector('#fee-account');
      try {
        await SchoolStore.collectFee(ws.workspace_id, inv, Number(entered), accEl ? accEl.value : null, todayStr());
        showToast('Fee collected locally! / فیس وصول ہو گئی');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  el.querySelectorAll('.wa-fee-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inv = invoices.find((i) => String(i.id) === btn.dataset.id);
      if (!inv) return;
      const stu = stuMap.get(String(inv.student_id));
      const phone = stu?.guardian_phone || stu?.phone || '';
      const due = Number(inv.due || 0);
      const msg = [
        `*${ws.name}*`,
        `📄 Fee Challan / فیس چالان: ${inv.number || ''}`,
        `🎓 Student / طالب علم: ${stu?.name || '#' + inv.student_id}`,
        `📅 Period / کورس: ${inv.period_label || inv.billing_month || ''}`,
        `💰 Total Fee: ${money(inv.amount)} | Paid: ${money(inv.paid)}`,
        due > 0
          ? `⚠️ *Balance Due / بقایا فیس: ${money(due)}*\nبراہِ کرم مقررہ تاریخ تک فیس جمع کروا دیں۔ شکریہ!`
          : `✅ *Status: PAID / فیس وصول ہو گئی ہے۔ شکریہ!*`,
      ].join('\n');
      shareOnWhatsApp(phone, msg);
    });
  });

  el.querySelectorAll('.print-fee-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const inv = invoices.find((i) => String(i.id) === btn.dataset.id);
      if (!inv) return;
      const stu = stuMap.get(String(inv.student_id));
      const wsMeta = await LocalDB.getMeta(`workspace_${ws.workspace_id}`, {});
      const branding = await Branding.get(ws);
      const isProBranded = Boolean(branding.can_custom_brand);
      const challanName = (isProBranded && branding.brand_name) ? branding.brand_name : (wsMeta?.name || ws.name);
      const challanLogo = isProBranded ? branding.brand_logo_url : null;
      const challanColor = (isProBranded && branding.brand_color) ? branding.brand_color : '#111827';
      const showPoweredBy = !isProBranded || !branding.is_whitelabel_enabled;
      const win = window.open('', '_blank', 'width=420,height=600');
      if (!win) return showToast('Allow pop-ups to print challan.');
      const invPays = paymentsByInv.get(String(inv.id)) || [];
      const payRowsHtml = invPays.length
        ? `<h4 style="margin:14px 0 6px;font-size:13px;">Payment Receipts / ادائیگیوں کی تفصیل</h4>
           <table><thead><tr><th>Receipt #</th><th>Date</th><th>Amount</th></tr></thead><tbody>
             ${invPays.map((p) => `<tr><td>${esc(p.receipt_no || '—')}</td><td>${esc(p.date || '')}</td><td><strong>${esc(money(p.amount))}</strong></td></tr>`).join('')}
           </tbody></table>`
        : '';
      const headingLabel = (inv.invoice_type || 'monthly') === 'course' ? 'COURSE FEE INVOICE' : (inv.invoice_type || 'monthly') === 'installment' ? 'INSTALLMENT CHALLAN' : 'FEE CHALLAN';
      win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${esc(inv.number)}</title>
        <style>body{font-family:Segoe UI,sans-serif;padding:20px;color:#111}h2{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:12px 0}td,th{border:1px solid #cbd5e1;padding:7px;font-size:13px;text-align:left}.muted{color:#64748b;font-size:12px}@media print{button{display:none}}</style>
        </head><body>
        <div style="display:flex;align-items:center;gap:12px;border-bottom:3px solid ${esc(challanColor)};padding-bottom:10px;margin-bottom:10px;">
          ${challanLogo ? `<img src="${esc(challanLogo)}" alt="" style="width:52px;height:52px;object-fit:contain;border-radius:8px;flex-shrink:0;" />` : ''}
          <div>
            <h2 style="margin:0 0 2px;color:${esc(challanColor)};">${esc(challanName)}</h2>
            <div class="muted">${esc(wsMeta?.invoice?.address || '')} ${esc(wsMeta?.invoice?.phone || '')}</div>
          </div>
        </div>
        <h3>${headingLabel}: ${esc(inv.number)}</h3>
        <table>
          <tr><th>Student</th><td>${esc(stu?.name || `#${inv.student_id}`)}</td></tr>
          <tr><th>Roll / Family</th><td>${esc(stu?.roll_no || '—')} ${stu?.family_code ? `/ ${esc(stu.family_code)}` : ''}</td></tr>
          <tr><th>${(inv.invoice_type || 'monthly') === 'monthly' ? 'Billing Month' : 'Course / Plan'}</th><td>${esc(inv.period_label || inv.billing_month)}</td></tr>
          <tr><th>Total Fee</th><td><strong>${esc(money(inv.amount))}</strong></td></tr>
          <tr><th>Total Paid</th><td>${esc(money(inv.paid))}</td></tr>
          <tr><th>Remaining Due</th><td><strong>${esc(money(inv.due))}</strong></td></tr>
          <tr><th>Status</th><td>${esc(inv.status).toUpperCase()}</td></tr>
        </table>
        ${payRowsHtml}
        <p class="muted">${esc(wsMeta?.invoice?.footer || 'Thank you! — شکریہ')}</p>
        ${showPoweredBy ? '<p class="muted" style="font-size:10px;margin-top:4px;">Powered by Apna Business Manager</p>' : ''}
        <button onclick="window.print()" style="padding:8px 16px;font-weight:700;">Print Challan</button>
        </body></html>`);
      win.document.close();
    });
  });
}

export async function renderSync(el, ws, rerender, onLogout) {
  const [queue, hasPin, serverUrl, lastBackup, conflicts] = await Promise.all([
    LocalDB.getAll('sync_queue', ws.workspace_id),
    Auth.hasOfflinePin(),
    getServerUrl(),
    LocalDB.getMeta(`last_backup_${ws.workspace_id}`, null),
    SyncEngine.getConflicts(ws.workspace_id),
  ]);

  queue.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const rejectedCount = queue.filter((q) => q.status === 'rejected').length;
  const isPaidCloud = !!ws.cloud_backup_enabled;

  el.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">Cloud Sync &amp; Backups / سنک اور بیک اپ</h3>
        <span class="pill ${SyncState.serverOnline ? 'pill-ok' : 'pill-off'}">
          <span class="dot"></span> ${SyncState.serverOnline ? 'Server Online' : 'Offline Mode'}
        </span>
      </div>
      <p style="font-size:13px;color:var(--muted);margin-top:0;">
        Storage: <strong>${esc(LocalDB.driver().toUpperCase())}</strong> &bull;
        Plan: <strong>${esc(ws.plan_label || (ws.is_demo ? 'DEMO' : 'FREE'))}</strong> &bull;
        Last Sync: <strong>${esc(shortTime(SyncState.lastSyncedAt))}</strong> &bull;
        Last Cloud Backup: <strong>${esc(shortTime(lastBackup))}</strong>
      </p>
      <div style="padding:10px 12px;border-radius:10px;margin-bottom:12px;font-size:12px;background:${isPaidCloud ? 'var(--ok-soft)' : 'var(--warn-soft)'};color:var(--text);">
        ${
          isPaidCloud
            ? `☁️ <strong>Automatic Daily Cloud Backup is ACTIVE</strong> — آپ کا ڈیٹا روزانہ خودکار کلاؤڈ پر محفوظ ہوتا ہے۔`
            : `💾 <strong>Local Disk Backup: Unlimited</strong> &nbsp;|&nbsp; ☁️ <strong>Cloud Backup:</strong> 1 Free Snapshot (Upgrade to Pro for Auto Daily Cloud Backups)`
        }
      </div>
      ${SyncState.lastError ? `<div class="alert alert-err">${esc(SyncState.lastError)}</div>` : ''}
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button type="button" id="sync-now-btn" class="btn btn-primary" ${ws.is_demo ? 'disabled' : ''}>Sync Now / ابھی سنک کریں</button>
        <button type="button" id="dl-backup-btn" class="btn btn-outline">Save Backup to Disk / ہارڈ ڈسک بیک اپ</button>
        <button type="button" id="up-backup-btn" class="btn btn-outline" ${ws.is_demo ? 'disabled' : ''}>☁️ Upload Cloud Backup</button>
        <button type="button" id="restore-cloud-btn" class="btn btn-outline" ${ws.is_demo ? 'disabled' : ''}>🔄 Restore from Cloud</button>
      </div>
    </div>

    ${
      conflicts.length > 0
        ? `<div class="card" style="border-left:4px solid var(--warn);">
            <div class="card-head">
              <h3 class="card-title">⚠️ Multi-Device Sync Conflicts Resolved (${conflicts.length})</h3>
              <button type="button" id="clear-conflicts-btn" class="btn btn-outline btn-sm">Clear Log</button>
            </div>
            <div class="table-wrap"><table>
              <thead><tr><th>Table</th><th>Record</th><th>Resolution</th><th>Time</th></tr></thead>
              <tbody>
                ${conflicts
                  .map(
                    (c) => `<tr>
                      <td><strong>${esc(c.table)}</strong></td>
                      <td>${esc(c.label || c.record_id)}</td>
                      <td><small>${esc(c.resolution)}</small></td>
                      <td><small>${esc(shortTime(c.detected_at))}</small></td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table></div>
          </div>`
        : ''
    }

    <div class="card">
      <div class="card-head"><h3 class="card-title">Offline PIN &amp; Server Settings</h3></div>
      <div class="form-grid">
        <div class="field">
          <label>Offline App Lock PIN (${hasPin ? 'Active' : 'Not Set'})</label>
          <div style="display:flex;gap:8px;">
            <input type="password" inputmode="numeric" id="new-pin" placeholder="4-6 digits" style="flex:1;" />
            <button type="button" id="save-pin-btn" class="btn btn-outline btn-sm">Set PIN</button>
            ${hasPin ? `<button type="button" id="clear-pin-btn" class="btn btn-danger btn-sm">Remove</button>` : ''}
          </div>
        </div>
        <div class="field">
          <label>Server URL</label>
          <div style="display:flex;gap:8px;">
            <input type="url" id="srv-url" value="${esc(serverUrl)}" style="flex:1;" />
            <button type="button" id="save-srv-btn" class="btn btn-outline btn-sm">Save</button>
          </div>
        </div>
      </div>
      <div style="margin-top:12px;">
        <button type="button" id="logout-btn" class="btn btn-danger btn-sm">Sign Out / لاگ آؤٹ</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">Offline Sync Queue (${queue.length})</h3>
        ${rejectedCount > 0 ? `<button type="button" id="retry-rejected-btn" class="btn btn-primary btn-sm">🔄 Retry Failed (${rejectedCount})</button>` : ''}
      </div>
      ${
        queue.length === 0
          ? `<div class="empty-state">Queue is empty. All local changes are synced.</div>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Action</th><th>Status</th><th>Created</th><th>Details</th><th></th></tr></thead>
              <tbody>
                ${queue
                  .slice(0, 60)
                  .map((q) => {
                    const cls = q.status === 'synced' ? 'pill-ok' : q.status === 'rejected' ? 'pill-err' : 'pill-off';
                    return `<tr>
                      <td><strong>${esc(q.type)}</strong><br/><small style="color:var(--muted);">${esc(q.client_tx_id)}</small></td>
                      <td><span class="pill ${cls}">${esc(q.status)}</span></td>
                      <td>${esc(shortTime(q.created_at))}</td>
                      <td><small>${esc(q.message || (q.entity_id ? `Server #${q.entity_id}` : 'Waiting for server…'))}</small></td>
                      <td>${q.status === 'rejected' ? `<button type="button" class="btn btn-danger btn-sm discard-q-btn" data-tx="${esc(q.client_tx_id)}">✕</button>` : ''}</td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table></div>`
      }
    </div>
  `;

  el.querySelector('#sync-now-btn')?.addEventListener('click', async () => {
    showToast('Syncing with server…');
    const res = await SyncEngine.syncNow();
    if (res.offline) showToast('Server is offline. Data stays safe locally.');
    else if (res.ok) showToast(`Synced! Pushed ${res.pushed || 0} item(s).`);
    else if (res.error) showToast(`Sync failed: ${res.error}`);
    rerender();
  });

  el.querySelector('#dl-backup-btn').addEventListener('click', async () => {
    const file = await SyncEngine.downloadLocalBackup();
    showToast(`Backup saved: ${file}`);
  });

  el.querySelector('#up-backup-btn')?.addEventListener('click', async () => {
    try {
      showToast('Uploading backup…');
      await SyncEngine.uploadOnlineBackup('Manual backup from Apna App');
      showToast('Backup uploaded to server! / آن لائن بیک اپ مکمل');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  el.querySelector('#restore-cloud-btn')?.addEventListener('click', async () => {
    if (!window.confirm('Restore latest data from Apna Sahiwal Cloud? Unsynced local edits will be replaced.')) return;
    try {
      showToast('Restoring latest cloud snapshot…');
      await SyncEngine.restoreFromCloud();
      showToast('Cloud data restored successfully! / کلاؤڈ ڈیٹا بحال ہو گیا');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  el.querySelector('#retry-rejected-btn')?.addEventListener('click', async () => {
    const n = await SyncEngine.retryRejected(ws.workspace_id);
    showToast(`Retried ${n} failed item(s).`);
    rerender();
  });

  el.querySelectorAll('.discard-q-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await SyncEngine.discardQueueItem(ws.workspace_id, btn.dataset.tx);
      showToast('Removed failed item from queue.');
      rerender();
    });
  });

  el.querySelector('#clear-conflicts-btn')?.addEventListener('click', async () => {
    await SyncEngine.clearConflicts(ws.workspace_id);
    rerender();
  });

  el.querySelector('#save-pin-btn').addEventListener('click', async () => {
    try {
      await Auth.setOfflinePin(el.querySelector('#new-pin').value);
      showToast('Offline PIN saved!');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  el.querySelector('#clear-pin-btn')?.addEventListener('click', async () => {
    await Auth.clearOfflinePin();
    showToast('Offline PIN removed.');
    rerender();
  });

  el.querySelector('#save-srv-btn').addEventListener('click', async () => {
    await setServerUrl(el.querySelector('#srv-url').value);
    await SyncEngine.checkHealth();
    showToast('Server URL updated.');
    rerender();
  });

  el.querySelector('#logout-btn').addEventListener('click', async () => {
    if (!window.confirm('Sign out of this workspace? Local data remains on this device.')) return;
    await Auth.logout();
    onLogout();
  });
}
