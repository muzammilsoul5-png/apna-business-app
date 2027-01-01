/**
 * Unified schema definition shared between:
 *  - SQLite (Windows Electron app & Android Capacitor app — Phase 5)
 *  - IndexedDB (Browser / PWA mode — works immediately)
 *
 * Every table stores workspace_id so one installed app can safely hold
 * multiple schools/businesses without mixing records.
 */

export const DB_NAME = 'apna_sahiwal_local_v3';
export const DB_VERSION = 4;

export const STORES = {
  meta: { keyPath: 'key' },
  accounts: { keyPath: 'id', indexes: ['workspace_id'] },
  classes: { keyPath: 'id', indexes: ['workspace_id', 'client_tx_id'] },
  students: { keyPath: 'id', indexes: ['workspace_id', 'class_id', 'client_tx_id'] },
  enrollments: { keyPath: 'id', indexes: ['workspace_id', 'student_id', 'class_id', 'client_tx_id'] },
  fee_invoices: { keyPath: 'id', indexes: ['workspace_id', 'student_id', 'enrollment_id', 'billing_month', 'client_tx_id'] },
  fee_payments: { keyPath: 'id', indexes: ['workspace_id', 'invoice_id', 'student_id', 'date'] },
  attendance: { keyPath: 'key', indexes: ['workspace_id', 'date', 'student_id'] },
  products: { keyPath: 'id', indexes: ['workspace_id', 'client_tx_id'] },
  parties: { keyPath: 'id', indexes: ['workspace_id', 'type', 'client_tx_id'] },
  sales: { keyPath: 'id', indexes: ['workspace_id', 'party_id', 'client_tx_id'] },
  expenses: { keyPath: 'id', indexes: ['workspace_id', 'date'] },
  hc_patients: { keyPath: 'id', indexes: ['workspace_id'] },
  hc_appointments: { keyPath: 'id', indexes: ['workspace_id', 'date'] },
  svc_jobs: { keyPath: 'id', indexes: ['workspace_id', 'status'] },
  food_menu: { keyPath: 'id', indexes: ['workspace_id'] },
  food_orders: { keyPath: 'id', indexes: ['workspace_id', 'date'] },
  hosp_units: { keyPath: 'id', indexes: ['workspace_id'] },
  hosp_bookings: { keyPath: 'id', indexes: ['workspace_id', 'status'] },
  sync_queue: { keyPath: 'client_tx_id', indexes: ['workspace_id', 'status', 'created_at'] },
};

/**
 * SQLite DDL executed automatically by the Electron/Capacitor native bridge.
 */
export const SQLITE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  type TEXT,
  is_default INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_accounts_ws ON accounts(workspace_id);

CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  client_tx_id TEXT,
  name TEXT NOT NULL,
  section TEXT,
  billing_type TEXT DEFAULT 'monthly',
  duration_value INTEGER,
  duration_unit TEXT,
  monthly_fee REAL DEFAULT 0,
  teacher_name TEXT,
  is_active INTEGER DEFAULT 1,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_classes_ws ON classes(workspace_id);

CREATE TABLE IF NOT EXISTS enrollments (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  client_tx_id TEXT,
  student_id INTEGER NOT NULL,
  student_ref TEXT,
  class_id INTEGER NOT NULL,
  class_ref TEXT,
  billing_type TEXT DEFAULT 'monthly',
  duration_value INTEGER,
  duration_unit TEXT,
  start_date TEXT,
  end_date TEXT,
  total_fee REAL DEFAULT 0,
  discount REAL DEFAULT 0,
  final_fee REAL DEFAULT 0,
  payment_plan_type TEXT DEFAULT 'monthly',
  installment_count INTEGER,
  status TEXT DEFAULT 'active',
  note TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_enrollments_ws ON enrollments(workspace_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_stu ON enrollments(student_id);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  client_tx_id TEXT,
  class_id INTEGER,
  class_ref TEXT,
  roll_no TEXT,
  family_code TEXT,
  name TEXT NOT NULL,
  guardian_name TEXT,
  phone TEXT,
  guardian_email TEXT,
  address TEXT,
  admission_date TEXT,
  monthly_fee REAL DEFAULT 0,
  balance REAL DEFAULT 0,
  status TEXT DEFAULT 'active',
  portal_pin TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_students_ws ON students(workspace_id);
CREATE INDEX IF NOT EXISTS idx_students_cls ON students(class_id);

CREATE TABLE IF NOT EXISTS fee_invoices (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  client_tx_id TEXT,
  student_id INTEGER,
  student_ref TEXT,
  enrollment_id INTEGER,
  enrollment_ref TEXT,
  number TEXT,
  billing_month TEXT NOT NULL,
  invoice_type TEXT DEFAULT 'monthly',
  period_label TEXT,
  installment_no INTEGER,
  date TEXT,
  due_date TEXT,
  amount REAL DEFAULT 0,
  paid REAL DEFAULT 0,
  due REAL DEFAULT 0,
  status TEXT DEFAULT 'unpaid',
  account_id INTEGER,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_invoices_ws ON fee_invoices(workspace_id);
CREATE INDEX IF NOT EXISTS idx_invoices_stu ON fee_invoices(student_id);

CREATE TABLE IF NOT EXISTS fee_payments (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  invoice_id INTEGER NOT NULL,
  student_id INTEGER,
  amount REAL DEFAULT 0,
  account_id INTEGER,
  date TEXT,
  receipt_no TEXT,
  client_tx_id TEXT,
  created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_fee_pay_inv ON fee_payments(invoice_id);

CREATE TABLE IF NOT EXISTS attendance (
  key TEXT PRIMARY KEY,
  id INTEGER,
  workspace_id INTEGER NOT NULL,
  student_id INTEGER,
  student_ref TEXT,
  class_id INTEGER,
  date TEXT NOT NULL,
  status TEXT NOT NULL,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_att_ws_date ON attendance(workspace_id, date);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  client_tx_id TEXT,
  name TEXT NOT NULL,
  sku TEXT,
  barcode TEXT,
  category TEXT,
  unit TEXT DEFAULT 'pcs',
  cost_price REAL DEFAULT 0,
  sale_price REAL DEFAULT 0,
  wholesale_price REAL DEFAULT 0,
  stock_qty REAL DEFAULT 0,
  low_stock_alert REAL DEFAULT 0,
  track_stock INTEGER DEFAULT 1,
  is_active INTEGER DEFAULT 1,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_products_ws ON products(workspace_id);

CREATE TABLE IF NOT EXISTS parties (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  client_tx_id TEXT,
  type TEXT NOT NULL DEFAULT 'customer',
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  price_tier TEXT DEFAULT 'retail',
  credit_limit REAL,
  balance REAL DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_parties_ws ON parties(workspace_id);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  client_tx_id TEXT,
  number TEXT,
  offline_ref TEXT,
  date TEXT,
  party_id INTEGER,
  party_ref TEXT,
  customer_name TEXT,
  total REAL DEFAULT 0,
  paid REAL DEFAULT 0,
  due REAL DEFAULT 0,
  status TEXT DEFAULT 'paid',
  account_id INTEGER,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sales_ws ON sales(workspace_id);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  category TEXT NOT NULL,
  amount REAL DEFAULT 0,
  account_id INTEGER,
  note TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_expenses_ws ON expenses(workspace_id);

CREATE TABLE IF NOT EXISTS hc_patients (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  mr_no TEXT,
  name TEXT NOT NULL,
  phone TEXT,
  age TEXT,
  gender TEXT,
  notes TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_hc_patients_ws ON hc_patients(workspace_id);

CREATE TABLE IF NOT EXISTS hc_appointments (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  token_no INTEGER,
  patient_id INTEGER,
  patient_name TEXT,
  doctor_name TEXT,
  date TEXT,
  fee REAL DEFAULT 0,
  paid REAL DEFAULT 0,
  status TEXT DEFAULT 'waiting',
  notes TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_hc_appt_ws ON hc_appointments(workspace_id);

CREATE TABLE IF NOT EXISTS svc_jobs (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  job_no TEXT,
  customer_name TEXT NOT NULL,
  phone TEXT,
  item_name TEXT,
  issue TEXT,
  estimate REAL DEFAULT 0,
  paid REAL DEFAULT 0,
  status TEXT DEFAULT 'pending',
  date TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_svc_jobs_ws ON svc_jobs(workspace_id);

CREATE TABLE IF NOT EXISTS food_menu (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  category TEXT,
  price REAL DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_food_menu_ws ON food_menu(workspace_id);

CREATE TABLE IF NOT EXISTS food_orders (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  order_no TEXT,
  table_no TEXT,
  order_type TEXT DEFAULT 'dine_in',
  items TEXT,
  total REAL DEFAULT 0,
  paid REAL DEFAULT 0,
  status TEXT DEFAULT 'preparing',
  date TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_food_orders_ws ON food_orders(workspace_id);

CREATE TABLE IF NOT EXISTS hosp_units (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  type TEXT DEFAULT 'Room',
  rate REAL DEFAULT 0,
  status TEXT DEFAULT 'available',
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_hosp_units_ws ON hosp_units(workspace_id);

CREATE TABLE IF NOT EXISTS hosp_bookings (
  id INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  unit_id INTEGER,
  unit_name TEXT,
  guest_name TEXT NOT NULL,
  phone TEXT,
  cnic TEXT,
  check_in TEXT,
  check_out TEXT,
  total REAL DEFAULT 0,
  paid REAL DEFAULT 0,
  status TEXT DEFAULT 'checked_in',
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_hosp_bookings_ws ON hosp_bookings(workspace_id);

CREATE TABLE IF NOT EXISTS sync_queue (
  client_tx_id TEXT PRIMARY KEY,
  workspace_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  entity_type TEXT,
  entity_id INTEGER,
  message TEXT,
  created_at TEXT NOT NULL,
  synced_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_queue_ws_status ON sync_queue(workspace_id, status);
`;
