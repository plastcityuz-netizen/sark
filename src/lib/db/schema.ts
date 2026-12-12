/**
 * SQLite schema for BALANS AI.
 * One connected data model: every business transaction (invoice, payment,
 * stock move, payroll, production, depreciation…) is stored in its own
 * sub-ledger table *and* in the double-entry general ledger, in the same
 * database transaction. Reports are derived from these records only.
 */
export const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  legal_form TEXT NOT NULL DEFAULT 'MChJ',
  stir TEXT,
  okpo TEXT,
  address TEXT,
  phone TEXT,
  email TEXT,
  website TEXT,
  director TEXT,
  chief_accountant TEXT,
  currency TEXT NOT NULL DEFAULT 'UZS',
  business_type TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  vat_payer INTEGER NOT NULL DEFAULT 1,
  tax_regime TEXT NOT NULL DEFAULT 'general',
  fiscal_year_start TEXT NOT NULL DEFAULT '01-01',
  logo_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(company_id, code)
);

CREATE TABLE IF NOT EXISTS warehouses (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'main',
  address TEXT,
  manager_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(company_id, code)
);

-- ───────────── Storage locations (stellaj / joy) inside a warehouse ─────────────
CREATE TABLE IF NOT EXISTS warehouse_locations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(company_id, warehouse_id, code)
);
CREATE INDEX IF NOT EXISTS idx_warehouse_locations ON warehouse_locations(company_id, warehouse_id);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  avatar_url TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_demo INTEGER NOT NULL DEFAULT 0,
  last_login_at TEXT,
  email_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
  department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
  job_title TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, company_id)
);

CREATE TABLE IF NOT EXISTS role_permissions (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  permission TEXT NOT NULL,
  allowed INTEGER NOT NULL,
  PRIMARY KEY (company_id, role, permission)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  user_agent TEXT,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT,
  PRIMARY KEY (company_id, key)
);

CREATE TABLE IF NOT EXISTS numbering (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,
  prefix TEXT NOT NULL,
  next_number INTEGER NOT NULL DEFAULT 1,
  padding INTEGER NOT NULL DEFAULT 5,
  PRIMARY KEY (company_id, doc_type)
);

-- ───────────── Accounting ─────────────
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  subtype TEXT,
  cf_category TEXT,
  normal_side TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(company_id, code)
);

CREATE TABLE IF NOT EXISTS accounting_periods (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  closed_at TEXT,
  closed_by TEXT,
  closing_entry_id TEXT,
  UNIQUE(company_id, start_date)
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  date TEXT NOT NULL,
  description TEXT NOT NULL,
  source_type TEXT,
  source_id TEXT,
  status TEXT NOT NULL DEFAULT 'posted',
  is_opening INTEGER NOT NULL DEFAULT 0,
  is_closing INTEGER NOT NULL DEFAULT 0,
  is_adjusting INTEGER NOT NULL DEFAULT 0,
  total_debit REAL NOT NULL,
  total_credit REAL NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  voided_at TEXT,
  void_reason TEXT,
  idempotency_key TEXT,
  UNIQUE(company_id, number)
);
CREATE INDEX IF NOT EXISTS idx_je_company_date ON journal_entries(company_id, date);
CREATE INDEX IF NOT EXISTS idx_je_company_status_date ON journal_entries(company_id, status, date);
CREATE INDEX IF NOT EXISTS idx_je_source ON journal_entries(company_id, source_type, source_id);

CREATE TABLE IF NOT EXISTS journal_lines (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  debit REAL NOT NULL DEFAULT 0,
  credit REAL NOT NULL DEFAULT 0,
  memo TEXT,
  counterparty_type TEXT,
  counterparty_id TEXT,
  project_id TEXT,
  cost_center TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jl_entry ON journal_lines(entry_id);
CREATE INDEX IF NOT EXISTS idx_jl_account ON journal_lines(company_id, account_id);
CREATE INDEX IF NOT EXISTS idx_jl_project ON journal_lines(company_id, project_id);

-- ───────────── Master data ─────────────
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  stir TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  contact_person TEXT,
  category TEXT,
  region TEXT,
  credit_limit REAL NOT NULL DEFAULT 0,
  payment_terms_days INTEGER NOT NULL DEFAULT 15,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  UNIQUE(company_id, code)
);

CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  stir TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  contact_person TEXT,
  category TEXT,
  country TEXT,
  payment_terms_days INTEGER NOT NULL DEFAULT 15,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  UNIQUE(company_id, code)
);

CREATE TABLE IF NOT EXISTS product_categories (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  barcode TEXT,
  name TEXT NOT NULL,
  category_id TEXT REFERENCES product_categories(id) ON DELETE SET NULL,
  type TEXT NOT NULL DEFAULT 'finished',
  unit TEXT NOT NULL DEFAULT 'dona',
  cost_price REAL NOT NULL DEFAULT 0,
  sale_price REAL NOT NULL DEFAULT 0,
  min_stock REAL NOT NULL DEFAULT 0,
  vat_exempt INTEGER NOT NULL DEFAULT 0,
  shelf_life_days INTEGER,
  description TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  UNIQUE(company_id, sku)
);
CREATE INDEX IF NOT EXISTS idx_products_company ON products(company_id, type);

CREATE TABLE IF NOT EXISTS stock_balances (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty REAL NOT NULL DEFAULT 0,
  location_id TEXT REFERENCES warehouse_locations(id) ON DELETE SET NULL,
  PRIMARY KEY (company_id, warehouse_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_stock_balances_product ON stock_balances(company_id, product_id);

CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  to_warehouse_id TEXT,
  type TEXT NOT NULL,
  direction INTEGER NOT NULL,
  qty REAL NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  balance_after REAL,
  ref_type TEXT,
  ref_id TEXT,
  description TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  location_id TEXT REFERENCES warehouse_locations(id) ON DELETE SET NULL,
  operation_id TEXT REFERENCES stock_operations(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_sm_company_date ON stock_movements(company_id, date);
CREATE INDEX IF NOT EXISTS idx_sm_product ON stock_movements(company_id, product_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_sm_ref ON stock_movements(company_id, ref_type, ref_id);
CREATE INDEX IF NOT EXISTS idx_sm_operation ON stock_movements(company_id, operation_id);

-- ───────────── Numbered warehouse documents: receipt, dispatch, transfer ─────────────
CREATE TABLE IF NOT EXISTS stock_operations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  kind TEXT NOT NULL,
  date TEXT NOT NULL,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  to_warehouse_id TEXT REFERENCES warehouses(id),
  counterparty_type TEXT,
  counterparty_id TEXT,
  description TEXT,
  total_amount REAL NOT NULL DEFAULT 0,
  journal_entry_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(company_id, number)
);
CREATE INDEX IF NOT EXISTS idx_stock_operations ON stock_operations(company_id, kind, date);

-- ───────────── Files (documents, photos) attached to a warehouse document or a stock count ─────────────
CREATE TABLE IF NOT EXISTS stock_documents (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  operation_id TEXT REFERENCES stock_operations(id) ON DELETE CASCADE,
  count_id TEXT REFERENCES stock_counts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'document',
  title TEXT,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  uploaded_by TEXT,
  uploaded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stock_documents_op ON stock_documents(company_id, operation_id);
CREATE INDEX IF NOT EXISTS idx_stock_documents_count ON stock_documents(company_id, count_id);

CREATE TABLE IF NOT EXISTS stock_counts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'posted',
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(company_id, number)
);

CREATE TABLE IF NOT EXISTS stock_count_lines (
  id TEXT PRIMARY KEY,
  count_id TEXT NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  system_qty REAL NOT NULL,
  counted_qty REAL NOT NULL,
  difference REAL NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0
);

-- ───────────── Sales & purchases ─────────────
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  number TEXT NOT NULL,
  counterparty_id TEXT NOT NULL,
  date TEXT NOT NULL,
  delivery_date TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  subtotal REAL NOT NULL DEFAULT 0,
  discount_total REAL NOT NULL DEFAULT 0,
  tax_total REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  notes TEXT,
  project_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  customer_name TEXT,
  customer_phone TEXT,
  delivery_address TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'pending',
  driver_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  vehicle_plate TEXT,
  receiver_name TEXT,
  delivered_at TEXT,
  delivered_by TEXT,
  delivery_note TEXT,
  delivery_lat REAL,
  delivery_lng REAL,
  UNIQUE(company_id, number)
);

CREATE TABLE IF NOT EXISTS order_lines (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  description TEXT,
  qty REAL NOT NULL,
  price REAL NOT NULL,
  discount_pct REAL NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  qty_invoiced REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_order_lines_order ON order_lines(order_id);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  number TEXT NOT NULL,
  counterparty_id TEXT NOT NULL,
  order_id TEXT,
  date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  subtotal REAL NOT NULL DEFAULT 0,
  discount_total REAL NOT NULL DEFAULT 0,
  tax_total REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  paid_amount REAL NOT NULL DEFAULT 0,
  cogs_total REAL NOT NULL DEFAULT 0,
  is_return INTEGER NOT NULL DEFAULT 0,
  source_invoice_id TEXT,
  warehouse_id TEXT REFERENCES warehouses(id) ON DELETE SET NULL,
  notes TEXT,
  project_id TEXT,
  journal_entry_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  idempotency_key TEXT,
  UNIQUE(company_id, type, number)
);
CREATE INDEX IF NOT EXISTS idx_inv_company_date ON invoices(company_id, type, date);
CREATE INDEX IF NOT EXISTS idx_inv_status_due ON invoices(company_id, type, status, due_date);
CREATE INDEX IF NOT EXISTS idx_inv_counterparty ON invoices(company_id, type, counterparty_id);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  description TEXT,
  qty REAL NOT NULL,
  unit TEXT,
  price REAL NOT NULL,
  discount_pct REAL NOT NULL DEFAULT 0,
  line_total REAL NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  cost_amount REAL NOT NULL DEFAULT 0,
  qty_returned REAL NOT NULL DEFAULT 0,
  expense_account_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_invoice_lines_invoice ON invoice_lines(invoice_id);

-- ───────────── Finance ─────────────
CREATE TABLE IF NOT EXISTS cash_accounts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  bank_name TEXT,
  account_number TEXT,
  card_number TEXT,
  currency TEXT NOT NULL DEFAULT 'UZS',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  date TEXT NOT NULL,
  direction TEXT NOT NULL,
  kind TEXT NOT NULL,
  counterparty_type TEXT,
  counterparty_id TEXT,
  cash_account_id TEXT NOT NULL REFERENCES cash_accounts(id),
  to_cash_account_id TEXT,
  amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'UZS',
  exchange_rate REAL NOT NULL DEFAULT 1,
  method TEXT,
  reference TEXT,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'posted',
  project_id TEXT,
  journal_entry_id TEXT,
  approval_id TEXT,
  tax_period_id TEXT,
  expense_account_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  idempotency_key TEXT,
  UNIQUE(company_id, number)
);
CREATE INDEX IF NOT EXISTS idx_pay_company_date ON payments(company_id, date);
CREATE INDEX IF NOT EXISTS idx_pay_company_status_date ON payments(company_id, status, date);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  amount REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pa_invoice ON payment_allocations(invoice_id);

CREATE TABLE IF NOT EXISTS budgets (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id),
  cost_center TEXT,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  planned_amount REAL NOT NULL,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reconciliations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  cash_account_id TEXT NOT NULL REFERENCES cash_accounts(id),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  statement_balance REAL NOT NULL,
  book_balance REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS reconciliation_lines (
  id TEXT PRIMARY KEY,
  reconciliation_id TEXT NOT NULL REFERENCES reconciliations(id) ON DELETE CASCADE,
  journal_line_id TEXT NOT NULL REFERENCES journal_lines(id),
  amount REAL NOT NULL,
  is_cleared INTEGER NOT NULL DEFAULT 0,
  cleared_at TEXT
);

-- ───────────── Manufacturing ─────────────
CREATE TABLE IF NOT EXISTS boms (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  name TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '1.0',
  output_qty REAL NOT NULL DEFAULT 1,
  standard_labor_hours REAL NOT NULL DEFAULT 0,
  standard_overhead_per_unit REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bom_lines (
  id TEXT PRIMARY KEY,
  bom_id TEXT NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
  material_id TEXT NOT NULL REFERENCES products(id),
  qty REAL NOT NULL,
  scrap_pct REAL NOT NULL DEFAULT 0,
  unit TEXT
);

CREATE TABLE IF NOT EXISTS shifts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  hours REAL NOT NULL DEFAULT 8,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS production_orders (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  bom_id TEXT REFERENCES boms(id) ON DELETE SET NULL,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  material_warehouse_id TEXT REFERENCES warehouses(id),
  qty REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned',
  priority TEXT NOT NULL DEFAULT 'normal',
  planned_start TEXT NOT NULL,
  planned_end TEXT NOT NULL,
  actual_start TEXT,
  actual_end TEXT,
  shift_id TEXT REFERENCES shifts(id) ON DELETE SET NULL,
  labor_hours REAL NOT NULL DEFAULT 0,
  standard_material_cost REAL NOT NULL DEFAULT 0,
  standard_labor_cost REAL NOT NULL DEFAULT 0,
  standard_overhead_cost REAL NOT NULL DEFAULT 0,
  standard_cost REAL NOT NULL DEFAULT 0,
  actual_material_cost REAL NOT NULL DEFAULT 0,
  actual_labor_cost REAL NOT NULL DEFAULT 0,
  actual_overhead_cost REAL NOT NULL DEFAULT 0,
  actual_total_cost REAL NOT NULL DEFAULT 0,
  good_qty REAL NOT NULL DEFAULT 0,
  defective_qty REAL NOT NULL DEFAULT 0,
  waste_qty REAL NOT NULL DEFAULT 0,
  notes TEXT,
  project_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  UNIQUE(company_id, number)
);

CREATE TABLE IF NOT EXISTS production_stages (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  planned_start TEXT,
  planned_end TEXT,
  started_at TEXT,
  completed_at TEXT,
  responsible_employee_id TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS production_materials (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
  material_id TEXT NOT NULL REFERENCES products(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  qty_required REAL NOT NULL DEFAULT 0,
  qty_issued REAL NOT NULL DEFAULT 0,
  unit_cost REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  issued_at TEXT,
  movement_id TEXT
);

-- ───────────── HR ─────────────
CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  cost_account_id TEXT REFERENCES accounts(id),
  manager_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(company_id, code)
);

CREATE TABLE IF NOT EXISTS positions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
  base_salary REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  full_name TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
  position_id TEXT REFERENCES positions(id) ON DELETE SET NULL,
  hire_date TEXT NOT NULL,
  fire_date TEXT,
  salary REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  phone TEXT,
  email TEXT,
  passport_series TEXT,
  passport_number TEXT,
  pinfl TEXT,
  bank_account TEXT,
  address TEXT,
  birth_date TEXT,
  gender TEXT,
  user_id TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  UNIQUE(company_id, code)
);

CREATE TABLE IF NOT EXISTS attendance (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'present',
  check_in TEXT,
  check_out TEXT,
  hours REAL NOT NULL DEFAULT 0,
  overtime_hours REAL NOT NULL DEFAULT 0,
  shift_id TEXT,
  notes TEXT,
  UNIQUE(company_id, employee_id, date)
);
CREATE INDEX IF NOT EXISTS idx_att_emp_date ON attendance(company_id, employee_id, date);

CREATE TABLE IF NOT EXISTS leaves (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'annual',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  days REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  reason TEXT,
  approved_by TEXT,
  approved_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payroll_runs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  month TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'posted',
  employee_count INTEGER NOT NULL DEFAULT 0,
  total_gross REAL NOT NULL DEFAULT 0,
  total_bonus REAL NOT NULL DEFAULT 0,
  total_deductions REAL NOT NULL DEFAULT 0,
  total_advance REAL NOT NULL DEFAULT 0,
  total_income_tax REAL NOT NULL DEFAULT 0,
  total_social_tax REAL NOT NULL DEFAULT 0,
  total_net REAL NOT NULL DEFAULT 0,
  journal_entry_id TEXT,
  payment_journal_entry_id TEXT,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  paid_at TEXT,
  UNIQUE(company_id, month)
);

CREATE TABLE IF NOT EXISTS payslips (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  base_salary REAL NOT NULL DEFAULT 0,
  standard_days REAL NOT NULL DEFAULT 0,
  worked_days REAL NOT NULL DEFAULT 0,
  overtime_hours REAL NOT NULL DEFAULT 0,
  overtime_pay REAL NOT NULL DEFAULT 0,
  bonus REAL NOT NULL DEFAULT 0,
  allowance REAL NOT NULL DEFAULT 0,
  gross REAL NOT NULL DEFAULT 0,
  advance REAL NOT NULL DEFAULT 0,
  deductions REAL NOT NULL DEFAULT 0,
  taxable_income REAL NOT NULL DEFAULT 0,
  income_tax_rate REAL NOT NULL DEFAULT 0,
  income_tax REAL NOT NULL DEFAULT 0,
  social_tax_rate REAL NOT NULL DEFAULT 0,
  social_tax REAL NOT NULL DEFAULT 0,
  net_pay REAL NOT NULL DEFAULT 0,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS payroll_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  amount REAL NOT NULL,
  month TEXT NOT NULL,
  date TEXT NOT NULL,
  description TEXT,
  payment_id TEXT,
  run_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pi_emp_month ON payroll_items(company_id, employee_id, month);

-- ───────────── Taxes ─────────────
CREATE TABLE IF NOT EXISTS tax_settings (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  tax_type TEXT NOT NULL,
  name TEXT NOT NULL,
  rate REAL NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  base TEXT,
  deadline_day INTEGER NOT NULL DEFAULT 20,
  frequency TEXT NOT NULL DEFAULT 'monthly',
  account_id TEXT REFERENCES accounts(id),
  expense_account_id TEXT REFERENCES accounts(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  is_verified INTEGER NOT NULL DEFAULT 0,
  source_note TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tax_periods (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  tax_type TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  base_amount REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  paid_amount REAL NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'calculated',
  filed_at TEXT,
  paid_at TEXT,
  journal_entry_id TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(company_id, tax_type, period_start)
);

-- ───────────── Fixed assets ─────────────
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'equipment',
  acquisition_date TEXT NOT NULL,
  purchase_value REAL NOT NULL,
  salvage_value REAL NOT NULL DEFAULT 0,
  useful_life_months INTEGER NOT NULL DEFAULT 60,
  depreciation_method TEXT NOT NULL DEFAULT 'straight_line',
  accumulated_depreciation REAL NOT NULL DEFAULT 0,
  expense_account_id TEXT REFERENCES accounts(id),
  location TEXT,
  responsible_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  warehouse_id TEXT REFERENCES warehouses(id) ON DELETE SET NULL,
  supplier_id TEXT,
  status TEXT NOT NULL DEFAULT 'in_use',
  disposal_date TEXT,
  disposal_amount REAL NOT NULL DEFAULT 0,
  disposal_reason TEXT,
  notes TEXT,
  journal_entry_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  UNIQUE(company_id, code)
);

CREATE TABLE IF NOT EXISTS asset_depreciations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  amount REAL NOT NULL,
  accumulated_after REAL NOT NULL,
  book_value_after REAL NOT NULL,
  journal_entry_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(asset_id, month)
);

CREATE TABLE IF NOT EXISTS asset_maintenance (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'service',
  description TEXT,
  cost REAL NOT NULL DEFAULT 0,
  vendor TEXT,
  next_date TEXT,
  journal_entry_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS asset_transfers (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  from_location TEXT,
  to_location TEXT,
  from_employee_id TEXT,
  to_employee_id TEXT,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

-- ───────────── Projects ─────────────
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  manager_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  start_date TEXT NOT NULL,
  end_date TEXT,
  budget REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  description TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  UNIQUE(company_id, code)
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  assignee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'todo',
  priority TEXT NOT NULL DEFAULT 'medium',
  created_at TEXT NOT NULL,
  completed_at TEXT
);

-- ───────────── Documents ─────────────
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  status TEXT NOT NULL DEFAULT 'draft',
  doc_date TEXT NOT NULL,
  counterparty_type TEXT,
  counterparty_id TEXT,
  related_type TEXT,
  related_id TEXT,
  content TEXT,
  tags TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  UNIQUE(company_id, number)
);

CREATE TABLE IF NOT EXISTS document_versions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  content TEXT,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
  employee_id TEXT REFERENCES employees(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  uploaded_by TEXT,
  uploaded_at TEXT NOT NULL
);

-- ───────────── Approvals ─────────────
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  amount REAL NOT NULL DEFAULT 0,
  payload TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  priority TEXT NOT NULL DEFAULT 'normal',
  requested_by TEXT,
  requested_at TEXT NOT NULL,
  decided_by TEXT,
  decided_at TEXT,
  decision_note TEXT,
  related_type TEXT,
  related_id TEXT,
  UNIQUE(company_id, number)
);

CREATE TABLE IF NOT EXISTS approval_history (
  id TEXT PRIMARY KEY,
  approval_id TEXT NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  actor_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);

-- ───────────── Notifications ─────────────
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  link TEXT,
  ref_type TEXT,
  ref_id TEXT,
  dedupe_key TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(company_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_notif_company ON notifications(company_id, created_at);

CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TEXT NOT NULL,
  PRIMARY KEY (notification_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_notif_reads_user ON notification_reads(user_id, notification_id);

CREATE TABLE IF NOT EXISTS notification_settings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, company_id, type)
);

-- ───────────── System ─────────────
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_company ON audit_logs(company_id, created_at);

CREATE TABLE IF NOT EXISTS ai_conversations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  meta TEXT,
  is_voice INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- ───────────── Auth extensions ─────────────
CREATE TABLE IF NOT EXISTS email_verifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_verifications_user ON email_verifications(user_id);

CREATE TABLE IF NOT EXISTS email_outbox (
  id TEXT PRIMARY KEY,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'generic',
  status TEXT NOT NULL DEFAULT 'queued',
  error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_email_outbox_to ON email_outbox(to_email, created_at);

-- ───────────── Order delivery & photo evidence ─────────────
CREATE TABLE IF NOT EXISTS order_evidence (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'photo',
  title TEXT,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  note TEXT,
  lat REAL,
  lng REAL,
  taken_at TEXT,
  uploaded_by TEXT,
  uploaded_at TEXT NOT NULL,
  -- loading photo (kind = 'loading'): what was loaded, onto which vehicle, and its review state
  vehicle_plate TEXT,
  branch_id TEXT,
  employee_id TEXT,
  product_summary TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending',
  verified_by TEXT,
  verified_at TEXT,
  verification_note TEXT,
  superseded_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_order_evidence_order ON order_evidence(company_id, order_id);
CREATE INDEX IF NOT EXISTS idx_order_evidence_kind ON order_evidence(company_id, order_id, kind, uploaded_at);

CREATE TABLE IF NOT EXISTS order_status_history (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  note TEXT,
  changed_by TEXT,
  changed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_status_history(company_id, order_id, changed_at);

-- ───────────── Subscriptions & billing ─────────────
CREATE TABLE IF NOT EXISTS subscription_plans (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  monthly_price REAL NOT NULL DEFAULT 0,
  yearly_price REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'UZS',
  max_users INTEGER NOT NULL DEFAULT 1,
  max_ai_requests INTEGER NOT NULL DEFAULT 0,
  max_orders INTEGER NOT NULL DEFAULT 0,
  features TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
  status TEXT NOT NULL DEFAULT 'trialing',
  billing_period TEXT NOT NULL DEFAULT 'monthly',
  price REAL NOT NULL DEFAULT 0,
  discount_pct REAL NOT NULL DEFAULT 0,
  promo_code TEXT,
  auto_renew INTEGER NOT NULL DEFAULT 1,
  started_at TEXT NOT NULL,
  trial_ends_at TEXT,
  current_period_start TEXT,
  current_period_end TEXT,
  canceled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS subscription_payments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
  plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
  provider TEXT NOT NULL DEFAULT 'sandbox',
  provider_txn_id TEXT,
  amount REAL NOT NULL,
  discount_amount REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'UZS',
  status TEXT NOT NULL DEFAULT 'pending',
  billing_period TEXT NOT NULL DEFAULT 'monthly',
  promo_code TEXT,
  payload TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sub_payments_company ON subscription_payments(company_id, created_at);

CREATE TABLE IF NOT EXISTS subscription_invoices (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  payment_id TEXT REFERENCES subscription_payments(id) ON DELETE SET NULL,
  number TEXT NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'UZS',
  status TEXT NOT NULL DEFAULT 'issued',
  issued_at TEXT NOT NULL,
  due_at TEXT,
  paid_at TEXT,
  UNIQUE(company_id, number)
);

CREATE TABLE IF NOT EXISTS promo_codes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  description TEXT,
  discount_pct REAL NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 0,
  used_count INTEGER NOT NULL DEFAULT 0,
  valid_from TEXT,
  valid_until TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage_monthly (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, month)
);

-- ───────────── Demo sandbox (per-visitor changes on serverless) ─────────────
CREATE TABLE IF NOT EXISTS demo_sandbox_applied (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

-- ───────────── Schema versioning ─────────────
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
`;
