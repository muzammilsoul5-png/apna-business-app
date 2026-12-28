import * as XLSX from 'xlsx';
import { LocalDB } from '../db/storage.js';
import { todayStr } from './school.js';
import { SyncEngine, SyncState } from './sync.js';
import { BusinessStore } from './business.js';

function normHeader(val) {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function txId(prefix) {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

let tempSeq = 0;
function nextTempId() {
  tempSeq++;
  return -(Date.now() * 1000 + tempSeq);
}

const COL_MAP = {
  name: ['name', 'student name', 'student', 'full name', 'name of student', 'talib ilm'],
  roll_no: ['reg #', 'reg#', 'reg no', 'roll #', 'roll#', 'roll no', 'roll', 'reg', 'admission no', 'adm no'],
  family_code: ['f #', 'f#', 'f no', 'family #', 'family#', 'family no', 'family code', 'family id', 'family'],
  guardian_name: ['father name', 'father', 'guardian name', 'guardian', 'parent name', 'parent', 'f name'],
  phone: ['contact no', 'contact', 'phone', 'phone no', 'mobile', 'mobile no', 'cell', 'cell no', 'whatsapp'],
  address: ['address', 'home address', 'area', 'city'],
  class_name: ['class', 'class name', 'grade', 'batch'],
  monthly_fee: ['monthly fee', 'fee', 'tuition fee', 'fees'],
};

function mapHeaderColumns(headerRow) {
  const indices = {};
  headerRow.forEach((cell, idx) => {
    const h = normHeader(cell);
    if (!h) return;
    for (const [field, aliases] of Object.entries(COL_MAP)) {
      if (indices[field] !== undefined) continue;
      if (aliases.includes(h)) {
        indices[field] = idx;
      }
    }
  });
  return indices;
}

function findHeaderRow(matrix) {
  const maxScan = Math.min(matrix.length, 10);
  for (let r = 0; r < maxScan; r++) {
    const row = matrix[r] || [];
    const mapped = mapHeaderColumns(row);
    if (mapped.name !== undefined) {
      return { rowIndex: r, cols: mapped };
    }
  }
  return null;
}

export async function importStudentsFromExcel(workspaceId, file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  if (!wb.SheetNames || !wb.SheetNames.length) {
    throw new Error('Excel file has no sheets.');
  }

  const hiddenByIndex = new Map();
  if (wb.Workbook && Array.isArray(wb.Workbook.Sheets)) {
    wb.Workbook.Sheets.forEach((meta, idx) => {
      if (meta && meta.Hidden) hiddenByIndex.set(idx, true);
    });
  }

  const existingClasses = await LocalDB.getAll('classes', workspaceId);
  const classByName = new Map(existingClasses.map((c) => [String(c.name).trim().toLowerCase(), c]));
  const existingStudents = await LocalDB.getAll('students', workspaceId);
  const existingKeys = new Set(
    existingStudents
      .filter((s) => s.roll_no)
      .map((s) => `${s.class_id || 0}|${String(s.roll_no).trim().toLowerCase()}`)
  );

  const newClasses = [];
  const newStudents = [];
  const newQueue = [];
  let skipped = 0;
  let skippedSheets = 0;
  const nowIso = new Date().toISOString();
  const today = todayStr();
  const batchId = `imp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const fileName = String(file?.name || 'Excel Import').slice(0, 120);

  for (let sIdx = 0; sIdx < wb.SheetNames.length; sIdx++) {
    if (hiddenByIndex.get(sIdx)) {
      skippedSheets++;
      continue;
    }

    const sheetName = wb.SheetNames[sIdx];
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;

    const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    const header = findHeaderRow(matrix);
    if (!header) {
      skippedSheets++;
      continue;
    }

    const { rowIndex, cols } = header;
    const isSingleGenericSheet = wb.SheetNames.length === 1 && /^sheet\s*\d*$/i.test(sheetName);

    for (let r = rowIndex + 1; r < matrix.length; r++) {
      const row = matrix[r] || [];
      const name = String(row[cols.name] ?? '').trim();
      if (!name || name.toLowerCase() === 'name' || name.toLowerCase() === 'total') {
        skipped++;
        continue;
      }

      const rawClass = cols.class_name !== undefined ? String(row[cols.class_name] ?? '').trim() : '';
      const className = rawClass || (isSingleGenericSheet ? '' : sheetName.trim());
      let cls = null;

      if (className) {
        const key = className.toLowerCase();
        cls = classByName.get(key);
        if (!cls) {
          const feeVal = cols.monthly_fee !== undefined ? Math.max(0, Number(row[cols.monthly_fee]) || 0) : 0;
          const clsTx = txId('cls');
          cls = {
            id: nextTempId(),
            workspace_id: workspaceId,
            client_tx_id: clsTx,
            name: className,
            section: null,
            monthly_fee: feeVal,
            teacher_name: null,
            is_active: true,
            updated_at: nowIso,
          };
          classByName.set(key, cls);
          newClasses.push(cls);
          newQueue.push({
            client_tx_id: clsTx,
            workspace_id: workspaceId,
            type: 'class.create',
            data: { name: cls.name, section: null, monthly_fee: cls.monthly_fee, teacher_name: null },
            status: 'pending',
            entity_type: null,
            entity_id: null,
            message: null,
            created_at: nowIso,
            synced_at: null,
          });
        }
      }

      const rollNo = cols.roll_no !== undefined ? String(row[cols.roll_no] ?? '').trim() : '';
      if (rollNo) {
        const dupKey = `${cls ? cls.id : 0}|${rollNo.toLowerCase()}`;
        if (existingKeys.has(dupKey)) {
          skipped++;
          continue;
        }
        existingKeys.add(dupKey);
      }

      const familyCode = cols.family_code !== undefined ? String(row[cols.family_code] ?? '').trim() : '';
      const guardianName = cols.guardian_name !== undefined ? String(row[cols.guardian_name] ?? '').trim() : '';
      const phone = cols.phone !== undefined ? String(row[cols.phone] ?? '').trim() : '';
      const address = cols.address !== undefined ? String(row[cols.address] ?? '').trim() : '';
      const rawFee = cols.monthly_fee !== undefined ? Number(row[cols.monthly_fee]) : 0;
      const fee = rawFee > 0 ? rawFee : Number(cls?.monthly_fee || 0);

      const stuTx = txId('stu');
      const pin = String(Math.floor(1000 + Math.random() * 9000));
      const stuRow = {
        id: nextTempId(),
        workspace_id: workspaceId,
        import_batch_id: batchId,
        client_tx_id: stuTx,
        class_id: cls ? cls.id : null,
        class_ref: cls && cls.id < 0 ? cls.client_tx_id : null,
        roll_no: rollNo || null,
        family_code: familyCode || null,
        name,
        guardian_name: guardianName || null,
        phone: phone || null,
        guardian_email: null,
        address: address || null,
        admission_date: today,
        monthly_fee: fee,
        balance: 0,
        status: 'active',
        portal_pin: pin,
        updated_at: nowIso,
      };
      newStudents.push(stuRow);

      const opData = {
        name: stuRow.name,
        roll_no: stuRow.roll_no,
        family_code: stuRow.family_code,
        guardian_name: stuRow.guardian_name,
        phone: stuRow.phone,
        address: stuRow.address,
        admission_date: stuRow.admission_date,
        monthly_fee: stuRow.monthly_fee,
      };
      if (cls) {
        if (cls.id > 0) opData.class_id = cls.id;
        else opData.class_ref = cls.client_tx_id;
      }
      newQueue.push({
        client_tx_id: stuTx,
        workspace_id: workspaceId,
        type: 'student.admit',
        data: opData,
        status: 'pending',
        entity_type: null,
        entity_id: null,
        message: null,
        created_at: nowIso,
        synced_at: null,
      });
    }
  }

  if (newClasses.length) await LocalDB.putMany('classes', newClasses);
  if (newStudents.length) await LocalDB.putMany('students', newStudents);
  if (newQueue.length) await LocalDB.putMany('sync_queue', newQueue);

  if (newStudents.length > 0) {
    const metaKey = `stu_import_batches_${workspaceId}`;
    const prev = (await LocalDB.getMeta(metaKey, [])) || [];
    const next = [
      {
        id: batchId,
        file_name: fileName,
        imported: newStudents.length,
        created_class_ids: newClasses.map((c) => c.id),
        created_at: nowIso,
      },
      ...prev,
    ].slice(0, 20);
    await LocalDB.setMeta(metaKey, next);
  }

  await SyncEngine.refreshCounts(workspaceId);
  if (SyncState.serverOnline) {
    SyncEngine.syncNow().catch(() => {});
  }

  return {
    batchId,
    imported: newStudents.length,
    classesCreated: newClasses.length,
    skipped,
    skippedSheets,
  };
}

export async function getStudentImportBatchesOffline(workspaceId) {
  return (await LocalDB.getMeta(`stu_import_batches_${workspaceId}`, [])) || [];
}

export async function bulkDeleteStudentsOffline(workspaceId, studentIds) {
  const idSet = new Set((studentIds || []).map((v) => String(v)));
  if (idSet.size === 0) return { deleted: 0, protected: 0 };

  const [students, invoices, attendance] = await Promise.all([
    LocalDB.getAll('students', workspaceId),
    LocalDB.getAll('fee_invoices', workspaceId),
    LocalDB.getAll('attendance', workspaceId),
  ]);

  const protectedIds = new Set(
    invoices
      .filter((inv) => inv.status !== 'void')
      .map((inv) => String(inv.student_id))
  );

  let deleted = 0;
  let protectedCount = 0;
  const deletedIdSet = new Set();

  for (const s of students) {
    const sid = String(s.id);
    if (!idSet.has(sid)) continue;
    if (protectedIds.has(sid)) {
      protectedCount++;
      continue;
    }
    await LocalDB.remove('students', s.id);
    deletedIdSet.add(sid);
    deleted++;
  }

  if (deletedIdSet.size > 0) {
    for (const a of attendance) {
      if (deletedIdSet.has(String(a.student_id))) {
        await LocalDB.remove('attendance', a.key);
      }
    }
  }

  return { deleted, protected: protectedCount };
}

export async function undoStudentImportBatchOffline(workspaceId, batchId) {
  const students = await LocalDB.getAll('students', workspaceId);
  const batchStuIds = students
    .filter((s) => s.import_batch_id === batchId)
    .map((s) => s.id);

  const res = await bulkDeleteStudentsOffline(workspaceId, batchStuIds);

  const metaKey = `stu_import_batches_${workspaceId}`;
  const batches = (await LocalDB.getMeta(metaKey, [])) || [];
  let classesRemoved = 0;
  const remainingStudents = await LocalDB.getAll('students', workspaceId);
  const usedClassIds = new Set(remainingStudents.map((s) => String(s.class_id || '')));

  const updatedBatches = [];
  for (const b of batches) {
    if (b.id === batchId) {
      for (const cid of b.created_class_ids || []) {
        if (!usedClassIds.has(String(cid))) {
          await LocalDB.remove('classes', cid);
          classesRemoved++;
        }
      }
      if (res.protected > 0) {
        updatedBatches.push({ ...b, imported: res.protected });
      }
    } else {
      updatedBatches.push(b);
    }
  }

  await LocalDB.setMeta(metaKey, updatedBatches);
  return { deleted: res.deleted, protected: res.protected, classesRemoved };
}

export async function findDuplicateStudentGroupsOffline(workspaceId) {
  const [students, classes, invoices] = await Promise.all([
    LocalDB.getAll('students', workspaceId),
    LocalDB.getAll('classes', workspaceId),
    LocalDB.getAll('fee_invoices', workspaceId),
  ]);
  const classMap = new Map(classes.map((c) => [String(c.id), c.name]));
  const invSet = new Set(
    invoices
      .filter((inv) => inv.status !== 'void')
      .map((inv) => String(inv.student_id))
  );

  const groups = new Map();
  for (const s of students) {
    const normName = String(s.name || '').trim().replace(/\s+/g, ' ').toLowerCase();
    if (!normName) continue;
    const digitsPhone = String(s.phone || '').replace(/\D+/g, '');
    const normGuardian = String(s.guardian_name || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const key = digitsPhone ? `${normName}|p:${digitsPhone}` : `${normName}|g:${normGuardian}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }

  const fmt = (s) => ({
    id: s.id,
    name: s.name || '',
    roll_no: s.roll_no || '',
    guardian_name: s.guardian_name || '',
    phone: s.phone || '',
    class_name: classMap.get(String(s.class_id)) || '—',
    has_invoices: invSet.has(String(s.id)),
  });

  const result = [];
  for (const [key, members] of groups.entries()) {
    if (members.length <= 1) continue;
    members.sort((a, b) => {
      const aInv = invSet.has(String(a.id)) ? 1 : 0;
      const bInv = invSet.has(String(b.id)) ? 1 : 0;
      if (aInv !== bInv) return bInv - aInv;
      const aCls = a.class_id ? 1 : 0;
      const bCls = b.class_id ? 1 : 0;
      if (aCls !== bCls) return bCls - aCls;
      return Number(a.id) - Number(b.id);
    });
    result.push({
      key,
      keep: fmt(members[0]),
      duplicates: members.slice(1).map(fmt),
    });
  }

  return result;
}

export async function removeDuplicateStudentsOffline(workspaceId) {
  const groups = await findDuplicateStudentGroupsOffline(workspaceId);
  const dupIds = groups.flatMap((g) => g.duplicates.map((d) => d.id));
  if (dupIds.length === 0) return { deleted: 0, protected: 0, groups: 0 };
  const res = await bulkDeleteStudentsOffline(workspaceId, dupIds);
  return { ...res, groups: groups.length };
}

export async function importProductsFromExcel(workspaceId, file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error('Excel file has no sheets.');
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
  if (!rows.length) throw new Error('No rows found in Excel/CSV file.');

  let imported = 0;
  let skipped = 0;

  for (const row of rows) {
    const lowerMap = {};
    for (const [k, v] of Object.entries(row || {})) {
      lowerMap[String(k).trim().toLowerCase().replace(/[^a-z0-9]+/g, '')] = v;
    }
    const pick = (keys) => {
      for (const k of keys) {
        if (lowerMap[k] !== undefined && String(lowerMap[k]).trim() !== '') return String(lowerMap[k]).trim();
      }
      return '';
    };
    const name = pick(['name', 'productname', 'product', 'item', 'itemname', 'title']);
    if (!name) {
      skipped++;
      continue;
    }

    await BusinessStore.createProduct(workspaceId, {
      name,
      sku: pick(['sku', 'code', 'itemcode']),
      barcode: pick(['barcode', 'ean', 'upc']),
      category: pick(['category', 'group']),
      cost_price: Number(pick(['costprice', 'cost', 'purchaseprice']) || 0),
      sale_price: Number(pick(['saleprice', 'price', 'retailprice', 'rate']) || 0),
      wholesale_price: Number(pick(['wholesaleprice', 'wholesale']) || 0),
      opening_stock: Number(pick(['stock', 'qty', 'quantity', 'openingstock']) || 0),
    });
    imported++;
  }

  return { imported, skipped, total: rows.length };
}

export function downloadStudentExcelTemplate() {
  const ws = XLSX.utils.json_to_sheet([
    {
      'Reg #': '901',
      Name: 'Hamza Ali',
      'Father Name': 'Muhammad Ali',
      'F #': '101',
      Class: 'Class 9',
      'Contact No': '03001234567',
      'Monthly Fee': 3500,
      Address: 'Farid Town, Sahiwal',
    },
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Students');
  XLSX.writeFile(wb, 'ApnaSahiwal_Students_Template.xlsx');
}
