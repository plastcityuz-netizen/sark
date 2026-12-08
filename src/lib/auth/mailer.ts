/**
 * Transactional email (verification, password reset).
 *
 * Every message is written to `email_outbox` first, so nothing is lost when
 * SMTP is not configured: the row stays `queued` and can be inspected. With
 * `SMTP_HOST` set the message is delivered through nodemailer.
 */
import { createHash } from 'node:crypto';
import nodemailer from 'nodemailer';
import { getDb, type DB } from '@/lib/db';
import { newId } from '@/lib/core/ids';
import { addDays, nowISO, todayISO } from '@/lib/core/dates';
import { generateToken } from './password';

export interface MailInput {
  to: string;
  subject: string;
  body: string;
  kind?: string;
}

export interface MailResult {
  outboxId: string;
  sent: boolean;
  error?: string;
}

export function mailStatus(): { configured: boolean; host: string | null; from: string } {
  return {
    configured: Boolean(process.env.SMTP_HOST),
    host: process.env.SMTP_HOST ?? null,
    from: process.env.EMAIL_FROM || 'FINEXPERT <no-reply@balans.uz>',
  };
}

/** True when verification / reset links may be returned to the browser (local testing). */
export function emailPreviewEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.EMAIL_PREVIEW === '1';
}

export async function sendMail(input: MailInput): Promise<MailResult> {
  const db = getDb();
  const outboxId = newId('eml');
  const now = nowISO();
  db.prepare('INSERT INTO email_outbox (id, to_email, subject, body, kind, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    outboxId, input.to.toLowerCase(), input.subject, input.body, input.kind ?? 'generic', 'queued', now,
  );
  const status = mailStatus();
  if (!status.configured) return { outboxId, sent: false };

  try {
    const port = Number(process.env.SMTP_PORT ?? 587);
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE === '1' || port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? '' } : undefined,
    });
    await transporter.sendMail({ from: status.from, to: input.to, subject: input.subject, text: input.body });
    db.prepare("UPDATE email_outbox SET status='sent', sent_at=? WHERE id=?").run(nowISO(), outboxId);
    return { outboxId, sent: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'SMTP xatosi';
    db.prepare("UPDATE email_outbox SET status='failed', error=? WHERE id=?").run(message, outboxId);
    return { outboxId, sent: false, error: message };
  }
}

/* ───────────────────────── One-time tokens ───────────────────────── */

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

const VERIFY_DAYS = 3;
const RESET_DAYS = 1;

export function createEmailVerification(db: DB, userId: string): { token: string; expiresAt: string } {
  const token = generateToken(24);
  const expiresAt = `${addDays(todayISO(), VERIFY_DAYS)}T23:59:59.000Z`;
  db.prepare('UPDATE email_verifications SET used_at=? WHERE user_id=? AND used_at IS NULL').run(nowISO(), userId);
  db.prepare('INSERT INTO email_verifications (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
    newId('evf'), userId, hashToken(token), expiresAt, nowISO(),
  );
  return { token, expiresAt };
}

/** Returns the user id when the token is valid; the token can be used once. */
export function consumeEmailVerification(db: DB, token: string): string | null {
  const row = db
    .prepare('SELECT id, user_id, expires_at, used_at FROM email_verifications WHERE token_hash=?')
    .get(hashToken(token)) as { id: string; user_id: string; expires_at: string; used_at: string | null } | undefined;
  if (!row || row.used_at || row.expires_at < nowISO()) return null;
  db.prepare('UPDATE email_verifications SET used_at=? WHERE id=?').run(nowISO(), row.id);
  db.prepare('UPDATE users SET email_verified_at=COALESCE(email_verified_at, ?), updated_at=? WHERE id=?').run(nowISO(), nowISO(), row.user_id);
  return row.user_id;
}

export function createPasswordReset(db: DB, userId: string): { token: string; expiresAt: string } {
  const token = generateToken(24);
  const expiresAt = `${addDays(todayISO(), RESET_DAYS)}T23:59:59.000Z`;
  db.prepare('UPDATE password_resets SET used_at=? WHERE user_id=? AND used_at IS NULL').run(nowISO(), userId);
  db.prepare('INSERT INTO password_resets (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
    newId('pwr'), userId, hashToken(token), expiresAt, nowISO(),
  );
  return { token, expiresAt };
}

export function consumePasswordReset(db: DB, token: string): string | null {
  const row = db
    .prepare('SELECT id, user_id, expires_at, used_at FROM password_resets WHERE token_hash=?')
    .get(hashToken(token)) as { id: string; user_id: string; expires_at: string; used_at: string | null } | undefined;
  if (!row || row.used_at || row.expires_at < nowISO()) return null;
  db.prepare('UPDATE password_resets SET used_at=? WHERE id=?').run(nowISO(), row.id);
  return row.user_id;
}

/* ───────────────────────── Templates ───────────────────────── */

export function verificationMail(fullName: string, link: string): { subject: string; body: string } {
  return {
    subject: 'FINEXPERT — email manzilingizni tasdiqlang',
    body: [
      `Assalomu alaykum, ${fullName}!`,
      '',
      'FINEXPERT hisobingizni tasdiqlash uchun quyidagi havolani oching:',
      link,
      '',
      `Havola ${VERIFY_DAYS} kun amal qiladi. Agar siz ro‘yxatdan o‘tmagan bo‘lsangiz, bu xatni e’tiborsiz qoldiring.`,
    ].join('\n'),
  };
}

export function passwordResetMail(fullName: string, link: string): { subject: string; body: string } {
  return {
    subject: 'FINEXPERT — parolni tiklash',
    body: [
      `Assalomu alaykum, ${fullName}!`,
      '',
      'Parolingizni tiklash so‘rovi keldi. Yangi parol o‘rnatish uchun havolani oching:',
      link,
      '',
      `Havola ${RESET_DAYS} kun amal qiladi. Agar siz so‘rov yubormagan bo‘lsangiz, parolingiz o‘zgarmaydi.`,
    ].join('\n'),
  };
}
