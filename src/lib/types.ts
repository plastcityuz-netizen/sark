/** Eleven roles; the permission matrix lives in `src/lib/auth/permissions.ts`. */
export type Role =
  | 'super_admin'
  | 'director'
  | 'chief_accountant'
  | 'accountant'
  | 'sales_manager'
  | 'warehouse_manager'
  | 'hr_manager'
  | 'cashier'
  | 'driver'
  | 'auditor'
  | 'employee';

export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type InvoiceType = 'sales' | 'purchase';
export type Direction = 'in' | 'out';

/** Request context: everything a service needs to enforce tenant isolation + permissions. */
export interface Ctx {
  companyId: string;
  userId: string;
  role: Role;
  permissions: string[];
  isDemo: boolean;
}

export interface SessionInfo {
  sessionId: string;
  user: {
    id: string;
    email: string;
    fullName: string;
    phone: string | null;
    isDemo: boolean;
  };
  company: CompanyRow;
  companies: Array<{ id: string; name: string; role: Role; isDemo: boolean }>;
  role: Role;
  permissions: string[];
  employeeId: string | null;
  /** Scope of the membership in the active company. */
  branchId: string | null;
  departmentId: string | null;
  jobTitle: string | null;
  /** False until the user has followed the link in the verification email. */
  emailVerified: boolean;
}

export interface CompanyRow {
  id: string;
  name: string;
  legal_form: string;
  stir: string | null;
  okpo: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  director: string | null;
  chief_accountant: string | null;
  currency: string;
  business_type: string | null;
  is_demo: number;
  vat_payer: number;
  tax_regime: string;
  fiscal_year_start: string;
  logo_url: string | null;
  created_at: string;
}

export interface AccountRow {
  id: string;
  company_id: string;
  code: string;
  name: string;
  type: AccountType;
  subtype: string | null;
  cf_category: string | null;
  normal_side: 'debit' | 'credit';
  is_active: number;
  is_system: number;
}

export interface ProductRow {
  id: string;
  company_id: string;
  sku: string;
  barcode: string | null;
  name: string;
  category_id: string | null;
  type: 'finished' | 'raw' | 'semi' | 'goods' | 'service';
  unit: string;
  cost_price: number;
  sale_price: number;
  min_stock: number;
  vat_exempt: number;
  shelf_life_days: number | null;
  description: string | null;
  is_active: number;
}

export interface JournalLineInput {
  accountId?: string;
  accountCode?: string;
  debit?: number;
  credit?: number;
  memo?: string;
  counterpartyType?: string | null;
  counterpartyId?: string | null;
  projectId?: string | null;
  costCenter?: string | null;
}

export interface PostEntryInput {
  date: string;
  description: string;
  sourceType?: string;
  sourceId?: string;
  lines: JournalLineInput[];
  isOpening?: boolean;
  isClosing?: boolean;
  isAdjusting?: boolean;
  allowClosedPeriod?: boolean;
  idempotencyKey?: string;
  createdBy?: string;
  number?: string;
}

export interface PostedEntry {
  id: string;
  number: string;
  date: string;
  total: number;
  duplicate: boolean;
}

export type PeriodKey = 'today' | 'week' | 'month' | 'last_month' | 'quarter' | 'year' | 'last30' | 'custom';

export interface DateRange {
  from: string;
  to: string;
}
