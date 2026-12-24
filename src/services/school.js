import { LocalDB } from '../db/storage.js';
import { SyncEngine, SyncState } from './sync.js';

function txId(prefix) {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

function tempId() {
  // Unique negative integer ID for records created offline
  return -Math.floor(Date.now() * 100 + Math.random() * 99);
}

export function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function currentMonthStr() {
  return todayStr().slice(0, 7);
}

async function enqueue(workspaceId, clientTxId, type, data) {
  await LocalDB.put('sync_queue', {
    client_tx_id: clientTxId,
    workspace_id: workspaceId,
    type,
    data,
    status: 'pending',
    entity_type: null,
    entity_id: null,
    message: null,
    created_at: new Date().toISOString(),
    synced_at: null,
  });
  await SyncEngine.refreshCounts(workspaceId);
  if (SyncState.serverOnline) {
    SyncEngine.syncNow().catch(() => {});
  }
}

export const SchoolStore = {
  async getDashboardStats(workspaceId) {
    const [classes, students, invoices, attendance, queue] = await Promise.all([
      LocalDB.getAll('classes', workspaceId),
      LocalDB.getAll('students', workspaceId),
      LocalDB.getAll('fee_invoices', workspaceId),
      LocalDB.getAll('attendance', workspaceId),
      LocalDB.getAll('sync_queue', workspaceId),
    ]);

    const today = todayStr();
    const activeStudents = students.filter((s) => s.status !== 'left');
    const todayAtt = attendance.filter((a) => a.date === today);
    const presentToday = todayAtt.filter((a) => a.status === 'present').length;
    const absentToday = todayAtt.filter((a) => a.status === 'absent').length;
    const totalDue = invoices
      .filter((i) => i.status !== 'void')
      .reduce((sum, i) => sum + Number(i.due || 0), 0);
    const pendingSync = queue.filter((q) => q.status === 'pending').length;

    return {
      totalClasses: classes.length,
      totalStudents: activeStudents.length,
      presentToday,
      absentToday,
      totalDue,
      pendingSync,
    };
  },

  async createClass(workspaceId, { name, section = '', monthly_fee = 0, teacher_name = '' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Class name is required. / کلاس کا نام لازمی ہے۔');

    const clientTxId = txId('cls');
    const fee = Math.max(0, Number(monthly_fee) || 0);
    const row = {
      id: tempId(),
      workspace_id: workspaceId,
      client_tx_id: clientTxId,
      name: cleanName,
      section: String(section || '').trim() || null,
      monthly_fee: fee,
      teacher_name: String(teacher_name || '').trim() || null,
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    await LocalDB.put('classes', row);
    await enqueue(workspaceId, clientTxId, 'class.create', {
      name: row.name,
      section: row.section,
      monthly_fee: row.monthly_fee,
      teacher_name: row.teacher_name,
    });
    return row;
  },

  async admitStudent(workspaceId, data) {
    const cleanName = String(data.name || '').trim();
    if (!cleanName) throw new Error('Student name is required. / طالب علم کا نام لازمی ہے۔');

    const classes = await LocalDB.getAll('classes', workspaceId);
    const cls = data.class_id ? classes.find((c) => String(c.id) === String(data.class_id)) : null;
    const fee =
      data.monthly_fee !== '' && data.monthly_fee !== undefined && Number(data.monthly_fee) > 0
        ? Number(data.monthly_fee)
        : Number(cls?.monthly_fee || 0);

    const clientTxId = txId('stu');
    const row = {
      id: tempId(),
      workspace_id: workspaceId,
      client_tx_id: clientTxId,
      class_id: cls ? cls.id : null,
      class_ref: cls && cls.id < 0 ? cls.client_tx_id : null,
      roll_no: String(data.roll_no || '').trim() || null,
      family_code: String(data.family_code || '').trim() || null,
      name: cleanName,
      guardian_name: String(data.guardian_name || '').trim() || null,
      phone: String(data.phone || '').trim() || null,
      guardian_email: String(data.guardian_email || '').trim() || null,
      address: String(data.address || '').trim() || null,
      admission_date: data.admission_date || todayStr(),
      monthly_fee: fee,
      balance: 0,
      status: 'active',
      portal_pin: null,
      updated_at: new Date().toISOString(),
    };

    await LocalDB.put('students', row);

    const opData = {
      name: row.name,
      roll_no: row.roll_no,
      family_code: row.family_code,
      guardian_name: row.guardian_name,
      phone: row.phone,
      guardian_email: row.guardian_email,
      address: row.address,
      admission_date: row.admission_date,
      monthly_fee: row.monthly_fee,
    };
    if (cls) {
      if (cls.id > 0) opData.class_id = cls.id;
      else opData.class_ref = cls.client_tx_id;
    }

    await enqueue(workspaceId, clientTxId, 'student.admit', opData);
    return row;
  },

  async updateStudent(workspaceId, student, patch) {
    const cleanName = String(patch.name ?? student.name).trim();
    if (!cleanName) throw new Error('Student name is required.');

    const classes = await LocalDB.getAll('classes', workspaceId);
    const cls = patch.class_id ? classes.find((c) => String(c.id) === String(patch.class_id)) : null;

    const updated = {
      ...student,
      name: cleanName,
      class_id: cls ? cls.id : null,
      class_ref: cls && cls.id < 0 ? cls.client_tx_id : null,
      roll_no: String(patch.roll_no ?? '').trim() || null,
      guardian_name: String(patch.guardian_name ?? '').trim() || null,
      phone: String(patch.phone ?? '').trim() || null,
      address: String(patch.address ?? '').trim() || null,
      monthly_fee: Math.max(0, Number(patch.monthly_fee ?? student.monthly_fee) || 0),
      status: patch.status === 'left' ? 'left' : 'active',
      updated_at: new Date().toISOString(),
    };

    await LocalDB.put('students', updated);

    const opData = {
      name: updated.name,
      roll_no: updated.roll_no,
      guardian_name: updated.guardian_name,
      phone: updated.phone,
      address: updated.address,
      monthly_fee: updated.monthly_fee,
      status: updated.status,
    };
    if (student.id > 0) opData.student_id = student.id;
    else opData.student_ref = student.client_tx_id;

    if (cls) {
      if (cls.id > 0) opData.class_id = cls.id;
      else opData.class_ref = cls.client_tx_id;
    } else {
      opData.class_id = null;
    }

    await enqueue(workspaceId, txId('upd'), 'student.update', opData);
    return updated;
  },

  async markAttendance(workspaceId, student, date, status) {
    if (!['present', 'absent', 'leave'].includes(status)) {
      throw new Error('Invalid attendance status.');
    }
    const key = `${student.id}::${date}`;
    const row = {
      key,
      id: null,
      workspace_id: workspaceId,
      student_id: student.id,
      student_ref: student.id < 0 ? student.client_tx_id : null,
      class_id: student.class_id,
      date,
      status,
      updated_at: new Date().toISOString(),
    };

    await LocalDB.put('attendance', row);

    const opData = { date, status };
    if (student.id > 0) opData.student_id = student.id;
    else opData.student_ref = student.client_tx_id;

    await enqueue(workspaceId, txId('att'), 'attendance.mark', opData);
    return row;
  },

  async markAllPresent(workspaceId, date, classId = null) {
    const students = (await LocalDB.getAll('students', workspaceId)).filter(
      (s) => s.status !== 'left' && (!classId || String(s.class_id) === String(classId))
    );
    for (const s of students) {
      await this.markAttendance(workspaceId, s, date, 'present');
    }
    return students.length;
  },

  async createFeeInvoice(workspaceId, student, billingMonth, amount = null, dueDate = null) {
    const fee = Math.round((Number(amount ?? student.monthly_fee) || 0) * 100) / 100;
    if (fee <= 0) throw new Error('Fee amount must be greater than zero.');

    const invoices = await LocalDB.getAll('fee_invoices', workspaceId);
    const existing = invoices.find(
      (i) => String(i.student_id) === String(student.id) && i.billing_month === billingMonth && i.status !== 'void'
    );
    if (existing) return existing;

    const clientTxId = txId('inv');
    const row = {
      id: tempId(),
      workspace_id: workspaceId,
      client_tx_id: clientTxId,
      student_id: student.id,
      student_ref: student.id < 0 ? student.client_tx_id : null,
      number: `OFF-${String(Date.now()).slice(-6)}`,
      billing_month: billingMonth,
      date: todayStr(),
      due_date: dueDate || null,
      amount: fee,
      paid: 0,
      due: fee,
      status: 'unpaid',
      account_id: null,
      updated_at: new Date().toISOString(),
    };

    await LocalDB.put('fee_invoices', row);
    await LocalDB.put('students', {
      ...student,
      balance: Math.round((Number(student.balance || 0) + fee) * 100) / 100,
    });

    const opData = { billing_month: billingMonth, amount: fee, due_date: dueDate || null };
    if (student.id > 0) opData.student_id = student.id;
    else opData.student_ref = student.client_tx_id;

    await enqueue(workspaceId, clientTxId, 'fee.invoice', opData);
    return row;
  },

  async generateMonthlyInvoices(workspaceId, billingMonth) {
    const students = (await LocalDB.getAll('students', workspaceId)).filter(
      (s) => s.status !== 'left' && Number(s.monthly_fee) > 0
    );
    const invoices = await LocalDB.getAll('fee_invoices', workspaceId);
    let created = 0;
    for (const s of students) {
      const exists = invoices.some(
        (i) => String(i.student_id) === String(s.id) && i.billing_month === billingMonth && i.status !== 'void'
      );
      if (!exists) {
        await this.createFeeInvoice(workspaceId, s, billingMonth);
        created++;
      }
    }
    return created;
  },

  async collectFee(workspaceId, invoice, amount, accountId = null, date = null) {
    const pay = Math.min(Math.round((Number(amount) || 0) * 100) / 100, Number(invoice.due || 0));
    if (pay <= 0) throw new Error('Enter a valid payment amount.');

    const newPaid = Math.round((Number(invoice.paid || 0) + pay) * 100) / 100;
    const newDue = Math.max(0, Math.round((Number(invoice.amount || 0) - newPaid) * 100) / 100);
    const payDate = date || todayStr();

    const updated = {
      ...invoice,
      paid: newPaid,
      due: newDue,
      status: newDue <= 0 ? 'paid' : 'partial',
      account_id: accountId ? Number(accountId) : invoice.account_id,
      updated_at: new Date().toISOString(),
    };

    await LocalDB.put('fee_invoices', updated);

    const student = await LocalDB.get('students', invoice.student_id);
    if (student) {
      await LocalDB.put('students', {
        ...student,
        balance: Math.max(0, Math.round((Number(student.balance || 0) - pay) * 100) / 100),
      });
    }

    const opData = {
      amount: pay,
      account_id: accountId ? Number(accountId) : null,
      date: payDate,
    };
    if (invoice.id > 0) opData.invoice_id = invoice.id;
    else opData.invoice_ref = invoice.client_tx_id;

    await enqueue(workspaceId, txId('pay'), 'fee.collect', opData);
    return updated;
  },
};
