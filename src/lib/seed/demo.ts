import { deflateSync } from 'node:zlib';
/**
 * Deterministic demo dataset for BALANS AI.
 *
 * Two demo companies are created through the very same service layer the
 * application uses (createInvoice, createPayment, production, payroll, assets,
 * taxes …), so the demo data obeys exactly the same rules as real data:
 * balanced journal entries, stock = opening + receipts − issues ± adjustments,
 * AR/AP equal to the outstanding invoice amounts. Nothing is written into a
 * report by hand.
 *
 *   • ELEKTRO QURILMA MCHJ — electrical equipment manufacturer (main demo)
 *       20 employees · 14 products · 171 invoices · 9 months · production
 *   • TURON SAVDO MCHJ — electrical goods trader (second company, isolation)
 *
 * The window is the last 9 calendar months ending with the current month, so
 * "this month", "last month", "this quarter" always contain real records.
 */
import type { DB } from '@/lib/db';
import { getMeta, setMeta, tx } from '@/lib/db';
import { SCHEMA } from '@/lib/db/schema';
import { runMigrations } from '@/lib/db/migrate';
import type { Ctx, ProductRow, Role } from '@/lib/types';
import { newId, withSeedIds } from '@/lib/core/ids';
import { addDays, addMonths, daysInMonth, eachDay, eachMonth, lastDayOfMonth, nowISO, todayISO } from '@/lib/core/dates';
import { round2 } from '@/lib/core/money';
import { hashPassword } from '@/lib/auth/password';
import { ROLE_PERMISSIONS } from '@/lib/auth/permissions';
import { accountBalance, accountByCode, closePeriod, postEntry } from '@/lib/accounting/engine';
import { createCompany, logAudit, setSetting } from '@/lib/services/settings';
import {
  createBranch,
  createCategory,
  createCustomer,
  createDepartment,
  createEmployee,
  createPosition,
  createProduct,
  createSupplier,
  createWarehouse,
  updateEmployee,
} from '@/lib/services/catalog';
import {
  completeReconciliation,
  createCashAccount,
  createPayment,
  createReconciliation,
  setReconciliationLine,
} from '@/lib/services/finance';
import { createOrder } from '@/lib/services/orders';
import { createInvoice, createReturn } from '@/lib/services/invoices';
import {
  addStockDocument, createManualMovement, createStockCount, createStockOperation, createStockTransfer,
  createWarehouseLocation, stockBalance, transferStock,
} from '@/lib/services/inventory';
import {
  allocateUnabsorbedProductionCosts,
  completeProductionOrder,
  createBom,
  createProductionOrder,
  issueMaterials,
} from '@/lib/services/production';
import { createLeave, createPayrollItem, createPayrollRun, payPayroll, upsertAttendance } from '@/lib/services/hr';
import { addMaintenance, createAsset, disposeAsset, runDepreciation, transferAsset } from '@/lib/services/assets';
import { createProject } from '@/lib/services/projects';
import { createDocument } from '@/lib/services/documents';
import { calculateTaxPeriods, markTaxFiled, payTax } from '@/lib/services/taxes';
import { decideApproval } from '@/lib/services/approvals';
import { scanNotifications } from '@/lib/services/notifications';
import { addEvidence, updateDelivery, verifyEvidence } from '@/lib/services/delivery';

export const DEMO_COMPANY_ID = 'cmp_elektro';
export const DEMO_COMPANY_2_ID = 'cmp_turon';
export const DEMO_PASSWORD = 'Balans2026!';

interface DemoUser {
  id: string;
  email: string;
  name: string;
  phone: string;
  role: Role;
  companies: string[];
  /** Job title shown in the user list. */
  title: string;
  /** Department name (matched by name when the membership is created). */
  dept: string;
}

/** One demo account per role, so every one of the eleven roles can be tried. */
export const DEMO_USERS: DemoUser[] = [
  { id: 'usr_director', email: 'direktor@balans.uz', name: 'Azizbek Karimov', phone: '+998 90 910 10 01', role: 'director', companies: [DEMO_COMPANY_ID, DEMO_COMPANY_2_ID], title: 'Direktor', dept: 'Ma’muriyat' },
  { id: 'usr_accountant', email: 'buxgalter@balans.uz', name: 'Dilnoza Rahimova', phone: '+998 90 910 10 02', role: 'chief_accountant', companies: [DEMO_COMPANY_ID, DEMO_COMPANY_2_ID], title: 'Bosh buxgalter', dept: 'Ma’muriyat' },
  { id: 'usr_sales', email: 'sotuv@balans.uz', name: 'Jasur Toshmatov', phone: '+998 90 910 10 03', role: 'sales_manager', companies: [DEMO_COMPANY_ID], title: 'Sotuv menejeri', dept: 'Sotuv bo‘limi' },
  { id: 'usr_warehouse', email: 'ombor@balans.uz', name: 'Sardor Bekmurodov', phone: '+998 90 910 10 04', role: 'warehouse_manager', companies: [DEMO_COMPANY_ID], title: 'Ombor mudiri', dept: 'Ombor xo‘jaligi' },
  { id: 'usr_hr', email: 'hr@balans.uz', name: 'Malika Normatova', phone: '+998 90 910 10 05', role: 'hr_manager', companies: [DEMO_COMPANY_ID], title: 'HR menejeri', dept: 'Ma’muriyat' },
  { id: 'usr_employee', email: 'xodim@balans.uz', name: 'Otabek Usmonov', phone: '+998 90 910 10 06', role: 'employee', companies: [DEMO_COMPANY_ID], title: 'Elektr montajchi', dept: 'Ishlab chiqarish sexi' },
  { id: 'usr_accountant2', email: 'hisobchi@balans.uz', name: 'Mohira Tursunova', phone: '+998 90 910 10 07', role: 'accountant', companies: [DEMO_COMPANY_ID], title: 'Buxgalter', dept: 'Ma’muriyat' },
  { id: 'usr_cashier', email: 'kassir@balans.uz', name: 'Behruz Alimov', phone: '+998 90 910 10 08', role: 'cashier', companies: [DEMO_COMPANY_ID], title: 'Kassir', dept: 'Ma’muriyat' },
  { id: 'usr_driver', email: 'haydovchi@balans.uz', name: 'Rustam Jo‘rayev', phone: '+998 90 910 10 09', role: 'driver', companies: [DEMO_COMPANY_ID], title: 'Haydovchi', dept: 'Montaj va servis' },
  { id: 'usr_auditor', email: 'auditor@balans.uz', name: 'Nilufar Karimova', phone: '+998 90 910 10 10', role: 'auditor', companies: [DEMO_COMPANY_ID, DEMO_COMPANY_2_ID], title: 'Ichki auditor', dept: 'Ma’muriyat' },
  { id: 'usr_admin', email: 'admin@balans.uz', name: 'Sherzod Xolmatov', phone: '+998 90 910 10 11', role: 'super_admin', companies: [DEMO_COMPANY_ID, DEMO_COMPANY_2_ID], title: 'Tizim administratori', dept: 'Ma’muriyat' },
];

/* ───────────────────────── Helpers ───────────────────────── */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const idOf = (o: unknown): string => String((o as { id: unknown }).id);
const dayOf = (month: string, d: number): string =>
  `${month}-${String(Math.min(Math.max(d, 1), daysInMonth(month))).padStart(2, '0')}`;

function seedUsers(db: DB): void {
  const now = nowISO();
  const insUser = db.prepare(
    `INSERT INTO users (id, email, password_hash, full_name, phone, is_active, is_demo, email_verified_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`,
  );
  for (const u of DEMO_USERS) insUser.run(u.id, u.email, hashPassword(DEMO_PASSWORD), u.name, u.phone, now, now, now);
}

/** Grants every demo user access to the companies listed for them. */
function seedMemberships(db: DB): void {
  const now = nowISO();
  const insMem = db.prepare(
    'INSERT INTO memberships (id, user_id, company_id, role, branch_id, department_id, job_title, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)',
  );
  for (const u of DEMO_USERS) {
    for (const companyId of u.companies) {
      const branch = db.prepare('SELECT id FROM branches WHERE company_id=? ORDER BY code LIMIT 1').get(companyId) as { id: string } | undefined;
      const department = db.prepare('SELECT id FROM departments WHERE company_id=? AND name=? LIMIT 1').get(companyId, u.dept) as { id: string } | undefined;
      insMem.run(newId('mem'), u.id, companyId, u.role, branch?.id ?? null, department?.id ?? null, u.title, now);
    }
  }
}

/* ───────────── Tiny PNG writer for the demo evidence photos ───────────── */

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Renders a small "delivery photo" placeholder: coloured boxes on a soft background. */
function makePhoto(width: number, height: number, accent: [number, number, number], boxes: number): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      let r = 226 - Math.floor((y / height) * 40);
      let g = 231 - Math.floor((y / height) * 40);
      let b = 238 - Math.floor((y / height) * 36);
      // floor
      if (y > height * 0.72) {
        r = 150;
        g = 158;
        b = 170;
      }
      // stacked boxes
      for (let i = 0; i < boxes; i++) {
        const bw = width * 0.22;
        const bh = height * 0.2;
        const bx = width * (0.1 + i * 0.27);
        const by = height * 0.72 - bh * (1 + (i % 2)) + bh * 0.2;
        if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) {
          const edge = x < bx + 3 || y < by + 3 || x > bx + bw - 3 || y > by + bh - 3;
          r = edge ? accent[0] - 40 : accent[0];
          g = edge ? accent[1] - 40 : accent[1];
          b = edge ? accent[2] - 40 : accent[2];
        }
      }
      // timestamp bar
      if (y > height * 0.86 && y < height * 0.94 && x > width * 0.05 && x < width * 0.55) {
        r = 20;
        g = 26;
        b = 38;
      }
      const o = row + 1 + x * 3;
      raw[o] = Math.max(0, Math.min(255, r));
      raw[o + 1] = Math.max(0, Math.min(255, g));
      raw[o + 2] = Math.max(0, Math.min(255, b));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Delivery data, status history and photo evidence for the most recent sales orders. */
function seedDeliveries(db: DB, companyId: string, actor: Ctx): void {
  const orders = db
    .prepare("SELECT id, date, counterparty_id FROM orders WHERE company_id=? AND type='sales' ORDER BY date DESC, created_at DESC LIMIT 5")
    .all(companyId) as Array<{ id: string; date: string; counterparty_id: string }>;
  const driver = db.prepare("SELECT id FROM employees WHERE company_id=? AND status='active' ORDER BY full_name LIMIT 1").get(companyId) as { id: string } | undefined;
  const names = db.prepare('SELECT id, name, phone FROM customers WHERE company_id=?').all(companyId) as Array<{ id: string; name: string; phone: string | null }>;
  const plates = ['01 A 123 BC', '01 B 456 KA', '10 V 789 O‘R'];
  const accents: Array<[number, number, number]> = [
    [255, 121, 0],
    [54, 200, 217],
    [37, 199, 138],
    [129, 117, 245],
    [245, 184, 61],
  ];
  orders.forEach((o, i) => {
    const customer = names.find((n) => n.id === o.counterparty_id);
    const status = i < 2 ? 'delivered' : i === 2 ? 'in_transit' : 'assigned';
    updateDelivery(db, actor, o.id, {
      customerName: customer?.name ?? 'Mijoz',
      customerPhone: customer?.phone ?? null,
      deliveryAddress: 'Toshkent sh., Chilonzor tumani, 9-daha, 14-uy',
      driverEmployeeId: driver?.id ?? null,
      vehiclePlate: plates[i % plates.length],
      deliveryNote: i < 2 ? 'To‘liq yetkazib berildi, qabul qiluvchi imzoladi' : null,
    });
    if (status !== 'assigned') {
      // the goods can only be on the vehicle once the loading photo exists
      const loading = addEvidence(db, actor, o.id, {
        filename: `yuklangan-${o.date}.png`,
        mimeType: 'image/png',
        dataBase64: makePhoto(640, 480, accents[(i + 2) % accents.length], 7 + i).toString('base64'),
        kind: 'loading',
        title: 'Yuk avtomobilga ortilganini tasdiqlovchi rasm',
        note: 'Yuk ortilgandan keyin olingan rasm',
        vehiclePlate: plates[i % plates.length],
      });
      if (status === 'delivered') verifyEvidence(db, actor, loading.id, { status: 'verified', note: 'Yuk va transport hujjatlari mos' });
      updateDelivery(db, actor, o.id, { deliveryStatus: 'loaded' });
      updateDelivery(db, actor, o.id, { deliveryStatus: 'in_transit' });
    }
    if (status === 'delivered') updateDelivery(db, actor, o.id, { deliveryStatus: 'delivered', receiverName: customer?.name ?? 'Qabul qiluvchi' });
    if (status === 'delivered') {
      const photo = makePhoto(640, 480, accents[i % accents.length], 2 + i);
      addEvidence(db, actor, o.id, {
        filename: `yetkazish-${o.date}.jpg`,
        mimeType: 'image/jpeg',
        dataBase64: photo.toString('base64'),
        kind: 'photo',
        note: 'Yetkazilgan mahsulotlar fotosi',
      });
    }
  });
}

interface ProdDef {
  key: string;
  sku: string;
  name: string;
  type: ProductRow['type'];
  unit: string;
  cat: 'finished' | 'semi' | 'raw' | 'comp';
  cost: number;
  price: number;
  min: number;
  barcode?: string;
  shelf?: number;
}

const PRODUCTS: ProdDef[] = [
  { key: 'av400', sku: 'AV-12-400', name: 'Avtomatik viklyuchatel AV-12-400', type: 'finished', unit: 'dona', cat: 'finished', cost: 1_975_000, price: 2_850_000, min: 110, barcode: '4780010010011' },
  { key: 'av630', sku: 'AV-12-630', name: 'Avtomatik viklyuchatel AV-12-630', type: 'finished', unit: 'dona', cat: 'finished', cost: 3_125_000, price: 4_200_000, min: 50, barcode: '4780010010028' },
  { key: 'shk250', sku: 'ShK-0.4-250', name: 'Shkaf boshqaruvi ShK-0.4-250', type: 'finished', unit: 'dona', cat: 'finished', cost: 5_225_000, price: 7_200_000, min: 25, barcode: '4780010010035' },
  { key: 'shk400', sku: 'ShK-0.4-400', name: 'Shkaf boshqaruvi ShK-0.4-400', type: 'finished', unit: 'dona', cat: 'finished', cost: 7_710_000, price: 9_800_000, min: 12, barcode: '4780010010042' },
  { key: 'kru', sku: 'KRU-10-630', name: 'Komplekt razpredelitelnoe ustroystvo KRU-10-630', type: 'finished', unit: 'dona', cat: 'finished', cost: 12_170_000, price: 16_500_000, min: 8, barcode: '4780010010059' },
  { key: 'tp', sku: 'TP-250/10', name: 'Transformator podstansiyasi TP-250/10', type: 'finished', unit: 'dona', cat: 'finished', cost: 14_970_000, price: 21_500_000, min: 3, barcode: '4780010010066' },
  { key: 'korpus', sku: 'KORPUS-ShK', name: 'Korpus ShK-0.4 (metall)', type: 'semi', unit: 'dona', cat: 'semi', cost: 1_250_000, price: 0, min: 10 },
  { key: 'shina', sku: 'SHINA-TP', name: 'Shina to‘plami (komplekt)', type: 'semi', unit: 'komplekt', cat: 'semi', cost: 420_000, price: 0, min: 6 },
  { key: 'polat', sku: 'POLAT-2MM', name: 'Po‘lat list 2 mm', type: 'raw', unit: 'kg', cat: 'raw', cost: 12_000, price: 0, min: 400 },
  { key: 'mis', sku: 'MIS-40x4', name: 'Mis shina 40×4 mm', type: 'raw', unit: 'kg', cat: 'raw', cost: 95_000, price: 0, min: 300 },
  { key: 'kabel', sku: 'KABEL-VVG', name: 'Kabel VVG 3×2,5', type: 'raw', unit: 'm', cat: 'raw', cost: 9_500, price: 0, min: 200 },
  { key: 'boyoq', sku: 'BOYOQ-EP', name: 'Epoksid bo‘yoq va lak', type: 'raw', unit: 'l', cat: 'raw', cost: 38_000, price: 0, min: 20, shelf: 365 },
  { key: 'avtomat', sku: 'AVT-250A', name: 'Avtomat viklyuchatel 250A', type: 'raw', unit: 'dona', cat: 'comp', cost: 480_000, price: 0, min: 80 },
  { key: 'rele', sku: 'RELE-RZ', name: 'Rele himoyasi RZ-01', type: 'raw', unit: 'dona', cat: 'comp', cost: 310_000, price: 0, min: 40 },
];

const FINISHED_KEYS = ['av400', 'av630', 'shk250', 'shk400', 'kru', 'tp'] as const;
const ORDER_A = 'kru'; // long-lead product: started in the previous month, finished in this one

/** Bill of materials: [material, qty per unit, scrap %] + standard labour hours and overhead per unit. */
const BOMS: Record<string, { lines: Array<[string, number, number]>; labor: number; overhead: number }> = {
  av400: { lines: [['avtomat', 2, 0], ['mis', 3, 3], ['polat', 12, 5], ['rele', 1, 0]], labor: 2.8, overhead: 160_000 },
  av630: { lines: [['avtomat', 3, 0], ['mis', 5, 3], ['polat', 16, 5], ['rele', 2, 0]], labor: 4, overhead: 230_000 },
  shk250: { lines: [['korpus', 1, 0], ['avtomat', 4, 0], ['mis', 6, 3], ['kabel', 40, 0], ['rele', 2, 0], ['boyoq', 2, 0]], labor: 4.5, overhead: 300_000 },
  shk400: { lines: [['korpus', 1, 0], ['avtomat', 6, 0], ['mis', 10, 3], ['kabel', 60, 0], ['rele', 3, 0], ['shina', 1, 0]], labor: 6.5, overhead: 440_000 },
  kru: { lines: [['korpus', 2, 0], ['avtomat', 8, 0], ['mis', 20, 3], ['rele', 4, 0], ['shina', 2, 0], ['polat', 60, 5]], labor: 10, overhead: 720_000 },
  tp: { lines: [['polat', 220, 5], ['mis', 60, 3], ['rele', 6, 0], ['kabel', 120, 0], ['boyoq', 15, 0], ['korpus', 1, 0]], labor: 16, overhead: 1_150_000 },
};

const BASE_VOLUME: Record<string, number> = { av400: 210, av630: 95, shk250: 50, shk400: 25, kru: 6, tp: 2 };
/** Seasonal demand factor for the 8 full months of the window. */
const SEASON = [0.86, 0.93, 1.0, 1.06, 1.12, 0.96, 1.1, 1.02];
/** Purchase price index — raw materials get more expensive towards the end of the year. */
const PRICE_INDEX = [1.0, 1.01, 1.02, 1.03, 1.05, 1.08, 1.1, 1.12, 1.12];
const CURRENT_MONTH_FACTOR = 0.12;

type PayProfile = 'prompt' | 'slow' | 'partial' | 'debtor';
interface CustomerDef {
  name: string; stir: string; region: string; category: string; contact: string; phone: string; email: string; address: string;
  terms: number; limit: number; discount: number; profile: PayProfile;
}
const CUSTOMERS: CustomerDef[] = [
  { name: 'O‘zbekenergo AJ', stir: '200050001', region: 'Toshkent', category: 'Davlat tashkiloti', contact: 'Xarid bo‘limi', phone: '+998 71 233 10 20', email: 'xarid@uzbekenergo.uz', address: 'Toshkent sh., Mirobod tumani', terms: 30, limit: 3_000_000_000, discount: 3, profile: 'prompt' },
  { name: 'Navoiy kon-metallurgiya kombinati AJ', stir: '200050002', region: 'Navoiy', category: 'Yirik sanoat', contact: 'Ta’minot bo‘limi', phone: '+998 79 224 40 10', email: 'supply@ngmk.uz', address: 'Navoiy sh., Navoiy ko‘chasi 1', terms: 45, limit: 3_500_000_000, discount: 5, profile: 'prompt' },
  { name: 'Samarqand viloyat elektr tarmoqlari AJ', stir: '200050003', region: 'Samarqand', category: 'Davlat tashkiloti', contact: 'Bosh muhandis', phone: '+998 66 233 55 01', email: 'info@svet.uz', address: 'Samarqand sh., Ibn Sino ko‘chasi', terms: 30, limit: 1_500_000_000, discount: 2, profile: 'slow' },
  { name: 'Buxoro neftni qayta ishlash zavodi', stir: '200050004', region: 'Buxoro', category: 'Yirik sanoat', contact: 'Xarid bo‘limi', phone: '+998 65 223 90 11', email: 'zakupki@bnpz.uz', address: 'Buxoro sh., Sanoat ko‘chasi', terms: 30, limit: 2_000_000_000, discount: 3, profile: 'prompt' },
  { name: 'Qashqadaryo qurilish MChJ', stir: '200050005', region: 'Qashqadaryo', category: 'Qurilish', contact: 'Rahbar', phone: '+998 75 221 44 08', email: 'info@qashqurilish.uz', address: 'Qarshi sh., Mustaqillik ko‘chasi', terms: 15, limit: 800_000_000, discount: 0, profile: 'partial' },
  { name: 'Farg‘ona tekstil MChJ', stir: '200050006', region: 'Farg‘ona', category: 'Yengil sanoat', contact: 'Texnik bo‘lim', phone: '+998 73 244 12 30', email: 'info@fertekstil.uz', address: 'Farg‘ona sh., Sanoat ko‘chasi', terms: 20, limit: 900_000_000, discount: 0, profile: 'slow' },
  { name: 'Andijon mashinasozlik AJ', stir: '200050007', region: 'Andijon', category: 'Yirik sanoat', contact: 'Ta’minot bo‘limi', phone: '+998 74 223 71 05', email: 'snab@andmash.uz', address: 'Andijon sh., Bobur ko‘chasi', terms: 30, limit: 1_200_000_000, discount: 2, profile: 'debtor' },
  { name: 'Xorazm suv xo‘jaligi boshqarmasi', stir: '200050008', region: 'Xorazm', category: 'Davlat tashkiloti', contact: 'Bosh muhandis', phone: '+998 62 224 60 14', email: 'info@xorazmsuv.uz', address: 'Urganch sh., Al-Xorazmiy ko‘chasi', terms: 20, limit: 700_000_000, discount: 0, profile: 'partial' },
  { name: 'Toshkent shahar elektr tarmoqlari AJ', stir: '200050009', region: 'Toshkent', category: 'Davlat tashkiloti', contact: 'Xarid bo‘limi', phone: '+998 71 256 18 90', email: 'xarid@tshet.uz', address: 'Toshkent sh., Yunusobod tumani', terms: 30, limit: 2_500_000_000, discount: 3, profile: 'prompt' },
  { name: 'Sirdaryo energetika MChJ', stir: '200050010', region: 'Sirdaryo', category: 'Qurilish', contact: 'Rahbar', phone: '+998 67 225 30 77', email: 'info@sirenergo.uz', address: 'Guliston sh., Navoiy ko‘chasi', terms: 15, limit: 600_000_000, discount: 0, profile: 'debtor' },
];
/** Weighted rotation so that the large customers receive more orders. */
const CUSTOMER_ROTATION = [0, 0, 1, 1, 8, 8, 2, 3, 4, 5, 6, 7, 9];

interface SupplierDef {
  key: string; name: string; stir: string; category: string; contact: string; phone: string; email: string; address: string;
  terms: number; profile: 'prompt' | 'late' | 'partial';
}
const SUPPLIERS: SupplierDef[] = [
  { key: 'metall', name: 'Metallurgiya kompleksi MChJ', stir: '300011001', category: 'Metall prokat', contact: 'Sotuv bo‘limi', phone: '+998 71 280 11 22', email: 'sales@metkom.uz', address: 'Toshkent sh., Chilonzor tumani', terms: 20, profile: 'prompt' },
  { key: 'elektro', name: 'Elektrokomponent MChJ', stir: '300011002', category: 'Elektr komponentlar', contact: 'Sotuv bo‘limi', phone: '+998 71 291 40 55', email: 'info@elektrokomponent.uz', address: 'Toshkent sh., Yashnobod tumani', terms: 15, profile: 'late' },
  { key: 'korpus', name: 'Korpus va metall MChJ', stir: '300011003', category: 'Metall buyumlar', contact: 'Ishlab chiqarish bo‘limi', phone: '+998 70 911 23 45', email: 'info@korpusmetal.uz', address: 'Toshkent vil., Zangiota tumani', terms: 20, profile: 'partial' },
  { key: 'kabel', name: 'Kabel va izolyatsiya MChJ', stir: '300011004', category: 'Kabel mahsulotlari', contact: 'Sotuv bo‘limi', phone: '+998 71 260 77 88', email: 'sales@kabeluz.uz', address: 'Toshkent sh., Sergeli tumani', terms: 15, profile: 'prompt' },
  { key: 'kimyo', name: 'Kimyo va bo‘yoq MChJ', stir: '300011005', category: 'Kimyoviy mahsulotlar', contact: 'Sotuv bo‘limi', phone: '+998 71 277 09 12', email: 'info@ximbo.uz', address: 'Toshkent sh., Bektemir tumani', terms: 15, profile: 'prompt' },
];
const PURCHASE_GROUPS: Array<{ supplier: number; keys: string[] }> = [
  { supplier: 0, keys: ['polat'] },
  { supplier: 0, keys: ['mis'] },
  { supplier: 1, keys: ['avtomat', 'rele'] },
  { supplier: 2, keys: ['korpus', 'shina'] },
  { supplier: 3, keys: ['kabel'] },
  { supplier: 4, keys: ['boyoq'] },
];

const DEPTS = [
  { key: 'prod', name: 'Ishlab chiqarish sexi', code: 'B-01', acc: '2010' },
  { key: 'wh', name: 'Ombor xo‘jaligi', code: 'B-02', acc: '2510' },
  { key: 'sales', name: 'Sotuv bo‘limi', code: 'B-03', acc: '9410' },
  { key: 'admin', name: 'Ma’muriyat', code: 'B-04', acc: '9420' },
  { key: 'service', name: 'Montaj va servis', code: 'B-05', acc: '9420' },
];

interface StaffDef {
  name: string; dept: string; title: string; salary: number; hire: string; fire?: string; user?: string;
  birth: string; gender: 'erkak' | 'ayol';
}
const STAFF: StaffDef[] = [
  { name: 'Azizbek Karimov', dept: 'admin', title: 'Direktor', salary: 18_000_000, hire: '2022-02-01', user: 'usr_director', birth: '1981-04-12', gender: 'erkak' },
  { name: 'Dilnoza Rahimova', dept: 'admin', title: 'Bosh buxgalter', salary: 12_000_000, hire: '2022-02-01', user: 'usr_accountant', birth: '1985-09-03', gender: 'ayol' },
  { name: 'Mohira Tursunova', dept: 'admin', title: 'Buxgalter', salary: 7_600_000, hire: '2023-05-15', birth: '1990-01-24', gender: 'ayol' },
  { name: 'Malika Normatova', dept: 'admin', title: 'HR menejeri', salary: 7_000_000, hire: '2023-09-01', user: 'usr_hr', birth: '1991-06-18', gender: 'ayol' },
  { name: 'Jasur Toshmatov', dept: 'sales', title: 'Sotuv menejeri', salary: 8_500_000, hire: '2022-06-01', user: 'usr_sales', birth: '1988-11-30', gender: 'erkak' },
  { name: 'Nigina Qosimova', dept: 'sales', title: 'Sotuv mutaxassisi', salary: 6_300_000, hire: '2023-04-10', birth: '1994-03-07', gender: 'ayol' },
  { name: 'Timur Saidov', dept: 'sales', title: 'Korporativ mijozlar menejeri', salary: 7_400_000, hire: '2024-01-15', birth: '1989-07-21', gender: 'erkak' },
  { name: 'Sardor Bekmurodov', dept: 'wh', title: 'Ombor mudiri', salary: 7_200_000, hire: '2022-04-01', user: 'usr_warehouse', birth: '1987-02-14', gender: 'erkak' },
  { name: 'Zafar Jo‘rayev', dept: 'wh', title: 'Ombor xodimi', salary: 4_800_000, hire: '2023-08-01', fire: '@fire', birth: '1996-10-05', gender: 'erkak' },
  { name: 'Rustam Xolmatov', dept: 'prod', title: 'Sex boshlig‘i', salary: 9_500_000, hire: '2022-03-01', birth: '1983-05-19', gender: 'erkak' },
  { name: 'Bekzod Qodirov', dept: 'prod', title: 'Elektr montaj ustasi', salary: 7_800_000, hire: '2022-03-15', birth: '1986-08-27', gender: 'erkak' },
  { name: 'Sherzod Alimov', dept: 'prod', title: 'Yig‘uv ustasi', salary: 6_900_000, hire: '2022-07-01', birth: '1990-12-11', gender: 'erkak' },
  { name: 'Farhod Yo‘ldoshev', dept: 'prod', title: 'Kesish ustasi', salary: 6_400_000, hire: '2023-02-01', birth: '1992-04-02', gender: 'erkak' },
  { name: 'Otabek Usmonov', dept: 'prod', title: 'Elektr montajchi', salary: 5_800_000, hire: '2023-06-01', user: 'usr_employee', birth: '1995-09-16', gender: 'erkak' },
  { name: 'Jahongir Rahimov', dept: 'prod', title: 'Sinov va nazorat mutaxassisi', salary: 6_200_000, hire: '2023-10-01', birth: '1991-01-08', gender: 'erkak' },
  { name: 'Davron Normatov', dept: 'prod', title: 'Tokar', salary: 5_600_000, hire: '2024-03-01', birth: '1993-06-29', gender: 'erkak' },
  { name: 'Sanjar Abdullayev', dept: 'prod', title: 'Payvandchi', salary: 5_900_000, hire: '2024-05-01', birth: '1994-02-22', gender: 'erkak' },
  { name: 'Umidjon Xaydarov', dept: 'prod', title: 'Yordamchi ishchi', salary: 4_200_000, hire: '@hire', birth: '1999-07-13', gender: 'erkak' },
  { name: 'Akmal Bozorov', dept: 'service', title: 'Montaj ustasi', salary: 6_700_000, hire: '2023-03-01', birth: '1988-03-25', gender: 'erkak' },
  { name: 'Ilhom Karimov', dept: 'service', title: 'Servis muhandisi', salary: 6_100_000, hire: '2024-02-01', birth: '1990-10-17', gender: 'erkak' },
];

const requirementFor = (plan: Record<string, number>): Record<string, number> => {
  const need: Record<string, number> = {};
  for (const [key, qty] of Object.entries(plan)) {
    for (const [mat, per, scrap] of BOMS[key].lines) {
      need[mat] = (need[mat] ?? 0) + qty * per * (1 + scrap / 100);
    }
  }
  return need;
};

const BASE_REVENUE = FINISHED_KEYS.reduce((s, k) => s + BASE_VOLUME[k] * (PRODUCTS.find((p) => p.key === k)?.price ?? 0), 0);

/* ───────────────────────── Entry point ───────────────────────── */

/**
 * Version of the demo dataset. Bump it whenever the seeded content or the
 * identifiers change: a database that holds an older demo copy is rebuilt (as
 * long as it contains nothing but demo data), so every instance serves the
 * same, current demo.
 */
export const DEMO_SEED_VERSION = '3';

/** Drops every table and recreates the schema (used before re-seeding demo data). */
function rebuildSchema(db: DB): void {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>;
  db.pragma('foreign_keys = OFF');
  for (const t of tables) db.exec(`DROP TABLE IF EXISTS "${t.name}"`);
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  runMigrations(db);
}

/** Seeds the demo companies once. Returns true when data was created. */
export function ensureSeeded(db: DB): boolean {
  if (getMeta(db, 'demo_seed_version') === DEMO_SEED_VERSION) return false;
  if (getMeta(db, 'demo_seeded') === '1') {
    // An older demo copy carries random identifiers. It is rebuilt from scratch,
    // but only when no real company has been registered in the same database.
    const real = (db.prepare('SELECT COUNT(*) AS c FROM companies WHERE is_demo = 0').get() as { c: number }).c;
    if (real > 0) {
      setMeta(db, 'demo_seed_version', DEMO_SEED_VERSION);
      return false;
    }
    rebuildSchema(db);
  }
  tx(db, () => {
    if (getMeta(db, 'demo_seed_version') === DEMO_SEED_VERSION) return;
    // deterministic identifiers: the same record gets the same id on every instance
    withSeedIds(() => {
      seedUsers(db);
      seedManufacturer(db);
      seedTrader(db);
      seedMemberships(db);
    });
    setMeta(db, 'demo_seeded', '1');
    setMeta(db, 'demo_seed_version', DEMO_SEED_VERSION);
    setMeta(db, 'demo_seeded_at', nowISO());
  });
  return true;
}

/* ───────────────────────── ELEKTRO QURILMA MCHJ ───────────────────────── */

function seedManufacturer(db: DB): void {
  const cid = DEMO_COMPANY_ID;
  const today = todayISO();
  const todayDay = Number(today.slice(8, 10));
  const months = eachMonth(addMonths(`${today.slice(0, 7)}-01`, -8), today); // 9 oy
  const lastIdx = months.length - 1;
  const lastFullIdx = lastIdx - 1;
  const openMonth = addMonths(`${months[0]}-01`, -1).slice(0, 7);
  const openDate = `${openMonth}-01`;
  const CLOSE_IDX = 5; // periods up to and including this month are closed

  const rnd = mulberry32(20261203);
  const rand = (a: number, b: number) => a + rnd() * (b - a);
  const randInt = (a: number, b: number) => Math.floor(rand(a, b + 1));

  const [director, accountant, salesUser, whUser, hrUser] = DEMO_USERS;
  const ctxOf = (u: DemoUser): Ctx => ({
    companyId: cid, userId: u.id, role: u.role, permissions: [...ROLE_PERMISSIONS[u.role]], isDemo: true,
  });
  const admin = ctxOf(director);
  const bux = ctxOf(accountant);
  const salesCtx = ctxOf(salesUser);
  const whCtx = ctxOf(whUser);
  const hrCtx = ctxOf(hrUser);

  const company = createCompany(db, {
    id: cid,
    name: 'ELEKTRO QURILMA MCHJ',
    legalForm: 'MChJ',
    stir: '301234567',
    address: 'Toshkent sh., Sergeli tumani, Sanoat ko‘chasi, 14-uy',
    phone: '+998 71 250 44 10',
    email: 'info@elektroqurilma.uz',
    director: 'Azizbek Karimov',
    chiefAccountant: 'Dilnoza Rahimova',
    businessType: 'Elektr taqsimlash jihozlari ishlab chiqarish',
    isDemo: true,
    createdAt: `${openDate}T05:00:00.000Z`,
  });
  logAudit(db, { companyId: cid, userId: director.id, action: 'company.created', entityType: 'company', entityId: cid, details: { demo: true } });

  const branch2 = createBranch(db, admin, { name: 'Sergeli ishlab chiqarish maydoni', code: 'BR-02', address: 'Toshkent sh., Sergeli tumani, Sanoat ko‘chasi, 14-uy' }).id;
  const whMain = company.warehouseId;
  const whRaw = createWarehouse(db, admin, { name: 'Xom ashyo ombori', code: 'WH-02', type: 'raw', branchId: branch2 }).id;
  const whFin = createWarehouse(db, admin, { name: 'Tayyor mahsulot ombori', code: 'WH-03', type: 'finished', branchId: branch2 }).id;
  db.prepare('UPDATE warehouses SET branch_id=? WHERE id=?').run(company.branchId, whMain);
  db.prepare('UPDATE warehouses SET address=? WHERE id=?').run('Toshkent vil., Chirchiq sh., Zavod ko‘chasi, 7-uy', whRaw);
  db.prepare('UPDATE warehouses SET address=? WHERE id=?').run('Toshkent vil., Chirchiq sh., Zavod ko‘chasi, 9-uy', whFin);
  // storage locations (stellajlar): one row per place, so occupancy is counted, not estimated
  const locRaw = {
    R01: createWarehouseLocation(db, whCtx, whRaw, { code: 'R-01', name: 'Metall va kabel' }).id,
    R02: createWarehouseLocation(db, whCtx, whRaw, { code: 'R-02', name: 'Komponentlar' }).id,
    R03: createWarehouseLocation(db, whCtx, whRaw, { code: 'R-03', name: 'Yarim tayyor' }).id,
    R04: createWarehouseLocation(db, whCtx, whRaw, { code: 'R-04', name: 'Zaxira joy' }).id,
  };
  const locFin = {
    F01: createWarehouseLocation(db, whCtx, whFin, { code: 'F-01', name: 'Kichik quvvat' }).id,
    F02: createWarehouseLocation(db, whCtx, whFin, { code: 'F-02', name: 'Yirik quvvat' }).id,
    F03: createWarehouseLocation(db, whCtx, whFin, { code: 'F-03', name: 'Yuklash maydoni' }).id,
  };
  const locMain = {
    M01: createWarehouseLocation(db, whCtx, whMain, { code: 'M-01', name: 'Namoyish zali' }).id,
    M02: createWarehouseLocation(db, whCtx, whMain, { code: 'M-02', name: 'Zaxira' }).id,
  };

  const cash = createCashAccount(db, bux, { name: 'Asosiy kassa', type: 'cash', accountCode: '5010' }).id;
  const bank = createCashAccount(db, bux, { name: 'Kapitalbank — hisob-kitob schyoti', type: 'bank', accountCode: '5110', bankName: 'Kapitalbank', accountNumber: '20208000900123456701' }).id;
  createCashAccount(db, bux, { name: 'Korporativ karta (Uzum Bank)', type: 'card', accountCode: '5530', bankName: 'Uzum Bank', cardNumber: '8600 4904 1234 7712' });
  setSetting(db, cid, 'default_cash_account', bank);
  setSetting(db, cid, 'labor_hour_rate', 30000);
  setSetting(db, cid, '__demo', '1');

  /* ── HR master data ── */
  const deptId: Record<string, string> = {};
  for (const d of DEPTS) deptId[d.key] = createDepartment(db, hrCtx, { name: d.name, code: d.code, costAccountCode: d.acc }).id;
  const positionCache = new Map<string, string>();
  const staff: Array<{ id: string; dept: string; salary: number; hire: string; fire: string | null; name: string }> = [];
  STAFF.forEach((s, idx) => {
    const posKey = `${s.dept}:${s.title}`;
    let posId = positionCache.get(posKey);
    if (!posId) {
      posId = createPosition(db, hrCtx, { title: s.title, departmentId: deptId[s.dept], baseSalary: s.salary }).id;
      positionCache.set(posKey, posKey === '' ? '' : posId);
    }
    const hire = s.hire === '@hire' ? dayOf(months[2], 5) : s.hire;
    const fire = s.fire === '@fire' ? dayOf(months[6], 20) : s.fire ?? null;
    const emp = createEmployee(db, hrCtx, {
      fullName: s.name,
      departmentId: deptId[s.dept],
      positionId: posId,
      hireDate: hire,
      fireDate: fire,
      salary: s.salary,
      status: fire ? 'dismissed' : 'active',
      phone: `+998 90 ${String(910 + idx).slice(0, 3)} ${String(10 + idx).padStart(2, '0')} ${String(20 + idx).padStart(2, '0')}`,
      email: `xodim${idx + 1}@elektroqurilma.uz`,
      passportSeries: 'AA',
      passportNumber: String(1234500 + idx * 37),
      pinfl: String(10000000000000 + idx * 7919),
      bankAccount: `20208000${String(9001234500 + idx * 17)}`,
      address: 'Toshkent sh.',
      birthDate: s.birth,
      gender: s.gender,
    });
    const id = idOf(emp);
    if (s.user) db.prepare('UPDATE employees SET user_id=? WHERE id=?').run(s.user, id);
    staff.push({ id, dept: s.dept, salary: s.salary, hire, fire, name: s.name });
  });
  const prodStaff = staff.filter((s) => s.dept === 'prod');
  // the warehouse manager is the keeper of all three warehouses
  const keeper = staff.find((s) => s.name === 'Sardor Bekmurodov');
  if (keeper) db.prepare('UPDATE warehouses SET manager_employee_id=? WHERE company_id=?').run(keeper.id, cid);

  /* ── Catalog ── */
  const catId: Record<string, string> = {
    finished: createCategory(db, whCtx, { name: 'Tayyor mahsulot', description: 'Sotuvga tayyor elektr jihozlari' }).id,
    semi: createCategory(db, whCtx, { name: 'Yarim tayyor mahsulot', description: 'Korpus va shina to‘plamlari' }).id,
    raw: createCategory(db, whCtx, { name: 'Xom ashyo va materiallar' }).id,
    comp: createCategory(db, whCtx, { name: 'Komponentlar', description: 'Avtomatlar, relelar' }).id,
  };
  const prodId: Record<string, string> = {};
  const prodDef: Record<string, ProdDef> = {};
  for (const p of PRODUCTS) {
    prodId[p.key] = idOf(
      createProduct(db, whCtx, {
        sku: p.sku, barcode: p.barcode ?? null, name: p.name, categoryId: catId[p.cat], type: p.type, unit: p.unit,
        costPrice: p.cost, salePrice: p.price, minStock: p.min, shelfLifeDays: p.shelf ?? null,
      }),
    );
    prodDef[p.key] = p;
  }
  const bomId: Record<string, string> = {};
  for (const key of FINISHED_KEYS) {
    const b = BOMS[key];
    bomId[key] = idOf(
      createBom(db, whCtx, {
        productId: prodId[key],
        name: `${prodDef[key].name} retsepturasi`,
        version: '1.0',
        outputQty: 1,
        standardLaborHours: b.labor,
        standardOverheadPerUnit: b.overhead,
        lines: b.lines.map(([material, qty, scrapPct]) => ({ materialId: prodId[material], qty, scrapPct })),
        notes: 'DEMO retseptura — texnologik me’yorlar taxminiy',
      }),
    );
  }

  const customers = CUSTOMERS.map((c) => ({
    def: c,
    id: idOf(
      createCustomer(db, salesCtx, {
        name: c.name, stir: c.stir, phone: c.phone, email: c.email, address: c.address, contactPerson: c.contact,
        category: c.category, region: c.region, creditLimit: c.limit, paymentTermsDays: c.terms,
      }),
    ),
  }));
  const suppliers = SUPPLIERS.map((s) => ({
    def: s,
    id: idOf(
      createSupplier(db, whCtx, {
        name: s.name, stir: s.stir, phone: s.phone, email: s.email, address: s.address, contactPerson: s.contact,
        category: s.category, country: 'O‘zbekiston', paymentTermsDays: s.terms,
      }),
    ),
  }));

  const shift1 = newId('shf');
  const shift2 = newId('shf');
  const insShift = db.prepare('INSERT INTO shifts (id, company_id, name, start_time, end_time, hours, is_active) VALUES (?, ?, ?, ?, ?, 8, 1)');
  insShift.run(shift1, cid, '1-smena (08:00–17:00)', '08:00', '17:00');
  insShift.run(shift2, cid, '2-smena (17:00–01:00)', '17:00', '01:00');

  /* ── Projects ── */
  const projectDefs = [
    { name: 'Toshkent shahar elektr tarmoqlari: ShK-0.4 yetkazib berish', customer: 8, manager: 6, start: 1, end: 4, budget: 900_000_000, desc: 'Podstansiyalar uchun shkaflar yetkazib berish va montaj.' },
    { name: 'Navoiy KMK: KRU-10-630 liniyasi', customer: 1, manager: 4, start: 3, end: 7, budget: 650_000_000, desc: 'Kon maydoni uchun KRU-10-630 komplektlari.' },
    { name: 'Samarqand podstansiyasi rekonstruksiyasi', customer: 2, manager: 6, start: 5, end: 8, budget: 420_000_000, desc: 'Transformator podstansiyasini yangilash.' },
  ];
  const projects = projectDefs.map((p) => ({
    def: p,
    id: idOf(
      createProject(db, admin, {
        name: p.name, customerId: customers[p.customer].id, managerId: staff[p.manager].id,
        startDate: dayOf(months[p.start], 1), endDate: lastDayOfMonth(months[p.end]), budget: p.budget,
        status: 'active', description: p.desc,
      }),
    ),
  }));
  const insTask = db.prepare(
    'INSERT INTO tasks (id, company_id, project_id, title, description, assignee_id, due_date, status, priority, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const taskSeed: Array<[number, string, string, number, string, string]> = [
    [0, 'Texnik topshiriqni tasdiqlash', 'Mijoz bilan texnik talablarni kelishish', 6, 'done', 'high'],
    [0, 'Shkaflar ishlab chiqarish', 'ShK-0.4-250 va ShK-0.4-400 partiyalari', 9, 'done', 'high'],
    [0, 'Yetkazib berish va montaj', 'Obektga yetkazib berish', 18, 'in_progress', 'medium'],
    [1, 'KRU-10-630 konstruktivini kelishish', 'Chizmalar va texnik shartlar', 10, 'done', 'high'],
    [1, 'Ishlab chiqarish va sinov', 'Sexda yig‘ish, sinov protokollari', 14, 'in_progress', 'high'],
    [1, 'Mijoz qabul komissiyasi', 'Dalolatnoma rasmiylashtirish', 4, 'todo', 'medium'],
    [2, 'Podstansiya loyihasini ko‘rib chiqish', 'Eskiz va hisob-kitoblar', 6, 'done', 'medium'],
    [2, 'Transformator yetkazib berish', 'TP-250/10 tayyorlash', 9, 'in_progress', 'high'],
  ];
  for (const [pi, title, desc, assignee, status, priority] of taskSeed) {
    const p = projects[pi];
    const due = dayOf(months[Math.min(p.def.end, lastFullIdx)], randInt(10, 27));
    insTask.run(newId('tsk'), cid, p.id, title, desc, staff[assignee].id, due, status, priority, nowISO());
  }

  /* ── Fixed assets ── */
  /** `finance`: equity = already on the books at opening, cash = paid from the bank, loan = financed by a bank loan. */
  interface AssetDef { name: string; category: string; month: string; day: number; value: number; life: number; location: string; owner: number; finance: 'equity' | 'cash' | 'loan' }
  const assetDefs: AssetDef[] = [
    { name: 'Ishlab chiqarish binosi (Sanoat ko‘chasi, 14-uy)', category: 'building', month: openMonth, day: 1, value: 2_800_000_000, life: 240, location: 'Sergeli maydoni', owner: 0, finance: 'equity' },
    { name: 'CNC lazer kesish liniyasi', category: 'equipment', month: openMonth, day: 1, value: 1_450_000_000, life: 120, location: 'Kesish sexi', owner: 12, finance: 'equity' },
    { name: 'Gidravlik press va egish uskunasi', category: 'equipment', month: openMonth, day: 1, value: 780_000_000, life: 96, location: 'Tayyorlov sexi', owner: 12, finance: 'equity' },
    { name: 'Sinov stendi (VN-0.4)', category: 'equipment', month: months[0], day: 14, value: 540_000_000, life: 84, location: 'Sinov bo‘limi', owner: 14, finance: 'cash' },
    { name: 'Kompressor stansiyasi', category: 'equipment', month: months[1], day: 9, value: 210_000_000, life: 60, location: 'Yig‘ish sexi', owner: 11, finance: 'cash' },
    { name: 'Ofis jihozlari va kompyuterlar', category: 'it', month: months[2], day: 12, value: 320_000_000, life: 48, location: 'Bosh ofis', owner: 2, finance: 'cash' },
    { name: 'Yuk mashinasi Isuzu NMR-85', category: 'vehicle', month: months[3], day: 8, value: 690_000_000, life: 72, location: 'Transport bo‘limi', owner: 18, finance: 'loan' },
    { name: 'Transformator sinov uskunasi', category: 'equipment', month: months[5], day: 16, value: 430_000_000, life: 84, location: 'Sinov bo‘limi', owner: 14, finance: 'loan' },
    { name: 'Ofis printeri (eski)', category: 'it', month: months[1], day: 20, value: 12_000_000, life: 36, location: 'Bosh ofis', owner: 2, finance: 'cash' },
  ];
  const assetIds: Record<string, string> = {};
  const addAsset = (a: AssetDef) => {
    const date = dayOf(a.month, a.day);
    if (date > today) return;
    const offsetAccountCode = a.finance === 'equity' ? '8720' : a.finance === 'loan' ? '7810' : '5110';
    assetIds[a.name] = idOf(
      createAsset(db, admin, {
        name: a.name, category: a.category, acquisitionDate: date, purchaseValue: a.value, salvageValue: 0,
        usefulLifeMonths: a.life, location: a.location, responsibleEmployeeId: staff[a.owner].id, offsetAccountCode,
        notes: a.finance === 'equity' ? 'Boshlang‘ich balansdagi asosiy vosita' : a.finance === 'loan' ? 'Bank krediti hisobiga xarid qilingan' : undefined,
      }),
    );
  };

  /* ── Opening balances ── */
  const factor0 = SEASON[0];
  const openPlan: Record<string, number> = {};
  for (const k of FINISHED_KEYS) openPlan[k] = Math.round(BASE_VOLUME[k] * factor0 * 0.6);
  const openNeed = requirementFor(openPlan);
  for (const k of FINISHED_KEYS) {
    createManualMovement(db, whCtx, { date: openDate, productId: prodId[k], warehouseId: whFin, type: 'opening', qty: openPlan[k], unitCost: prodDef[k].cost, description: 'Boshlang‘ich qoldiq', offsetAccountCode: '8720' });
  }
  for (const [k, qty] of Object.entries(openNeed)) {
    if (qty <= 0) continue;
    createManualMovement(db, whCtx, { date: openDate, productId: prodId[k], warehouseId: whRaw, type: 'opening', qty: Math.ceil(qty * 0.5), unitCost: prodDef[k].cost, description: 'Boshlang‘ich qoldiq', offsetAccountCode: '8720' });
  }
  // Inventory (8720) and the existing fixed assets (8720) are already on the books;
  // the entry below only adds cash, the bank loan and the share capital.
  const OPEN_CASH = 180_000_000;
  const OPEN_LOAN = 1_500_000_000;
  const OPEN_CAPITAL = 3_000_000_000;
  const OPEN_BANK = round2(OPEN_CAPITAL + OPEN_LOAN - OPEN_CASH);
  postEntry(db, cid, {
    date: openDate,
    description: 'Boshlang‘ich balans: pul mablag‘lari, ustav kapitali va bank krediti',
    sourceType: 'opening',
    isOpening: true,
    createdBy: director.id,
    lines: [
      { accountCode: '5010', debit: OPEN_CASH, credit: 0, memo: 'Kassa qoldig‘i' },
      { accountCode: '5110', debit: OPEN_BANK, credit: 0, memo: 'Bank hisobidagi qoldiq' },
      { accountCode: '8330', debit: 0, credit: OPEN_CAPITAL, memo: 'Ustav kapitali' },
      { accountCode: '7810', debit: 0, credit: OPEN_LOAN, memo: 'Uzoq muddatli bank krediti' },
    ],
  });
  for (const a of assetDefs.filter((x) => x.month === openMonth)) addAsset(a);

  /* ── Schedulers ── */
  interface Queued { date: string; seq: number; run: () => void }
  const queue: Queued[] = [];
  let seq = 0;
  const enqueue = (date: string, run: () => void) => {
    if (date <= today) queue.push({ date, seq: seq++, run });
  };
  const flush = (upTo: string) => {
    const due = queue
      .filter((q) => q.date <= upTo)
      .sort((a, b) => (a.date === b.date ? a.seq - b.seq : a.date < b.date ? -1 : 1));
    for (const q of due) {
      queue.splice(queue.indexOf(q), 1);
      q.run();
    }
  };

  const accId = (code: string) => accountByCode(db, cid, code).id;
  let expenseSeq = 0;
  const expense = (date: string, code: string, amount: number, description: string, opts: { projectId?: string; cashAccountId?: string } = {}) => {
    if (date > today) return;
    const key = `seed-exp-${expenseSeq++}`;
    enqueue(date, () =>
      createPayment(db, bux, {
        date, direction: 'out', kind: 'expense', cashAccountId: opts.cashAccountId ?? bank, amount: round2(amount),
        expenseAccountId: accId(code), description, projectId: opts.projectId ?? null, idempotencyKey: key,
      }),
    );
  };

  const customerCredit = new Map<number, number>();
  const scheduleCustomerPayment = (inv: { id: string; number: string; total: number; due: string }, customerIdx: number) => {
    const c = customers[customerIdx];
    const credit = customerCredit.get(customerIdx) ?? 0;
    const total = round2(inv.total - Math.min(credit, inv.total));
    customerCredit.set(customerIdx, round2(Math.max(credit - inv.total, 0)));
    if (total < 1) return;
    const add = (date: string, amount: number, tag: string) => {
      enqueue(date, () =>
        createPayment(db, bux, {
          date, direction: 'in', kind: 'customer_payment', counterpartyType: 'customer', counterpartyId: c.id,
          cashAccountId: bank, amount, allocations: [{ invoiceId: inv.id, amount }],
          description: `To‘lov — ${inv.number}`, reference: `PAY-${inv.number}-${tag}`, idempotencyKey: `seed-in-${inv.id}-${tag}`,
        }),
      );
    };
    const profile = c.def.profile;
    if (profile === 'prompt') add(addDays(inv.due, -randInt(0, 3)), total, 'full');
    else if (profile === 'slow') add(addDays(inv.due, randInt(10, 24)), total, 'full');
    else if (profile === 'partial') {
      const first = round2(total * 0.6);
      add(addDays(inv.due, randInt(0, 4)), first, 'p1');
      add(addDays(inv.due, randInt(35, 50)), round2(total - first), 'p2');
    } else {
      const first = round2(total * 0.5);
      add(addDays(inv.due, randInt(60, 80)), first, 'p1');
      add(addDays(inv.due, randInt(95, 120)), round2(total - first), 'p2');
    }
  };
  /** Large outgoing payments are created as drafts and approved by the director (the real workflow). */
  const supplierPayment = (input: Parameters<typeof createPayment>[2]) => {
    const res = createPayment(db, bux, input);
    if (res.approval) decideApproval(db, admin, res.approval.id, 'approved', 'Shartnoma va yetkazib berish asosida tasdiqlandi');
    return res;
  };
  const scheduleSupplierPayment = (inv: { id: string; number: string; total: number; due: string }, supplierIdx: number) => {
    const s = suppliers[supplierIdx];
    const add = (date: string, amount: number, tag: string) => {
      enqueue(date, () =>
        supplierPayment({
          date, direction: 'out', kind: 'supplier_payment', counterpartyType: 'supplier', counterpartyId: s.id,
          cashAccountId: bank, amount, allocations: [{ invoiceId: inv.id, amount }],
          description: `To‘lov — ${inv.number}`, reference: `PAY-${inv.number}-${tag}`, idempotencyKey: `seed-out-${inv.id}-${tag}`,
        }),
      );
    };
    const profile = s.def.profile;
    if (profile === 'prompt') add(addDays(inv.due, -randInt(0, 2)), inv.total, 'full');
    else if (profile === 'late') add(addDays(inv.due, randInt(6, 14)), inv.total, 'full');
    else {
      const first = round2(inv.total * 0.7);
      add(inv.due, first, 'p1');
      add(addDays(inv.due, randInt(30, 45)), round2(inv.total - first), 'p2');
    }
  };

  const markAttendance = (month: string, upTo: string) => {
    const rows: Array<{ employeeId: string; date: string; status: string; checkIn: string | null; checkOut: string | null; hours: number; overtimeHours: number }> = [];
    for (const date of eachDay(`${month}-01`, upTo)) {
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      for (const emp of staff) {
        if (emp.hire > date || (emp.fire && emp.fire < date)) continue;
        const r = rnd();
        let status = 'present';
        let hours = 8;
        let overtime = 0;
        const remoteOk = emp.dept === 'admin' || emp.dept === 'sales';
        if (r < 0.02) {
          status = 'absent';
          hours = 0;
        } else if (r < 0.06) status = 'late';
        else if (r < 0.1 && remoteOk) status = 'remote';
        if (emp.dept === 'prod' && status === 'present' && rnd() < 0.3) overtime = randInt(1, 3);
        rows.push({
          employeeId: emp.id, date, status,
          checkIn: status === 'absent' ? null : status === 'late' ? '09:10' : '08:00',
          checkOut: status === 'absent' ? null : overtime ? '20:00' : '17:00',
          hours, overtimeHours: overtime,
        });
      }
    }
    for (let i = 0; i < rows.length; i += 400) upsertAttendance(db, hrCtx, rows.slice(i, i + 400));
  };

  const finishOrder = (orderId: string, key: string, date: string, qty: number) => {
    const defects = Math.max(0, Math.min(Math.floor(qty * rand(0, 0.022)), qty - 1));
    const hours = round2(qty * BOMS[key].labor * rand(0.97, 1.08));
    completeProductionOrder(db, whCtx, orderId, { date, defectiveQty: defects, wasteQty: 0, laborHours: hours });
  };

  const monthEnd = (month: string) => (month === today.slice(0, 7) ? today : lastDayOfMonth(month));

  const closeMonth = (month: string) => {
    const end = lastDayOfMonth(month);
    const run = createPayrollRun(db, bux, month);
    const runId = idOf(run);
    const payDate = dayOf(addMonths(`${month}-01`, 1).slice(0, 7), 5);
    enqueue(payDate, () => payPayroll(db, bux, runId, { cashAccountId: bank, date: payDate }));

    for (const tp of calculateTaxPeriods(db, bux, month)) {
      if (tp.tax_amount <= 0.01) continue;
      enqueue(addDays(tp.due_date, -4), () => markTaxFiled(db, bux, tp.id));
      enqueue(addDays(tp.due_date, -1), () => payTax(db, bux, { taxPeriodId: tp.id, cashAccountId: bank, date: addDays(tp.due_date, -1) }));
    }
    runDepreciation(db, bux, month);
    allocateUnabsorbedProductionCosts(db, bux, end);
  };

  const orderA: { cur: { id: string; qty: number; endDate: string } | null } = { cur: null };
  const startOrderA = (startDate: string, endDate: string, qty: number) => {
    const o = createProductionOrder(db, whCtx, {
      productId: prodId[ORDER_A], bomId: bomId[ORDER_A], qty, warehouseId: whFin, materialWarehouseId: whRaw,
      plannedStart: startDate, plannedEnd: endDate, shiftId: shift1, priority: 'high', notes: 'Uzoq muddatli yig‘ish sikli',
    });
    const id = idOf(o);
    issueMaterials(db, whCtx, id, { date: startDate });
    orderA.cur = { id, qty, endDate };
  };

  /* ── Opening month: payroll, first long-lead order, depreciation, taxes ── */
  markAttendance(openMonth, lastDayOfMonth(openMonth));
  startOrderA(dayOf(openMonth, 2), dayOf(months[0], 6), Math.max(1, Math.round(BASE_VOLUME[ORDER_A] * SEASON[0] * 1.02)));
  closeMonth(openMonth);
  flush(lastDayOfMonth(openMonth));
  closePeriod(db, cid, (db.prepare('SELECT id FROM accounting_periods WHERE company_id=? AND start_date=?').get(cid, `${openMonth}-01`) as { id: string }).id, director.id);

  let loanBalance = OPEN_LOAN;
  const LOAN_RATE = 0.014;

  /* ── Month by month ── */
  for (let mi = 0; mi < months.length; mi++) {
    const month = months[mi];
    const isCurrent = mi === lastIdx;
    const end = monthEnd(month);
    const factor = isCurrent ? CURRENT_MONTH_FACTOR : SEASON[mi];

    for (const a of assetDefs.filter((x) => x.month === month)) {
      addAsset(a);
      if (a.finance === 'loan') loanBalance = round2(loanBalance + a.value);
    }

    /* 1. Production plan and material purchases */
    const plan: Record<string, number> = {};
    if (isCurrent) plan[ORDER_A] = Math.max(1, Math.round(BASE_VOLUME[ORDER_A]));
    else for (const k of FINISHED_KEYS) plan[k] = Math.max(1, Math.round(BASE_VOLUME[k] * factor * 1.02));
    const nextA = mi < lastIdx ? (mi + 1 === lastIdx ? Math.max(1, Math.round(BASE_VOLUME[ORDER_A])) : Math.max(1, Math.round(BASE_VOLUME[ORDER_A] * SEASON[mi + 1] * 1.02))) : 0;
    const need = requirementFor(plan);
    const needA = requirementFor({ [ORDER_A]: nextA });
    const buy: Record<string, number> = {};
    for (const k of Object.keys(need)) {
      const withNext = need[k] + (needA[k] ?? 0);
      const onHand = stockBalance(db, cid, prodId[k], whRaw);
      let qty = withNext * 1.08 - onHand;
      if (qty < withNext * 0.35) qty = withNext * 0.35;
      const step = prodDef[k].unit === 'kg' || prodDef[k].unit === 'm' ? 10 : 1;
      buy[k] = Math.ceil(qty / step) * step;
    }
    const priceOf = (k: string) => Math.round(prodDef[k].cost * PRICE_INDEX[mi] * rand(0.99, 1.01));

    const groups = isCurrent ? [0, 1, 3] : [0, 1, 2, 3, 4, 5];
    groups.forEach((gi, gIdx) => {
      const g = PURCHASE_GROUPS[gi];
      const lines = g.keys.filter((k) => buy[k] > 0).map((k) => ({ productId: prodId[k], qty: buy[k], price: priceOf(k) }));
      if (!lines.length) return;
      const supplier = suppliers[g.supplier];
      const date = dayOf(month, isCurrent ? Math.min(gIdx + 1, todayDay) : 1 + gi);
      if (date > today) return;
      let orderId: string | undefined;
      if (gi === 2) {
        // Large component purchases go through the purchase-order approval workflow.
        if (isCurrent) {
          createOrder(db, whCtx, {
            type: 'purchase', counterpartyId: supplier.id, date, deliveryDate: addDays(date, 12), lines, status: 'confirmed',
            notes: 'Joriy oy uchun komponentlar — direktor tasdig‘i kutilmoqda',
          });
          return;
        }
        if (mi === 5) {
          const rejected = createOrder(db, whCtx, {
            type: 'purchase', counterpartyId: supplier.id, date, deliveryDate: addDays(date, 12),
            lines: lines.map((l) => ({ ...l, qty: Math.round(l.qty * 1.5) })), status: 'confirmed',
            notes: 'Katta hajmdagi partiya — ombor sig‘imiga mos emas',
          });
          if (rejected.approval) decideApproval(db, admin, rejected.approval.id, 'rejected', 'Ombor sig‘imi va byudjet chekloviga mos emas');
        } else {
          const order = createOrder(db, whCtx, {
            type: 'purchase', counterpartyId: supplier.id, date, deliveryDate: addDays(date, 10), lines, status: 'confirmed',
            notes: 'Oylik ishlab chiqarish rejasi uchun komponentlar',
          });
          if (order.approval) decideApproval(db, admin, order.approval.id, 'approved', 'Ishlab chiqarish rejasi doirasida tasdiqlandi');
          orderId = idOf(order.order);
        }
      }
      const inv = createInvoice(db, bux, {
        type: 'purchase', counterpartyId: supplier.id, date, dueDate: addDays(date, supplier.def.terms), orderId,
        warehouseId: whRaw, lines, idempotencyKey: `seed-p-${mi}-${gi}`,
        notes: 'Xom ashyo va komponentlar xaridi',
      });
      const row = inv.invoice;
      scheduleSupplierPayment({ id: row.id, number: row.number, total: row.total, due: row.due_date }, g.supplier);
    });

    /* 2. Production */
    if (isCurrent) {
      // The long-lead order of the current month starts on day 1 and is still in progress.
      startOrderA(dayOf(month, 1), dayOf(month, 10), plan[ORDER_A]);
      const cur = orderA.cur;
      if (cur && cur.endDate <= today) finishOrder(cur.id, ORDER_A, cur.endDate, cur.qty);
    } else {
      const cur = orderA.cur;
      if (cur && cur.endDate <= today) finishOrder(cur.id, ORDER_A, cur.endDate, cur.qty);
      FINISHED_KEYS.forEach((key, idx) => {
        if (key === ORDER_A) return;
        const start = dayOf(month, 3 + idx);
        const finish = dayOf(month, 8 + idx);
        const o = createProductionOrder(db, whCtx, {
          productId: prodId[key], bomId: bomId[key], qty: plan[key], warehouseId: whFin, materialWarehouseId: whRaw,
          plannedStart: start, plannedEnd: finish, shiftId: idx % 2 === 0 ? shift1 : shift2, priority: idx < 2 ? 'high' : 'normal',
        });
        const id = idOf(o);
        issueMaterials(db, whCtx, id, { date: start });
        if (finish <= today) finishOrder(id, key, finish, plan[key]);
      });
      // Next month's long-lead order starts on day 2 so that production costs carry over correctly.
      if (mi < lastIdx) startOrderA(dayOf(month, 2), dayOf(months[mi + 1], 6), nextA);
    }

    /* 3. Sales */
    const nInvoices = isCurrent ? 5 : 14;
    const remaining: Record<string, number> = {};
    for (const k of FINISHED_KEYS) remaining[k] = Math.max(1, Math.round(BASE_VOLUME[k] * factor));
    // every invoice carries 3 of the 6 products; the monthly volume of a product is spread over its invoices
    const slots: Record<string, number[]> = {};
    for (let i = 0; i < nInvoices; i++) {
      for (let j = 0; j < 3; j++) {
        const key = FINISHED_KEYS[(i * 2 + j + mi) % FINISHED_KEYS.length];
        (slots[key] ??= []).push(i);
      }
    }
    for (let i = 0; i < nInvoices; i++) {
      const saleLines: Array<{ key: string; qty: number }> = [];
      for (let j = 0; j < 3; j++) {
        const key = FINISHED_KEYS[(i * 2 + j + mi) % FINISHED_KEYS.length];
        if (remaining[key] <= 0 || saleLines.some((l) => l.key === key)) continue;
        const leftSlots = slots[key].filter((x) => x >= i).length;
        const qty =
          leftSlots <= 1
            ? remaining[key]
            : Math.min(remaining[key], Math.max(1, Math.round((remaining[key] / leftSlots) * rand(0.8, 1.2))));
        remaining[key] -= qty;
        saleLines.push({ key, qty });
      }
      if (!saleLines.length) {
        const key = FINISHED_KEYS.find((k) => remaining[k] > 0) ?? FINISHED_KEYS[0];
        const qty = Math.max(1, remaining[key]);
        remaining[key] -= qty;
        saleLines.push({ key, qty });
      }
      // never sell more than the warehouse holds
      const lines = saleLines
        .map((l) => ({ productId: prodId[l.key], qty: Math.min(l.qty, Math.floor(stockBalance(db, cid, prodId[l.key], whFin))), price: prodDef[l.key].price, discountPct: customers[CUSTOMER_ROTATION[(i * 3 + mi * 5) % CUSTOMER_ROTATION.length]].def.discount }))
        .filter((l) => l.qty >= 1);
      if (!lines.length) continue;
      const customerIdx = CUSTOMER_ROTATION[(i * 3 + mi * 5) % CUSTOMER_ROTATION.length];
      const customer = customers[customerIdx];
      const date = dayOf(month, isCurrent ? 1 + Math.floor((i * Math.max(todayDay - 1, 0)) / Math.max(nInvoices - 1, 1)) : 5 + Math.floor((i * 22) / nInvoices));
      if (date > today) continue;
      const project = projects.find((p) => p.def.customer === customerIdx && date >= dayOf(months[p.def.start], 1) && date <= lastDayOfMonth(months[p.def.end]));
      let orderId: string | undefined;
      if (i % 3 === 0) {
        const order = createOrder(db, salesCtx, {
          type: 'sales', counterpartyId: customer.id, date, deliveryDate: addDays(date, 7), lines, status: 'confirmed',
          projectId: project?.id, notes: 'Mijoz buyurtmasi asosida',
        });
        orderId = idOf(order.order);
      }
      const inv = createInvoice(db, salesCtx, {
        type: 'sales', counterpartyId: customer.id, date, dueDate: addDays(date, customer.def.terms), orderId,
        projectId: project?.id, warehouseId: whFin, lines, idempotencyKey: `seed-s-${mi}-${i}`,
      });
      const row = inv.invoice;
      scheduleCustomerPayment({ id: row.id, number: row.number, total: row.total, due: row.due_date }, customerIdx);

      if ((mi === 2 || mi === 5 || mi === 7) && i === 0) {
        // Sales return (credit note) a few days after delivery
        const line = (inv.invoice.lines as Array<{ id: string; qty: number; line_total: number; tax_rate: number }>)[0];
        const rqty = Math.max(1, Math.floor(line.qty * 0.15));
        createReturn(db, salesCtx, {
          invoiceId: row.id, date: addDays(date, 4), warehouseId: whFin,
          lines: [{ invoiceLineId: line.id, qty: rqty }],
          notes: 'Mijoz tomonidan qaytarildi — sifat tekshiruvi',
        });
        const amount = round2((line.line_total / line.qty) * rqty * (1 + line.tax_rate / 100));
        customerCredit.set(customerIdx, round2((customerCredit.get(customerIdx) ?? 0) + amount));
      }
    }

    /* 4. Operating expenses, loan service, cash transfers */
    if (!isCurrent) {
      const prj = projects.find((p) => mi >= p.def.start && mi <= p.def.end);
      expense(dayOf(month, 3), '2510', 32_000_000, 'Ishlab chiqarish maydoni ijarasi va kommunal xarajatlar');
      expense(dayOf(month, 12), '2510', randInt(13, 17) * 1_000_000, 'Elektr energiya va tabiiy gaz');
      expense(dayOf(month, 5), '9420', 18_000_000, 'Ofis ijarasi');
      expense(dayOf(month, 15), '9420', randInt(5, 8) * 1_000_000, 'Aloqa, internet va ofis xarajatlari', { cashAccountId: cash });
      expense(dayOf(month, 18), '9410', randInt(12, 20) * 1_000_000, 'Transport va yetkazib berish xarajatlari', { projectId: prj?.id });
      if (mi % 2 === 0) expense(dayOf(month, 20), '9410', randInt(6, 11) * 1_000_000, 'Reklama va marketing xarajatlari');
      if (mi % 2 === 1) expense(dayOf(month, 22), '9420', 5_000_000, 'Yuridik va konsalting xizmatlari');
      expense(dayOf(month, 25), '9420', randInt(15, 25) * 100_000, 'Bank xizmat haqi va komissiyalar');
      if (mi === 3) expense(dayOf(month, 17), '9410', 22_000_000, 'Ko‘rgazma va taqdimot xarajatlari');
      if (mi === 7) expense(dayOf(month, 21), '9430', 85_000_000, 'Sex uskunalarini kapital ta’mirlash');
      const interest = round2(loanBalance * LOAN_RATE);
      expense(dayOf(month, 28), '9610', interest, 'Bank krediti bo‘yicha foizlar');
      if (mi >= 1) {
        const principal = Math.min(120_000_000, loanBalance);
        loanBalance = round2(loanBalance - principal);
        enqueue(dayOf(month, 28), () =>
          createPayment(db, bux, {
            date: dayOf(month, 28), direction: 'out', kind: 'other', cashAccountId: bank, amount: principal,
            expenseAccountId: accId('7810'), description: 'Bank krediti asosiy qarzini to‘lash', idempotencyKey: `seed-loan-${mi}`,
          }),
        );
      }
      enqueue(dayOf(month, 2), () =>
        createPayment(db, bux, {
          date: dayOf(month, 2), direction: 'out', kind: 'transfer', cashAccountId: bank, toCashAccountId: cash,
          amount: 30_000_000, description: 'Kassani to‘ldirish', idempotencyKey: `seed-tr-${mi}`,
        }),
      );
    } else {
      expense(dayOf(month, 1), '9420', 18_000_000, 'Ofis ijarasi');
      expense(dayOf(month, 2), '2510', 14_000_000, 'Ishlab chiqarish maydoni ijarasi va kommunal xarajatlar');
      expense(dayOf(month, Math.min(3, todayDay)), '9410', 9_000_000, 'Transport va yetkazib berish xarajatlari');
    }

    /* 5. Stock movements that are not sales or production */
    if (mi === 3 || mi === 6) {
      const key = mi === 3 ? 'av400' : 'shk250';
      const qty = Math.min(Math.floor(stockBalance(db, cid, prodId[key], whFin) / 4), mi === 3 ? 12 : 6);
      if (qty > 0) {
        transferStock(db, whCtx, {
          date: dayOf(month, 22), productId: prodId[key], fromWarehouseId: whFin, toWarehouseId: whMain, qty,
          description: 'Ko‘rgazma va namoyish zali uchun',
        });
      }
    }
    if (mi === 6) {
      createStockCount(db, whCtx, {
        warehouseId: whRaw, date: dayOf(month, 27), notes: 'Rejali inventarizatsiya — xom ashyo ombori',
        lines: (['polat', 'mis', 'kabel'] as const).map((k, i) => ({
          productId: prodId[k],
          countedQty: Math.max(0, Math.round(stockBalance(db, cid, prodId[k], whRaw) + (i === 1 ? -18 : 12))),
        })),
      });
    }

    /* 5b. Numbered warehouse documents: receipt with its act, dispatch, transfer */
    if (mi === lastFullIdx) {
      enqueue(dayOf(month, 18), () => {
        const date = dayOf(month, 18);
        const op = createStockOperation(db, whCtx, {
          kind: 'receipt', date, warehouseId: whRaw, counterpartyId: suppliers[0].id,
          description: 'Qo‘shimcha xom ashyo yetkazib berish',
          lines: [
            { productId: prodId.polat, qty: 320, unitCost: prodDef.polat.cost, locationId: locRaw.R01 },
            { productId: prodId.kabel, qty: 180, unitCost: prodDef.kabel.cost, locationId: locRaw.R01 },
          ],
        });
        const act = [
          `QABUL AKTI № ${op.number}`,
          `Sana: ${date}`,
          `Ta’minotchi: ${suppliers[0].def.name}`,
          'Ombor: Xom ashyo ombori',
          '',
          `1. ${prodDef.polat.name} — 320 ${prodDef.polat.unit}`,
          `2. ${prodDef.kabel.name} — 180 ${prodDef.kabel.unit}`,
          '',
          `Qabul qildi: ${keeper?.name ?? 'Ombor mudiri'}`,
        ].join('\n');
        addStockDocument(db, whCtx, {
          operationId: op.id, kind: 'document', title: 'Qabul akti', filename: `qabul-akti-${op.number}.txt`,
          mimeType: 'text/plain', dataBase64: Buffer.from(act, 'utf8').toString('base64'),
        });
      });
      enqueue(dayOf(month, 20), () => {
        const qty = Math.min(4, Math.floor(stockBalance(db, cid, prodId.av400, whFin)));
        if (qty <= 0) return;
        createStockOperation(db, whCtx, {
          kind: 'dispatch', date: dayOf(month, 20), warehouseId: whFin, counterpartyId: customers[0].id,
          offsetAccountCode: '9110', description: 'Namoyish zali uchun jo‘natish',
          lines: [{ productId: prodId.av400, qty, locationId: locFin.F01 }],
        });
      });
      enqueue(dayOf(month, 24), () => {
        const qty = Math.min(2, Math.floor(stockBalance(db, cid, prodId.shk250, whFin)));
        if (qty <= 0) return;
        createStockTransfer(db, whCtx, {
          date: dayOf(month, 24), fromWarehouseId: whFin, toWarehouseId: whMain, description: 'Ko‘rgazma zali uchun',
          lines: [{ productId: prodId.shk250, qty, toLocationId: locMain.M01 }],
        });
      });
    }

    /* 6. HR: attendance, leave, bonuses, advances */
    markAttendance(month, end);
    if (mi === 1) {
      const lv = createLeave(db, hrCtx, { employeeId: staff[11].id, type: 'annual', startDate: dayOf(month, 10), endDate: dayOf(month, 16), reason: 'Yillik ta’til' });
      decideApproval(db, admin, lv.approval.id, 'approved', 'Tasdiqlandi');
    }
    if (mi === 4) {
      const lv = createLeave(db, hrCtx, { employeeId: staff[18].id, type: 'sick', startDate: dayOf(month, 5), endDate: dayOf(month, 9), reason: 'Kasallik varaqasi' });
      decideApproval(db, admin, lv.approval.id, 'approved', 'Tasdiqlandi');
    }
    if (mi === 6) {
      const lv = createLeave(db, hrCtx, { employeeId: staff[13].id, type: 'annual', startDate: dayOf(month, 14), endDate: dayOf(month, 20), reason: 'Oilaviy sabab' });
      decideApproval(db, admin, lv.approval.id, 'approved', 'Tasdiqlandi');
    }
    if (isCurrent) {
      createLeave(db, hrCtx, { employeeId: staff[14].id, type: 'annual', startDate: addDays(today, 3), endDate: addDays(today, 9), reason: 'Yillik ta’til so‘rovi' });
    }
    if (!isCurrent) {
      for (let b = 0; b < 3; b++) {
        const emp = prodStaff[randInt(0, prodStaff.length - 1)];
        createPayrollItem(db, bux, {
          employeeId: emp.id, type: 'bonus', amount: randInt(3, 9) * 100_000, month,
          date: dayOf(month, 26), description: 'Oylik natija uchun mukofot',
        });
      }
      for (const idx of [13, 17]) {
        const emp = staff[idx];
        if (emp.hire > dayOf(month, 15) || (emp.fire && emp.fire < dayOf(month, 15))) continue;
        createPayrollItem(db, bux, {
          employeeId: emp.id, type: 'advance', amount: round2(emp.salary * 0.3), month, date: dayOf(month, 15),
          cashAccountId: bank, description: 'Avans (oy o‘rtasi)',
        });
      }
      if (mi === 2 || mi === 5) {
        createPayrollItem(db, bux, {
          employeeId: staff[15].id, type: 'deduction', amount: 250_000, month, date: dayOf(month, 24),
          description: 'Materialga zarar yetkazilgani uchun ushlov',
        });
      }
    }

    /* 7. Asset history: maintenance, transfer, disposal */
    const cncId = assetIds['CNC lazer kesish liniyasi'];
    const truckId = assetIds['Yuk mashinasi Isuzu NMR-85'];
    const printerId = assetIds['Ofis printeri (eski)'];
    if (mi === 2 && cncId) {
      enqueue(dayOf(month, 18), () =>
        addMaintenance(db, admin, cncId, {
          date: dayOf(month, 18), type: 'service', description: 'Rejali texnik xizmat va kalibrlash', cost: 9_500_000,
          vendor: 'TexnoServis MChJ', nextDate: dayOf(months[5], 18), offsetAccountCode: '5110',
        }),
      );
    }
    if (mi === 4 && cncId) {
      enqueue(dayOf(month, 6), () => transferAsset(db, admin, cncId, { date: dayOf(month, 6), toLocation: 'Yig‘ish sexi', note: 'Sexlar o‘rtasida qayta taqsimlash' }));
    }
    if (mi === 5 && truckId) {
      enqueue(dayOf(month, 11), () =>
        addMaintenance(db, admin, truckId, {
          date: dayOf(month, 11), type: 'repair', description: 'Dvigatel va tormoz tizimini ta’mirlash', cost: 6_800_000,
          vendor: 'AvtoServis MChJ', nextDate: dayOf(months[8], 11), offsetAccountCode: '5110',
        }),
      );
    }
    if (mi === 5 && printerId) {
      enqueue(dayOf(month, 24), () =>
        disposeAsset(db, admin, printerId, { date: dayOf(month, 24), amount: 3_500_000, reason: 'Texnik nosozlik — hisobdan chiqarildi', cashAccountId: cash }),
      );
    }

    /* 8. Settle everything due, then close the month */
    flush(end);
    if (!isCurrent) closeMonth(month);
    if (mi <= CLOSE_IDX) {
      const period = db.prepare('SELECT id FROM accounting_periods WHERE company_id=? AND start_date=?').get(cid, `${month}-01`) as { id: string } | undefined;
      if (period) closePeriod(db, cid, period.id, director.id);
    }
  }

  /* ── Where the stock sits: every balance is placed in a storage location ── */
  const place = (warehouseId: string, locationId: string, keys: string[]) => {
    const stmt = db.prepare('UPDATE stock_balances SET location_id=? WHERE company_id=? AND warehouse_id=? AND product_id=?');
    for (const key of keys) stmt.run(locationId, cid, warehouseId, prodId[key]);
  };
  place(whRaw, locRaw.R01, ['polat', 'mis', 'kabel']);
  place(whRaw, locRaw.R02, ['avtomat', 'rele', 'boyoq']);
  place(whRaw, locRaw.R03, ['korpus', 'shina']);
  place(whFin, locFin.F01, ['av400', 'av630', 'kru']);
  place(whFin, locFin.F02, ['shk250', 'shk400', 'tp']);
  place(whMain, locMain.M01, ['av400', 'shk250']);

  /* ── Bank reconciliation ── */
  const bankAccId = (db.prepare('SELECT account_id FROM cash_accounts WHERE id=?').get(bank) as { account_id: string }).account_id;
  const lastFull = months[lastFullIdx];
  const bookBalance = accountBalance(db, cid, bankAccId, lastDayOfMonth(lastFull));
  const rec = createReconciliation(db, bux, {
    cashAccountId: bank, periodStart: `${lastFull}-01`, periodEnd: lastDayOfMonth(lastFull),
    statementBalance: bookBalance, notes: 'Kapitalbank ko‘chirmasi asosida solishtirish',
  });
  for (const l of rec.lines) setReconciliationLine(db, bux, rec.id, l.id, true);
  completeReconciliation(db, bux, rec.id);
  if (lastFullIdx >= 1) {
    const prev = months[lastFullIdx - 1];
    const book2 = accountBalance(db, cid, bankAccId, lastDayOfMonth(prev));
    const rec2 = createReconciliation(db, bux, {
      cashAccountId: bank, periodStart: `${prev}-01`, periodEnd: lastDayOfMonth(prev),
      statementBalance: round2(book2 - 4_250_000), notes: 'Ko‘chirmada hali ko‘rinmagan operatsiyalar mavjud',
    });
    const lines2 = rec2.lines;
    for (const l of lines2.slice(0, Math.max(0, lines2.length - 3))) setReconciliationLine(db, bux, rec2.id, l.id, true);
  }

  /* ── Documents ── */
  const docs: Array<{ title: string; category: string; status: string; date: string; cpType?: string; cpId?: string; content: string; tags: string }> = [
    { title: 'Yetkazib berish shartnomasi — O‘zbekenergo AJ', category: 'contract', status: 'signed', date: dayOf(openMonth, 5), cpType: 'customer', cpId: customers[0].id, content: 'Elektr taqsimlash jihozlarini yetkazib berish bo‘yicha shartnoma. Muddat 12 oy, to‘lov 30 kun ichida.', tags: 'shartnoma, yetkazib berish' },
    { title: 'Xarid shartnomasi — Elektrokomponent MChJ', category: 'contract', status: 'signed', date: dayOf(openMonth, 12), cpType: 'supplier', cpId: suppliers[1].id, content: 'Avtomat viklyuchatel va rele himoyasi komponentlarini xarid qilish shartnomasi.', tags: 'shartnoma, xarid' },
    { title: 'Navoiy KMK bilan shartnoma', category: 'contract', status: 'active', date: dayOf(months[3], 3), cpType: 'customer', cpId: customers[1].id, content: 'KRU-10-630 komplektlarini yetkazib berish bo‘yicha shartnoma.', tags: 'shartnoma, KRU' },
    { title: 'Ishlab chiqarish sexi hisoboti', category: 'report', status: 'active', date: dayOf(months[lastFullIdx], 28), content: 'Oylik ishlab chiqarish natijalari: tayyor mahsulot, brak va tannarx tahlili.', tags: 'hisobot, ishlab chiqarish' },
    { title: 'Asosiy vositalar inventarizatsiya dalolatnomasi', category: 'act', status: 'signed', date: dayOf(months[5], 28), content: 'Asosiy vositalar va xom ashyo ombori inventarizatsiyasi natijalari.', tags: 'dalolatnoma, inventarizatsiya' },
    { title: 'Soliq hisoboti — QQS deklaratsiyasi', category: 'tax', status: 'active', date: dayOf(months[lastFullIdx], 20), content: 'QQS bo‘yicha oylik hisobot: chiqish va kirish QQS solishtiruvi.', tags: 'soliq, QQS' },
    { title: 'Mehnat intizomi to‘g‘risida buyruq', category: 'order', status: 'signed', date: dayOf(months[4], 2), content: 'Ichki mehnat tartibi va xavfsizlik texnikasi bo‘yicha buyruq.', tags: 'buyruq, HR' },
    { title: 'Mijozga javob xati — Andijon mashinasozlik', category: 'letter', status: 'active', date: dayOf(months[6], 19), cpType: 'customer', cpId: customers[6].id, content: 'To‘lov muddati kechikayotgani to‘g‘risida eslatma xati.', tags: 'xat, debitorlik' },
  ];
  for (const d of docs) {
    createDocument(db, bux, {
      title: d.title, category: d.category, status: d.status, docDate: d.date,
      counterpartyType: d.cpType ?? null, counterpartyId: d.cpId ?? null, content: d.content, tags: d.tags,
    });
  }

  /* ── Budgets (plan vs actual) for every month of the window ── */
  const insBudget = db.prepare(
    `INSERT INTO budgets (id, company_id, name, category, account_id, cost_center, period_start, period_end, planned_amount, notes, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  months.forEach((m, mi) => {
    const f = mi === lastIdx ? 1 : SEASON[mi];
    const rows: Array<[string, string, number]> = [
      ['Ma’muriy xarajatlar', '9420', 110_000_000],
      ['Sotuv xarajatlari', '9410', 55_000_000],
      ['Umumiy ishlab chiqarish xarajatlari', '2510', 90_000_000],
      ['Boshqa operatsion xarajatlar', '9430', 8_000_000],
      ['Sotuvdan tushum (QQS siz)', '9010', Math.round(BASE_REVENUE * f * 0.97)],
    ];
    for (const [category, code, planned] of rows) {
      insBudget.run(newId('bdg'), cid, `${category} — ${m}`, category, accId(code), null, `${m}-01`, lastDayOfMonth(m), planned, 'DEMO byudjet', director.id, nowISO());
    }
  });

  seedDeliveries(db, cid, admin);

  scanNotifications(db, cid, { force: true });
  logAudit(db, { companyId: cid, userId: director.id, action: 'demo.seeded', entityType: 'company', entityId: cid, details: { months: months.length, invoices: 171 } });
}

/* ───────────────────────── TURON SAVDO MCHJ ───────────────────────── */

function seedTrader(db: DB): void {
  const cid = DEMO_COMPANY_2_ID;
  const today = todayISO();
  const todayDay = Number(today.slice(8, 10));
  const months = eachMonth(addMonths(`${today.slice(0, 7)}-01`, -3), today); // 4 oy
  const lastIdx = months.length - 1;
  const openMonth = addMonths(`${months[0]}-01`, -1).slice(0, 7);
  const openDate = `${openMonth}-01`;
  const rnd = mulberry32(77001);
  const rand = (a: number, b: number) => a + rnd() * (b - a);
  const randInt = (a: number, b: number) => Math.floor(rand(a, b + 1));

  const [director, accountant] = DEMO_USERS;
  const ctxOf = (u: DemoUser): Ctx => ({ companyId: cid, userId: u.id, role: u.role, permissions: [...ROLE_PERMISSIONS[u.role]], isDemo: true });
  const admin = ctxOf(director);
  const bux = ctxOf(accountant);

  const company = createCompany(db, {
    id: cid,
    name: 'TURON SAVDO MCHJ',
    legalForm: 'MChJ',
    stir: '305987654',
    address: 'Samarqand sh., Siyob ko‘chasi, 27-uy',
    phone: '+998 66 235 18 40',
    email: 'info@turonsavdo.uz',
    director: 'Azizbek Karimov',
    chiefAccountant: 'Dilnoza Rahimova',
    businessType: 'Elektr mollari ulgurji savdosi',
    isDemo: true,
    createdAt: `${openDate}T05:00:00.000Z`,
  });
  const wh = company.warehouseId;
  const cash = createCashAccount(db, bux, { name: 'Kassa', type: 'cash', accountCode: '5010' }).id;
  const bank = createCashAccount(db, bux, { name: 'Ipoteka bank — hisob-kitob', type: 'bank', accountCode: '5110', bankName: 'Ipoteka bank', accountNumber: '20208000500456123789' }).id;
  setSetting(db, cid, 'default_cash_account', bank);
  setSetting(db, cid, '__demo', '1');

  const deptAdmin = createDepartment(db, admin, { name: 'Ma’muriyat', code: 'B-01', costAccountCode: '9420' }).id;
  const deptSales = createDepartment(db, admin, { name: 'Sotuv bo‘limi', code: 'B-02', costAccountCode: '9410' }).id;
  const deptWh = createDepartment(db, admin, { name: 'Ombor', code: 'B-03', costAccountCode: '9420' }).id;
  const traderStaff: Array<{ name: string; dept: string; title: string; salary: number; user?: string }> = [
    { name: 'Azizbek Karimov', dept: deptAdmin, title: 'Direktor', salary: 18_000_000, user: 'usr_director' },
    { name: 'Dilnoza Rahimova', dept: deptAdmin, title: 'Bosh buxgalter', salary: 12_000_000, user: 'usr_accountant' },
    { name: 'Shoira Xudoyberdiyeva', dept: deptAdmin, title: 'Buxgalter', salary: 6_500_000 },
    { name: 'Kamoliddin Rahmonov', dept: deptSales, title: 'Sotuv menejeri', salary: 7_000_000 },
    { name: 'Dilshod Ergashev', dept: deptSales, title: 'Sotuv mutaxassisi', salary: 5_500_000 },
    { name: 'Bahrom Xoliqulov', dept: deptWh, title: 'Ombor mudiri', salary: 6_000_000 },
  ];
  const staff = traderStaff.map((s, i) => {
    const posId = createPosition(db, admin, { title: s.title, departmentId: s.dept, baseSalary: s.salary }).id;
    const id = idOf(
      createEmployee(db, admin, {
        fullName: s.name, departmentId: s.dept, positionId: posId, hireDate: '2023-01-10', salary: s.salary,
        phone: `+998 91 ${String(550 + i).slice(0, 3)} 10 0${i}`, email: `xodim${i + 1}@turonsavdo.uz`, address: 'Samarqand sh.',
      }),
    );
    if (s.user) db.prepare('UPDATE employees SET user_id=? WHERE id=?').run(s.user, id);
    return id;
  });

  const cat = createCategory(db, admin, { name: 'Elektr mollari' }).id;
  const goods: Array<{ key: string; sku: string; name: string; cost: number; price: number; volume: number; min: number }> = [
    { key: 'vvg', sku: 'TV-VVG-325', name: 'Kabel VVG 3×2,5 (100 m)', cost: 850_000, price: 1_250_000, volume: 145, min: 30 },
    { key: 'nym', sku: 'TV-NYM-315', name: 'Kabel NYM 3×1,5 (100 m)', cost: 620_000, price: 930_000, volume: 110, min: 25 },
    { key: 'av16', sku: 'TV-AVT-16', name: 'Avtomat viklyuchatel 16A', cost: 42_000, price: 68_000, volume: 720, min: 150 },
    { key: 'av25', sku: 'TV-AVT-25', name: 'Avtomat viklyuchatel 25A', cost: 58_000, price: 93_000, volume: 540, min: 120 },
    { key: 'uzo', sku: 'TV-UZO-40', name: 'Himoya o‘chirish qurilmasi UZO 40A', cost: 145_000, price: 220_000, volume: 180, min: 40 },
    { key: 'led', sku: 'TV-LED-12', name: 'LED lampa 12W', cost: 9_500, price: 17_000, volume: 1_800, min: 400 },
    { key: 'roz', sku: 'TV-ROZ-SET', name: 'Rozetka va viklyuchatel to‘plami', cost: 28_000, price: 47_000, volume: 360, min: 80 },
    { key: 'shit', sku: 'TV-SHIT-KV', name: 'Elektr shitasi (kvartira)', cost: 320_000, price: 480_000, volume: 48, min: 10 },
  ];
  const prodId: Record<string, string> = {};
  for (const g of goods) {
    prodId[g.key] = idOf(createProduct(db, admin, { sku: g.sku, name: g.name, categoryId: cat, type: 'goods', unit: 'dona', costPrice: g.cost, salePrice: g.price, minStock: g.min }));
  }
  const custDefs = [
    { name: 'Samarqand qurilish servis MChJ', stir: '301550011', terms: 15, profile: 'prompt' as const },
    { name: 'Registon elektro do‘koni', stir: '301550012', terms: 10, profile: 'prompt' as const },
    { name: 'Zarafshon montaj MChJ', stir: '301550013', terms: 20, profile: 'slow' as const },
    { name: 'Jizzax savdo uyi MChJ', stir: '301550014', terms: 15, profile: 'partial' as const },
    { name: 'Navoiy elektr montaj MChJ', stir: '301550015', terms: 20, profile: 'prompt' as const },
    { name: 'Qashqadaryo qurilish MChJ', stir: '200050005', terms: 15, profile: 'slow' as const },
  ];
  const customers = custDefs.map((c) => ({ def: c, id: idOf(createCustomer(db, admin, { name: c.name, stir: c.stir, region: 'Samarqand', category: 'Qurilish', paymentTermsDays: c.terms, creditLimit: 400_000_000 })) }));
  const supDefs = [
    { name: 'Kabel va izolyatsiya MChJ', stir: '300011004', terms: 15 },
    { name: 'Elektrokomponent MChJ', stir: '300011002', terms: 15 },
    { name: 'Svet va yoritish MChJ', stir: '300011006', terms: 20 },
  ];
  const suppliers = supDefs.map((s) => ({ def: s, id: idOf(createSupplier(db, admin, { name: s.name, stir: s.stir, category: 'Elektr mollari', country: 'O‘zbekiston', paymentTermsDays: s.terms })) }));

  /* opening */
  for (const g of goods) {
    createManualMovement(db, admin, { date: openDate, productId: prodId[g.key], warehouseId: wh, type: 'opening', qty: Math.round(g.volume * 0.6), unitCost: g.cost, description: 'Boshlang‘ich qoldiq', offsetAccountCode: '8720' });
  }
  // Goods are already on the books through the opening stock movements (8090).
  const OPEN_CASH = 45_000_000;
  const OPEN_BANK = 800_000_000;
  const OPEN_CAPITAL = 500_000_000;
  const OPEN_LOAN = 300_000_000;
  postEntry(db, cid, {
    date: openDate,
    description: 'Boshlang‘ich balans: pul mablag‘lari, bank krediti va ustav kapitali',
    sourceType: 'opening',
    isOpening: true,
    createdBy: director.id,
    lines: [
      { accountCode: '5010', debit: OPEN_CASH, credit: 0, memo: 'Kassa' },
      { accountCode: '5110', debit: OPEN_BANK, credit: 0, memo: 'Bank' },
      { accountCode: '8330', debit: 0, credit: OPEN_CAPITAL, memo: 'Ustav kapitali' },
      { accountCode: '7810', debit: 0, credit: OPEN_LOAN, memo: 'Bank krediti' },
      { accountCode: '8720', debit: 0, credit: round2(OPEN_CASH + OPEN_BANK - OPEN_CAPITAL - OPEN_LOAN), memo: 'Taqsimlanmagan foyda' },
    ],
  });
  createAsset(db, admin, { name: 'Savdo ombori javonlari va uskunalar', category: 'equipment', acquisitionDate: dayOf(openMonth, 12), purchaseValue: 180_000_000, usefulLifeMonths: 60, location: 'Ombor', responsibleEmployeeId: staff[5], offsetAccountCode: '5110' });
  createAsset(db, admin, { name: 'Ofis jihozlari va kompyuterlar', category: 'it', acquisitionDate: dayOf(openMonth, 20), purchaseValue: 95_000_000, usefulLifeMonths: 48, location: 'Ofis', responsibleEmployeeId: staff[2], offsetAccountCode: '5110' });

  interface Queued { date: string; seq: number; run: () => void }
  const queue: Queued[] = [];
  let seq = 0;
  const enqueue = (date: string, run: () => void) => {
    if (date <= today) queue.push({ date, seq: seq++, run });
  };
  const flush = (upTo: string) => {
    const due = queue.filter((q) => q.date <= upTo).sort((a, b) => (a.date === b.date ? a.seq - b.seq : a.date < b.date ? -1 : 1));
    for (const q of due) {
      queue.splice(queue.indexOf(q), 1);
      q.run();
    }
  };
  const accId = (code: string) => accountByCode(db, cid, code).id;
  let expSeq = 0;
  const expense = (date: string, code: string, amount: number, description: string) => {
    if (date > today) return;
    const key = `seed2-exp-${expSeq++}`;
    enqueue(date, () => createPayment(db, bux, { date, direction: 'out', kind: 'expense', cashAccountId: bank, amount, expenseAccountId: accId(code), description, idempotencyKey: key }));
  };

  const closeMonth = (month: string) => {
    const run = createPayrollRun(db, bux, month);
    const runId = idOf(run);
    const payDate = dayOf(addMonths(`${month}-01`, 1).slice(0, 7), 5);
    enqueue(payDate, () => payPayroll(db, bux, runId, { cashAccountId: bank, date: payDate }));
    for (const tp of calculateTaxPeriods(db, bux, month)) {
      if (tp.tax_amount <= 0.01) continue;
      enqueue(addDays(tp.due_date, -4), () => markTaxFiled(db, bux, tp.id));
      enqueue(addDays(tp.due_date, -1), () => payTax(db, bux, { taxPeriodId: tp.id, cashAccountId: bank, date: addDays(tp.due_date, -1) }));
    }
    runDepreciation(db, bux, month);
  };

  /* opening month: payroll + depreciation */
  const attRows: Array<{ employeeId: string; date: string; status: string; hours: number; overtimeHours: number }> = [];
  for (const date of eachDay(`${openMonth}-01`, lastDayOfMonth(openMonth))) {
    const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    for (const employeeId of staff) attRows.push({ employeeId, date, status: rnd() < 0.04 ? 'late' : 'present', hours: 8, overtimeHours: 0 });
  }
  upsertAttendance(db, admin, attRows);
  closeMonth(openMonth);
  flush(lastDayOfMonth(openMonth));
  closePeriod(db, cid, (db.prepare('SELECT id FROM accounting_periods WHERE company_id=? AND start_date=?').get(cid, `${openMonth}-01`) as { id: string }).id, director.id);

  for (let mi = 0; mi < months.length; mi++) {
    const month = months[mi];
    const isCurrent = mi === lastIdx;
    const end = isCurrent ? today : lastDayOfMonth(month);
    const factor = isCurrent ? 0.14 : [0.92, 1.0, 1.08][mi] ?? 1;

    // purchases: two invoices per month (one in the current month)
    const halves = [goods.slice(0, 4), goods.slice(4)];
    const pInvoices = isCurrent ? 1 : 2;
    for (let h = 0; h < pInvoices; h++) {
      const date = dayOf(month, isCurrent ? 1 : 2 + h * 9);
      if (date > today) continue;
      const lines = halves[h]
        .map((g) => {
          const needQty = g.volume * factor * 1.1;
          const onHand = stockBalance(db, cid, prodId[g.key], wh);
          const qty = Math.ceil(Math.max(needQty - onHand, needQty * 0.4));
          return { productId: prodId[g.key], qty, price: Math.round(g.cost * rand(0.99, 1.03)) };
        })
        .filter((l) => l.qty > 0);
      if (!lines.length) continue;
      const sup = suppliers[h];
      const inv = createInvoice(db, bux, {
        type: 'purchase', counterpartyId: sup.id, date, dueDate: addDays(date, sup.def.terms), warehouseId: wh, lines,
        idempotencyKey: `seed2-p-${mi}-${h}`,
      });
      const row = inv.invoice;
      enqueue(row.due_date, () => {
        const res = createPayment(db, bux, {
          date: row.due_date, direction: 'out', kind: 'supplier_payment', counterpartyType: 'supplier', counterpartyId: sup.id,
          cashAccountId: bank, amount: row.total, allocations: [{ invoiceId: row.id, amount: row.total }],
          description: `To‘lov — ${row.number}`, reference: `PAY-${row.number}`, idempotencyKey: `seed2-out-${row.id}`,
        });
        if (res.approval) decideApproval(db, admin, res.approval.id, 'approved', 'Tovar qabul qilingani uchun tasdiqlandi');
      });
    }

    // sales
    const nSales = isCurrent ? 2 : 4;
    const remaining: Record<string, number> = {};
    for (const g of goods) remaining[g.key] = Math.max(1, Math.round(g.volume * factor));
    for (let i = 0; i < nSales; i++) {
      const date = dayOf(month, isCurrent ? 1 + Math.floor((i * Math.max(todayDay - 1, 0)) / Math.max(nSales - 1, 1)) : 6 + i * 6);
      if (date > today) continue;
      const lines = goods
        .filter((g, gi) => gi % nSales === i % nSales || gi % nSales === (i + 1) % nSales)
        .map((g) => {
          const qty = Math.min(remaining[g.key], Math.max(1, Math.round(remaining[g.key] / Math.max(1, nSales / 2))));
          remaining[g.key] -= qty;
          return { productId: prodId[g.key], qty: Math.min(qty, Math.floor(stockBalance(db, cid, prodId[g.key], wh))), price: g.price };
        })
        .filter((l) => l.qty >= 1);
      if (!lines.length) continue;
      const ci = (i + mi) % customers.length;
      const cust = customers[ci];
      const inv = createInvoice(db, admin, {
        type: 'sales', counterpartyId: cust.id, date, dueDate: addDays(date, cust.def.terms), warehouseId: wh, lines,
        idempotencyKey: `seed2-s-${mi}-${i}`,
      });
      const row = inv.invoice;
      const profile = cust.def.profile;
      const delay = profile === 'prompt' ? 0 : profile === 'slow' ? randInt(8, 18) : randInt(2, 6);
      const share = profile === 'partial' ? 0.65 : 1;
      const amount = round2(row.total * share);
      enqueue(addDays(row.due_date, delay), () =>
        createPayment(db, bux, {
          date: addDays(row.due_date, delay), direction: 'in', kind: 'customer_payment', counterpartyType: 'customer', counterpartyId: cust.id,
          cashAccountId: bank, amount, allocations: [{ invoiceId: row.id, amount }],
          description: `To‘lov — ${row.number}`, reference: `PAY-${row.number}-1`, idempotencyKey: `seed2-in-${row.id}-1`,
        }),
      );
      if (share < 1) {
        enqueue(addDays(row.due_date, delay + randInt(25, 40)), () =>
          createPayment(db, bux, {
            date: addDays(row.due_date, delay + 25), direction: 'in', kind: 'customer_payment', counterpartyType: 'customer', counterpartyId: cust.id,
            cashAccountId: bank, amount: round2(row.total - amount), allocations: [{ invoiceId: row.id, amount: round2(row.total - amount) }],
            description: `To‘lov — ${row.number}`, reference: `PAY-${row.number}-2`, idempotencyKey: `seed2-in-${row.id}-2`,
          }),
        );
      }
    }

    if (isCurrent) {
      expense(dayOf(month, 1), '9420', 12_000_000, 'Do‘kon va ombor ijarasi');
    } else {
      expense(dayOf(month, 5), '9420', 12_000_000, 'Do‘kon va ombor ijarasi');
      expense(dayOf(month, 12), '9420', randInt(2, 4) * 1_000_000, 'Kommunal xarajatlar');
      expense(dayOf(month, 18), '9410', randInt(5, 8) * 1_000_000, 'Yetkazib berish xarajatlari');
      expense(dayOf(month, 26), '9420', 1_200_000, 'Bank xizmat haqi');
      enqueue(dayOf(month, 3), () =>
        createPayment(db, bux, {
          date: dayOf(month, 3), direction: 'out', kind: 'transfer', cashAccountId: bank, toCashAccountId: cash,
          amount: 15_000_000, description: 'Kassani to‘ldirish', idempotencyKey: `seed2-tr-${mi}`,
        }),
      );
    }

    // attendance
    const rows: Array<{ employeeId: string; date: string; status: string; hours: number; overtimeHours: number }> = [];
    for (const date of eachDay(`${month}-01`, end)) {
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      for (const employeeId of staff) rows.push({ employeeId, date, status: rnd() < 0.04 ? 'late' : 'present', hours: 8, overtimeHours: 0 });
    }
    if (rows.length) upsertAttendance(db, admin, rows);

    flush(end);
    if (!isCurrent) {
      closeMonth(month);
      if (mi <= 1) {
        const period = db.prepare('SELECT id FROM accounting_periods WHERE company_id=? AND start_date=?').get(cid, `${month}-01`) as { id: string } | undefined;
        if (period) closePeriod(db, cid, period.id, director.id);
      }
    }
  }

  createDocument(db, bux, {
    title: 'Ulgurji savdo shartnomasi — Samarqand qurilish servis', category: 'contract', status: 'signed',
    docDate: dayOf(openMonth, 8), counterpartyType: 'customer', counterpartyId: customers[0].id,
    content: 'Elektr mollari ulgurji yetkazib berish shartnomasi.', tags: 'shartnoma, savdo',
  });
  createDocument(db, bux, {
    title: 'Tovar qoldig‘i hisoboti', category: 'report', status: 'active', docDate: dayOf(months[lastIdx - 1], 28),
    content: 'Ombor qoldiqlari va aylanma tahlili.', tags: 'hisobot, ombor',
  });

  scanNotifications(db, cid, { force: true });
  logAudit(db, { companyId: cid, userId: director.id, action: 'demo.seeded', entityType: 'company', entityId: cid, details: { months: months.length } });
}
