import type { DB } from '@/lib/db';
import { tx } from '@/lib/db';
import type { Ctx } from '@/lib/types';
import { newId } from '@/lib/core/ids';
import { isValidDate, nowISO, todayISO } from '@/lib/core/dates';
import { notFound, unprocessable } from '@/lib/core/errors';
import { nextNumber } from '@/lib/accounting/engine';

export const DOCUMENT_CATEGORY_LABELS: Record<string, string> = {
  contract: 'Shartnoma',
  invoice: 'Hisob-faktura',
  act: 'Dalolatnoma',
  letter: 'Xat',
  order: 'Buyruq',
  report: 'Hisobot',
  tax: 'Soliq hujjati',
  other: 'Boshqa',
};

export const DOCUMENT_STATUS_LABELS: Record<string, string> = {
  draft: 'Qoralama',
  active: 'Faol',
  signed: 'Imzolangan',
  archived: 'Arxiv',
};

export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

export interface DocumentInput {
  title: string;
  category: string;
  status?: string;
  docDate: string;
  counterpartyType?: string | null;
  counterpartyId?: string | null;
  relatedType?: string | null;
  relatedId?: string | null;
  content?: string;
  tags?: string;
}

export function createDocument(db: DB, ctx: Ctx, input: DocumentInput) {
  return tx(db, () => {
    if (!input.title?.trim()) throw unprocessable('Hujjat nomi kerak', 'TITLE_REQUIRED');
    if (!DOCUMENT_CATEGORY_LABELS[input.category]) throw unprocessable('Toifa noto‘g‘ri', 'INVALID_CATEGORY');
    if (!isValidDate(input.docDate)) throw unprocessable('Sana noto‘g‘ri', 'INVALID_DATE');
    const id = newId('doc');
    const number = nextNumber(db, ctx.companyId, 'document', input.docDate.slice(0, 4));
    const now = nowISO();
    db.prepare(
      `INSERT INTO documents (id, company_id, number, title, category, status, doc_date, counterparty_type, counterparty_id,
        related_type, related_id, content, tags, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, number, input.title.trim(), input.category, input.status ?? 'draft', input.docDate,
      input.counterpartyType ?? null, input.counterpartyId ?? null, input.relatedType ?? null, input.relatedId ?? null,
      input.content ?? '', input.tags ?? null, ctx.userId, now,
    );
    db.prepare(
      'INSERT INTO document_versions (id, document_id, version, content, note, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)',
    ).run(newId('dvr'), id, input.content ?? '', 'Yaratildi', ctx.userId, now);
    return getDocument(db, ctx.companyId, id);
  });
}

export function updateDocument(db: DB, ctx: Ctx, id: string, input: Partial<DocumentInput>) {
  return tx(db, () => {
    const doc = db.prepare('SELECT * FROM documents WHERE company_id=? AND id=?').get(ctx.companyId, id) as Record<string, unknown> | undefined;
    if (!doc) throw notFound('Hujjat topilmadi');
    const category = input.category ?? String(doc.category);
    if (!DOCUMENT_CATEGORY_LABELS[category]) throw unprocessable('Toifa noto‘g‘ri', 'INVALID_CATEGORY');
    const docDate = input.docDate ?? String(doc.doc_date);
    if (!isValidDate(docDate)) throw unprocessable('Sana noto‘g‘ri', 'INVALID_DATE');
    const content = input.content !== undefined ? input.content : String(doc.content ?? '');
    const now = nowISO();
    db.prepare(
      `UPDATE documents SET title=?, category=?, status=?, doc_date=?, counterparty_type=?, counterparty_id=?,
        related_type=?, related_id=?, content=?, tags=?, updated_at=? WHERE id=?`,
    ).run(
      input.title?.trim() || doc.title, category, input.status ?? doc.status, docDate,
      input.counterpartyType !== undefined ? input.counterpartyType : doc.counterparty_type,
      input.counterpartyId !== undefined ? input.counterpartyId : doc.counterparty_id,
      input.relatedType !== undefined ? input.relatedType : doc.related_type,
      input.relatedId !== undefined ? input.relatedId : doc.related_id,
      content, input.tags !== undefined ? input.tags : doc.tags, now, id,
    );
    if (content !== String(doc.content ?? '')) {
      const last = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM document_versions WHERE document_id=?').get(id) as { v: number };
      db.prepare(
        'INSERT INTO document_versions (id, document_id, version, content, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(newId('dvr'), id, last.v + 1, content, input.status ? `Holat: ${DOCUMENT_STATUS_LABELS[input.status] ?? input.status}` : 'Tahrirlandi', ctx.userId, now);
    }
    return getDocument(db, ctx.companyId, id);
  });
}

export function getDocument(db: DB, companyId: string, id: string) {
  const doc = db
    .prepare(
      `SELECT d.*,
        CASE WHEN d.counterparty_type='customer' THEN c.name WHEN d.counterparty_type='supplier' THEN s.name ELSE NULL END AS counterparty_name,
        u.full_name AS created_by_name
       FROM documents d
       LEFT JOIN customers c ON c.id = d.counterparty_id AND d.counterparty_type='customer'
       LEFT JOIN suppliers s ON s.id = d.counterparty_id AND d.counterparty_type='supplier'
       LEFT JOIN users u ON u.id = d.created_by
       WHERE d.company_id=? AND d.id=?`,
    )
    .get(companyId, id) as Record<string, unknown> | undefined;
  if (!doc) throw notFound('Hujjat topilmadi');
  const attachments = db
    .prepare('SELECT id, filename, mime_type, size, uploaded_at, uploaded_by FROM attachments WHERE document_id=? ORDER BY uploaded_at')
    .all(id);
  const versions = db
    .prepare(
      `SELECT dv.id, dv.version, dv.note, dv.created_at, u.full_name AS author
       FROM document_versions dv LEFT JOIN users u ON u.id = dv.created_by WHERE dv.document_id=? ORDER BY dv.version DESC`,
    )
    .all(id);
  return { ...doc, attachments, versions };
}

export function addAttachment(db: DB, ctx: Ctx, input: { documentId?: string; employeeId?: string; filename: string; mimeType: string; dataBase64: string }) {
  return tx(db, () => {
    if (!input.filename) throw unprocessable('Fayl nomi kerak', 'FILENAME_REQUIRED');
    if (!input.documentId && !input.employeeId) throw unprocessable('Hujjat yoki xodim ko‘rsatilishi kerak', 'NO_PARENT');
    if (input.documentId) {
      const doc = db.prepare('SELECT id FROM documents WHERE company_id=? AND id=?').get(ctx.companyId, input.documentId);
      if (!doc) throw notFound('Hujjat topilmadi');
    }
    const buffer = Buffer.from(input.dataBase64, 'base64');
    if (buffer.length === 0) throw unprocessable('Fayl bo‘sh', 'EMPTY_FILE');
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      throw unprocessable(`Fayl hajmi ${(MAX_ATTACHMENT_BYTES / 1024 / 1024).toFixed(0)} MB dan oshmasligi kerak`, 'FILE_TOO_LARGE');
    }
    const id = newId('att');
    db.prepare(
      `INSERT INTO attachments (id, company_id, document_id, employee_id, filename, mime_type, size, data, uploaded_by, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, ctx.companyId, input.documentId ?? null, input.employeeId ?? null, input.filename,
      input.mimeType || 'application/octet-stream', buffer.length, buffer, ctx.userId, nowISO(),
    );
    return { id, filename: input.filename, size: buffer.length };
  });
}

export function getAttachment(db: DB, companyId: string, id: string) {
  const row = db
    .prepare('SELECT id, filename, mime_type, size, data, document_id, employee_id FROM attachments WHERE company_id=? AND id=?')
    .get(companyId, id) as { id: string; filename: string; mime_type: string; size: number; data: Buffer; document_id: string | null; employee_id: string | null } | undefined;
  if (!row) throw notFound('Fayl topilmadi');
  return row;
}

export function deleteAttachment(db: DB, ctx: Ctx, id: string) {
  const row = db.prepare('SELECT id FROM attachments WHERE company_id=? AND id=?').get(ctx.companyId, id);
  if (!row) throw notFound('Fayl topilmadi');
  db.prepare('DELETE FROM attachments WHERE id=?').run(id);
  return { deleted: true };
}

function money(n: number): string {
  return `${n.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} so‘m`;
}

/** Renders a ready-to-edit document body from live records. */
export function renderTemplate(db: DB, companyId: string, type: string, refId?: string) {
  const company = db.prepare('SELECT * FROM companies WHERE id=?').get(companyId) as Record<string, string | null>;
  const today = todayISO();
  const header = `${company.name} ${company.legal_form ?? 'MChJ'}\nSTIR: ${company.stir ?? '—'}\nManzil: ${company.address ?? '—'}\nTel: ${company.phone ?? '—'}\n`;

  if (type === 'contract' && refId) {
    const c = db.prepare('SELECT * FROM customers WHERE company_id=? AND id=?').get(companyId, refId) as Record<string, string | null> | undefined;
    if (!c) throw notFound('Mijoz topilmadi');
    return {
      title: `Yetkazib berish shartnomasi — ${c.name}`,
      category: 'contract',
      counterpartyType: 'customer',
      counterpartyId: refId,
      content: `${header}\nYETKAZIB BERISH SHARTNOMASI № ______\n\nSana: ${today}\n\n1-TOMON (Yetkazib beruvchi): ${company.name} ${company.legal_form ?? 'MChJ'}, STIR ${company.stir ?? '—'}, manzil: ${company.address ?? '—'}.\n2-TOMON (Xaridor): ${c.name}, STIR ${c.stir ?? '—'}, manzil: ${c.address ?? '—'}.\n\n1. SHARTNOMA PREDMETI\n1.1. Yetkazib beruvchi elektr taqsimlash uskunalarini yetkazib berishni, Xaridor esa ularni qabul qilib, to‘lovni amalga oshirishni majburiyatiga oladi.\n\n2. NARX VA TO‘LOV TARTIBI\n2.1. Mahsulot narxi har bir partiya uchun alohida hisob-faktura bilan belgilanadi.\n2.2. To‘lov hisob-faktura chiqarilgan kundan boshlab ${c.payment_terms_days ?? 15} kun ichida amalga oshiriladi.\n\n3. TOMONLARNING MAJBURIYATLARI\n3.1. Yetkazib beruvchi mahsulot sifatini kafolatlaydi.\n3.2. Xaridor mahsulotni o‘z vaqtida qabul qiladi.\n\n4. YAKUNIY QOIDALAR\n4.1. Shartnoma ikki nusxada tuzilgan va tomonlar imzosi bilan tasdiqlanadi.\n\n1-TOMON: _________________ (${company.director ?? 'Rahbar'})\n2-TOMON: _________________ (${c.contact_person ?? c.name})`,
    };
  }

  if (type === 'act' && refId) {
    const inv = db
      .prepare(
        `SELECT i.*, c.name AS cp_name, c.stir AS cp_stir
         FROM invoices i JOIN customers c ON c.id = i.counterparty_id
         WHERE i.company_id=? AND i.id=? AND i.type='sales'`,
      )
      .get(companyId, refId) as Record<string, unknown> | undefined;
    if (!inv) throw notFound('Hisob-faktura topilmadi');
    const lines = db
      .prepare('SELECT il.*, p.name AS product_name FROM invoice_lines il JOIN products p ON p.id = il.product_id WHERE il.invoice_id=?')
      .all(refId) as Array<{ product_name: string; qty: number; unit: string | null; total: number }>;
    const rows = lines.map((l, i) => `${i + 1}. ${l.product_name} — ${l.qty} ${l.unit ?? 'dona'} — ${money(Number(l.total))}`).join('\n');
    return {
      title: `Qabul qilish dalolatnomasi — ${inv.number}`,
      category: 'act',
      counterpartyType: 'customer',
      counterpartyId: String(inv.counterparty_id),
      relatedType: 'invoice',
      relatedId: refId,
      content: `${header}\nQABUL QILISH DALOLATNOMASI\n\nSana: ${today}\nAsos: hisob-faktura ${inv.number} (${inv.date})\n\n${inv.cp_name} (STIR ${inv.cp_stir ?? '—'}) tomonidan quyidagi mahsulotlar qabul qilindi:\n\n${rows}\n\nJami: ${money(Number(inv.total))}\n\nMahsulot sifati va miqdori bo‘yicha da’volar yo‘q.\n\nTopshirdi: _________________\nQabul qildi: _________________`,
    };
  }

  if (type === 'letter') {
    return {
      title: 'Rasmiy xat',
      category: 'letter',
      content: `${header}\nSana: ${today}\n\nKIMGA: ____________________\n\nHurmatli ______________!\n\nMatn: ____________________________________________\n\nHurmat bilan,\n${company.director ?? 'Rahbar'}`,
    };
  }

  return {
    title: 'Yangi hujjat',
    category: 'other',
    content: `${header}\nSana: ${today}\n\n`,
  };
}
