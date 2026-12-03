/**
 * Core routes: dashboard, analytics, accounting, reports, AI CFO, exports,
 * notifications and settings.
 */
import { NextResponse } from 'next/server';
import { newId } from '@/lib/core/ids';
import { nowISO, todayISO } from '@/lib/core/dates';
import { AppError, badRequest, forbidden, notFound } from '@/lib/core/errors';
import { isRole } from '@/lib/auth/permissions';
import { validatePasswordStrength } from '@/lib/auth/password';
import { aiAllowance, canAddUser } from '@/lib/services/subscription';
import { closePeriod, postEntry, reopenPeriod, reverseEntry } from '@/lib/accounting/engine';
import { dashboard, businessAnalytics, financialSeries, resolvePeriod } from '@/lib/services/analytics';
import { SUGGESTED_QUESTIONS, aiProviderStatus, dashboardInsights } from '@/lib/ai/engine';
import { askCfo } from '@/lib/ai/cfo';
import { GeminiError, geminiConfig, geminiStatus, synthesizeSpeech, transcribeAudio } from '@/lib/ai/gemini';
import { conversationHistory, persistExchange } from '@/lib/ai/history';
import { listNotifications, markAllRead, markRead, scanNotifications, unreadCount, getNotificationSettings, updateNotificationSettings } from '@/lib/services/notifications';
import { allSettings, getCompany, setSetting } from '@/lib/services/settings';
import { b, q, type RouteTable } from '@/lib/api/http';
import { chartOfAccounts, journalEntry, ledgerTotals, listAuditLogs, listJournal, listPeriods, listUsers } from './queries';
import { buildReport, REPORT_LIST } from './report-data';
import { toCsv, toPdf, toXlsx } from './export';

const periodOf = (query: URLSearchParams) => ({
  key: query.get('period') || 'month',
  from: query.get('from') || undefined,
  to: query.get('to') || undefined,
});

function requireQuestion(body: Record<string, unknown>): string {
  const question = b.str(body.question);
  if (!question) throw badRequest('Savolni kiriting', 'QUESTION_REQUIRED');
  if (question.length < 2) throw badRequest('Savol juda qisqa', 'QUESTION_TOO_SHORT');
  if (question.length > 500) throw badRequest('Savol juda uzun', 'QUESTION_TOO_LONG');
  return question;
}

/** Gemini failures become a precise API error instead of a generic 500. */
function aiProviderError(err: unknown): AppError {
  if (err instanceof GeminiError) {
    if (err.status === 429) return new AppError('AI_QUOTA', 'Gemini kvotasi vaqtincha tugagan — birozdan so‘ng qayta urinib ko‘ring', 429);
    if (err.status === 415 || err.status === 400) return new AppError('AI_BAD_REQUEST', err.message, 400);
    return new AppError('AI_PROVIDER_ERROR', err.message, 502);
  }
  return new AppError('AI_PROVIDER_ERROR', err instanceof Error ? err.message : 'AI provayder xatosi', 502);
}

function requireGemini() {
  const cfg = geminiConfig();
  if (!cfg) throw new AppError('AI_NOT_CONFIGURED', 'Gemini kaliti sozlanmagan (GEMINI_API_KEY)', 503);
  return cfg;
}

export const coreRoutes: RouteTable = {
  /* ───────────── Dashboard & analytics ───────────── */
  'GET /dashboard': {
    permission: 'dashboard.view',
    noAudit: true,
    handler: ({ db, ctx, query }) => {
      scanNotifications(db, ctx.companyId);
      const p = periodOf(query);
      const data = dashboard(db, ctx.companyId, p.key, p.from, p.to);
      return { ...data, insights: dashboardInsights(db, ctx.companyId, data.period), unread: unreadCount(db, ctx.companyId, ctx.userId) };
    },
  },
  'GET /dashboard/series': {
    permission: 'dashboard.view',
    noAudit: true,
    handler: ({ db, ctx, query }) => {
      const p = periodOf(query);
      const period = resolvePeriod(p.key, todayISO(), p.from, p.to);
      const g = query.get('granularity');
      const granularity = g === 'day' || g === 'week' || g === 'month' ? g : undefined;
      return { period, series: financialSeries(db, ctx.companyId, period.from, period.to, granularity) };
    },
  },
  'GET /analytics': {
    permission: 'analytics.view',
    handler: ({ db, ctx, query }) => {
      const p = periodOf(query);
      return businessAnalytics(db, ctx.companyId, p.key, p.from, p.to);
    },
  },

  /* ───────────── Accounting ───────────── */
  'GET /accounts': {
    permission: 'accounting.view',
    handler: ({ db, ctx, query }) => ({
      asOf: q.str(query, 'asOf', todayISO()),
      accounts: chartOfAccounts(db, ctx.companyId, q.str(query, 'asOf', todayISO())),
    }),
  },
  'POST /accounts': {
    permission: 'accounting.manage',
    handler: ({ db, ctx, body }) => {
      const code = b.str(body.code);
      const name = b.str(body.name);
      if (!code || !name) throw badRequest('Hisob kodi va nomi kerak', 'NAME_REQUIRED');
      if (db.prepare('SELECT id FROM accounts WHERE company_id=? AND code=?').get(ctx.companyId, code)) {
        throw badRequest(`“${code}” hisob allaqachon mavjud`, 'DUPLICATE_CODE');
      }
      const type = b.str(body.type, 'expense');
      const id = newId('acc');
      db.prepare(
        `INSERT INTO accounts (id, company_id, code, name, type, subtype, cf_category, normal_side, is_active, is_system)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0)`,
      ).run(
        id, ctx.companyId, code, name, type, b.str(body.subtype) || null, b.str(body.cfCategory) || null,
        type === 'asset' || type === 'expense' ? 'debit' : 'credit',
      );
      return db.prepare('SELECT * FROM accounts WHERE id=?').get(id);
    },
  },
  'GET /journal': {
    permission: 'accounting.view',
    handler: ({ db, ctx, query }) => ({
      entries: listJournal(db, ctx.companyId, {
        from: query.get('from') || undefined,
        to: query.get('to') || undefined,
        accountId: query.get('accountId') || undefined,
        sourceType: query.get('sourceType') || undefined,
        search: query.get('q') || undefined,
        status: query.get('status') || undefined,
        limit: Number(query.get('limit')) || 200,
      }),
    }),
  },
  'GET /journal/:id': {
    permission: 'accounting.view',
    handler: ({ db, ctx, params }) => {
      const entry = journalEntry(db, ctx.companyId, params.id);
      if (!entry) throw notFound('Provodka topilmadi');
      return entry;
    },
  },
  'POST /journal': {
    permission: 'accounting.manage',
    handler: ({ db, ctx, body }) => {
      const lines = Array.isArray(body.lines) ? body.lines : [];
      const entry = postEntry(db, ctx.companyId, {
        date: b.str(body.date, todayISO()),
        description: b.str(body.description, 'Qo‘lda kiritilgan provodka'),
        sourceType: 'manual',
        createdBy: ctx.userId,
        lines: lines.map((l: Record<string, unknown>) => ({
          accountId: b.str(l.accountId) || undefined,
          accountCode: b.str(l.accountCode) || undefined,
          debit: b.num(l.debit),
          credit: b.num(l.credit),
          memo: b.str(l.memo) || undefined,
          counterpartyType: b.str(l.counterpartyType) || undefined,
          counterpartyId: b.str(l.counterpartyId) || undefined,
          projectId: b.str(l.projectId) || undefined,
        })),
      });
      return entry;
    },
  },
  'POST /journal/:id/reverse': {
    permission: 'accounting.manage',
    handler: ({ db, ctx, params, body }) => reverseEntry(db, ctx.companyId, params.id, { reason: b.str(body.reason, 'Teskari provodka') }),
  },
  'GET /periods': {
    permission: 'accounting.view',
    handler: ({ db, ctx }) => ({ periods: listPeriods(db, ctx.companyId), totals: ledgerTotals(db, ctx.companyId, todayISO()) }),
  },
  'POST /periods/:id/close': {
    permission: 'accounting.close',
    handler: ({ db, ctx, params }) => closePeriod(db, ctx.companyId, params.id, ctx.userId),
  },
  'POST /periods/:id/reopen': {
    permission: 'accounting.close',
    handler: ({ db, ctx, params }) => {
      reopenPeriod(db, ctx.companyId, params.id, ctx.userId);
      return { reopened: true };
    },
  },

  /* ───────────── Reports & exports ───────────── */
  'GET /reports': {
    permission: 'reports.view',
    handler: ({ query }) => ({ reports: REPORT_LIST, defaultRange: { from: query.get('from') ?? '', to: query.get('to') ?? '' } }),
  },
  'GET /reports/:name': {
    permission: 'reports.view',
    handler: ({ db, ctx, params, query }) =>
      buildReport(db, ctx.companyId, params.name, {
        from: query.get('from') || undefined,
        to: query.get('to') || undefined,
        asOf: query.get('asOf') || undefined,
        accountId: query.get('accountId') || undefined,
        type: query.get('type') || undefined,
        status: query.get('status') || undefined,
        search: query.get('q') || undefined,
        warehouseId: query.get('warehouseId') || undefined,
        productId: query.get('productId') || undefined,
      }),
  },
  'GET /export/:name': {
    permission: 'reports.view',
    handler: async ({ db, info, params, query }) => {
      const format = (query.get('format') || 'xlsx').toLowerCase();
      const report = buildReport(db, info.company.id, params.name, {
        from: query.get('from') || undefined,
        to: query.get('to') || undefined,
        asOf: query.get('asOf') || undefined,
        accountId: query.get('accountId') || undefined,
        type: query.get('type') || undefined,
        status: query.get('status') || undefined,
        search: query.get('q') || undefined,
        warehouseId: query.get('warehouseId') || undefined,
        productId: query.get('productId') || undefined,
      });
      const slug = `${params.name}-${todayISO()}`;
      const file = encodeURIComponent(`${report.title} ${todayISO()}`);
      if (format === 'csv') {
        return new NextResponse(new Uint8Array(toCsv(report, info.company.name)), {
          headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${slug}.csv"; filename*=UTF-8''${file}.csv` },
        });
      }
      if (format === 'pdf') {
        return new NextResponse(new Uint8Array(toPdf(report, info.company.name)), {
          headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${slug}.pdf"; filename*=UTF-8''${file}.pdf` },
        });
      }
      return new NextResponse(new Uint8Array(await toXlsx(report, info.company.name)), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${slug}.xlsx"; filename*=UTF-8''${file}.xlsx`,
        },
      });
    },
  },

  /* ───────────── AI CFO ───────────── */
  'GET /ai/status': {
    permission: 'ai.use',
    handler: ({ db, ctx, query }) => {
      const p = periodOf(query);
      const period = resolvePeriod(p.key, todayISO(), p.from, p.to);
      return {
        provider: { ...aiProviderStatus(), gemini: geminiStatus() },
        suggestions: SUGGESTED_QUESTIONS,
        insights: dashboardInsights(db, ctx.companyId, period),
        period,
        allowance: aiAllowance(db, ctx.companyId),
      };
    },
  },
  'GET /ai/usage': {
    permission: 'ai.use',
    handler: ({ db, ctx }) => aiAllowance(db, ctx.companyId),
  },
  'POST /ai/ask': {
    permission: 'ai.use',
    handler: async ({ db, info, ctx, body }) => {
      const question = requireQuestion(body);
      const conversationId = b.str(body.conversationId) || undefined;
      const response = await askCfo({
        db,
        companyId: ctx.companyId,
        companyName: info.company.name,
        permissions: info.permissions,
        role: info.role,
        question,
        history: conversationHistory(db, ctx.companyId, ctx.userId, conversationId),
        periodKey: b.str(body.periodKey) || undefined,
      });
      const savedId = persistExchange(db, {
        companyId: ctx.companyId,
        userId: ctx.userId,
        conversationId,
        question,
        answer: response.answer,
        isVoice: Boolean(body.isVoice),
        meta: { mode: response.mode, model: response.model, intent: response.intent, tools: response.toolCalls.map((t) => t.name) },
      });
      return { ...response, conversationId: savedId };
    },
  },
  /** Server-sent events: `tool`, `delta`, `done` / `error`. */
  'POST /ai/stream': {
    permission: 'ai.use',
    handler: async ({ db, info, ctx, body, req }) => {
      const question = requireQuestion(body);
      const conversationId = b.str(body.conversationId) || undefined;
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (event: string, data: unknown) => {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          };
          try {
            const response = await askCfo({
              db,
              companyId: ctx.companyId,
              companyName: info.company.name,
              permissions: info.permissions,
              role: info.role,
              question,
              history: conversationHistory(db, ctx.companyId, ctx.userId, conversationId),
              periodKey: b.str(body.periodKey) || undefined,
              onDelta: (text) => send('delta', { text }),
              onTool: (call) => send('tool', call),
              signal: req.signal,
            });
            const savedId = persistExchange(db, {
              companyId: ctx.companyId,
              userId: ctx.userId,
              conversationId,
              question,
              answer: response.answer,
              isVoice: Boolean(body.isVoice),
              meta: { mode: response.mode, model: response.model, intent: response.intent, tools: response.toolCalls.map((t) => t.name) },
            });
            send('done', { ...response, conversationId: savedId });
          } catch (err) {
            if (!req.signal.aborted) {
              send('error', { message: err instanceof Error ? err.message : 'AI javobida xatolik' });
            }
          } finally {
            controller.close();
          }
        },
      });
      return new NextResponse(stream, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
      });
    },
  },
  'POST /ai/transcribe': {
    permission: 'ai.use',
    handler: async ({ body, req }) => {
      const cfg = requireGemini();
      const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64 : '';
      if (!audioBase64) throw badRequest('Audio yuborilmadi', 'AUDIO_REQUIRED');
      if (audioBase64.length > 14_000_000) throw badRequest('Audio hajmi juda katta (10 MB gacha)', 'AUDIO_TOO_LARGE');
      try {
        const text = await transcribeAudio(cfg, { audioBase64, mimeType: b.str(body.mimeType), language: b.str(body.language) || undefined }, { signal: req.signal });
        return { text };
      } catch (err) {
        throw aiProviderError(err);
      }
    },
  },
  'POST /ai/tts': {
    permission: 'ai.use',
    handler: async ({ body, req }) => {
      const cfg = requireGemini();
      const text = b.str(body.text);
      if (!text) throw badRequest('Matn kerak', 'TEXT_REQUIRED');
      try {
        return await synthesizeSpeech(cfg, { text, voice: b.str(body.voice) || undefined }, { signal: req.signal });
      } catch (err) {
        throw aiProviderError(err);
      }
    },
  },
  'GET /ai/conversations': {
    permission: 'ai.use',
    handler: ({ db, ctx }) =>
      db
        .prepare('SELECT * FROM ai_conversations WHERE company_id=? AND user_id=? ORDER BY updated_at DESC LIMIT 30')
        .all(ctx.companyId, ctx.userId),
  },
  'GET /ai/conversations/:id': {
    permission: 'ai.use',
    handler: ({ db, ctx, params }) => {
      const conversation = db
        .prepare('SELECT * FROM ai_conversations WHERE id=? AND company_id=? AND user_id=?')
        .get(params.id, ctx.companyId, ctx.userId);
      if (!conversation) throw notFound('Suhbat topilmadi');
      const messages = db.prepare('SELECT * FROM ai_messages WHERE conversation_id=? ORDER BY created_at').all(params.id);
      return { conversation, messages };
    },
  },
  'DELETE /ai/conversations/:id': {
    permission: 'ai.use',
    handler: ({ db, ctx, params }) => {
      const res = db.prepare('DELETE FROM ai_conversations WHERE id=? AND company_id=? AND user_id=?').run(params.id, ctx.companyId, ctx.userId);
      if (res.changes === 0) throw notFound('Suhbat topilmadi');
      return { ok: true };
    },
  },

  /* ───────────── Notifications ───────────── */
  'GET /notifications': {
    permission: 'notifications.view',
    noAudit: true,
    handler: ({ db, ctx, query }) => {
      scanNotifications(db, ctx.companyId);
      const filter = query.get('filter') === 'unread' ? 'unread' : 'all';
      return {
        items: listNotifications(db, ctx.companyId, ctx.userId, { filter, type: query.get('type') || undefined, limit: 200 }),
        unread: unreadCount(db, ctx.companyId, ctx.userId),
        settings: getNotificationSettings(db, ctx.companyId, ctx.userId),
      };
    },
  },
  'POST /notifications/read': {
    permission: 'notifications.view',
    noAudit: true,
    handler: ({ db, ctx, body }) => {
      if (body.all) markAllRead(db, ctx.companyId, ctx.userId);
      else if (body.id) markRead(db, ctx.companyId, ctx.userId, b.str(body.id));
      return { unread: unreadCount(db, ctx.companyId, ctx.userId) };
    },
  },
  'PUT /notifications/settings': {
    permission: 'notifications.view',
    noAudit: true,
    handler: ({ db, ctx, body }) => {
      const settings = Array.isArray(body.settings) ? body.settings : [];
      updateNotificationSettings(
        db, ctx.companyId, ctx.userId,
        settings.map((s: Record<string, unknown>) => ({ type: b.str(s.type), enabled: b.bool(s.enabled, true) })),
      );
      return getNotificationSettings(db, ctx.companyId, ctx.userId);
    },
  },

  /* ───────────── Settings & users ───────────── */
  'GET /settings': {
    permission: 'settings.view',
    handler: ({ db, info }) => ({ company: getCompany(db, info.company.id), settings: allSettings(db, info.company.id) }),
  },
  'PUT /settings': {
    permission: 'settings.manage',
    handler: ({ db, info, body }) => {
      const settings = (body.settings ?? {}) as Record<string, unknown>;
      const allowed = ['approval_threshold_payment', 'approval_threshold_purchase', 'labor_hour_rate', 'default_cash_account', 'invoice_due_days', 'company_prefix'];
      for (const [key, value] of Object.entries(settings)) {
        if (!allowed.includes(key)) continue;
        setSetting(db, info.company.id, key, value === null ? null : String(value));
      }
      if (body.company && typeof body.company === 'object') {
        const c = body.company as Record<string, unknown>;
        db.prepare(
          `UPDATE companies SET name = COALESCE(?, name), legal_form = COALESCE(?, legal_form), stir = ?, address = ?, phone = ?, email = ?,
             director = ?, chief_accountant = ?, business_type = ?, updated_at = ? WHERE id = ?`,
        ).run(
          b.str(c.name) || null, b.str(c.legalForm) || null, b.str(c.stir) || null, b.str(c.address) || null, b.str(c.phone) || null,
          b.str(c.email) || null, b.str(c.director) || null, b.str(c.chiefAccountant) || null, b.str(c.businessType) || null,
          nowISO(), info.company.id,
        );
      }
      return { company: getCompany(db, info.company.id), settings: allSettings(db, info.company.id) };
    },
  },
  'GET /users': {
    permission: 'settings.view',
    handler: ({ db, info }) => listUsers(db, info.company.id),
  },
  'POST /users': {
    permission: 'users.manage',
    handler: async ({ db, info, body }) => {
      const email = b.str(body.email).toLowerCase();
      const role = b.str(body.role, 'employee');
      if (!email) throw badRequest('Email kerak', 'EMAIL_REQUIRED');
      if (!isRole(role)) throw badRequest('Rol noto‘g‘ri', 'INVALID_ROLE');
      if (role === 'super_admin' && info.role !== 'super_admin') {
        throw forbidden('Super admin rolini faqat tizim administratori berishi mumkin', 'FORBIDDEN');
      }
      const limit = canAddUser(db, info.company.id);
      if (!limit.allowed) throw forbidden(limit.message ?? 'Foydalanuvchi limiti tugagan', 'USER_LIMIT');

      const { hashPassword } = await import('@/lib/auth/password');
      const now = nowISO();
      let user = db.prepare('SELECT id FROM users WHERE lower(email)=?').get(email) as { id: string } | undefined;
      if (!user) {
        const password = b.str(body.password, 'Balans2026!');
        const weak = validatePasswordStrength(password);
        if (weak) throw badRequest(weak, 'WEAK_PASSWORD');
        const id = newId('usr');
        // an account created by an administrator counts as verified
        db.prepare('INSERT INTO users (id, email, password_hash, full_name, phone, is_active, is_demo, email_verified_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?, ?)').run(
          id, email, hashPassword(password), b.str(body.fullName, email), b.str(body.phone) || null, now, now, now,
        );
        user = { id };
      }
      if (db.prepare('SELECT id FROM memberships WHERE user_id=? AND company_id=?').get(user.id, info.company.id)) {
        throw badRequest('Foydalanuvchi allaqachon qo‘shilgan', 'ALREADY_MEMBER');
      }
      db.prepare('INSERT INTO memberships (id, user_id, company_id, role, branch_id, department_id, job_title, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)').run(
        newId('mem'), user.id, info.company.id, role, b.str(body.branchId) || null, b.str(body.departmentId) || null, b.str(body.jobTitle) || null, now,
      );
      return listUsers(db, info.company.id);
    },
  },
  'PATCH /users/:id': {
    permission: 'users.manage',
    handler: ({ db, info, params, body }) => {
      const target = params.id;
      const membership = db
        .prepare('SELECT id, role FROM memberships WHERE user_id=? AND company_id=?')
        .get(target, info.company.id) as { id: string; role: string } | undefined;
      if (!membership) throw notFound('Foydalanuvchi topilmadi');
      const otherAdmins = () =>
        (db
          .prepare("SELECT COUNT(*) AS c FROM memberships WHERE company_id=? AND is_active=1 AND role IN ('director','super_admin') AND user_id<>?")
          .get(info.company.id, target) as { c: number }).c;
      const isAdminRole = (r: string) => r === 'director' || r === 'super_admin';

      if (body.role !== undefined) {
        const role = b.str(body.role);
        if (!isRole(role)) throw badRequest('Rol noto‘g‘ri', 'INVALID_ROLE');
        if ((role === 'super_admin' || membership.role === 'super_admin') && info.role !== 'super_admin') {
          throw forbidden('Super admin rolini faqat tizim administratori o‘zgartirishi mumkin', 'FORBIDDEN');
        }
        if (target === info.user.id && role !== info.role) throw badRequest('O‘z rolingizni o‘zgartira olmaysiz', 'SELF_ROLE');
        if (role !== membership.role && isAdminRole(membership.role) && otherAdmins() === 0) {
          throw badRequest('Kompaniyada kamida bitta direktor qolishi kerak', 'LAST_ADMIN');
        }
        db.prepare('UPDATE memberships SET role=? WHERE id=?').run(role, membership.id);
      }
      if (body.isActive !== undefined) {
        const active = b.bool(body.isActive) ? 1 : 0;
        if (target === info.user.id && !active) throw badRequest('O‘z hisobingizni faolsizlantira olmaysiz', 'SELF_DEACTIVATE');
        if (!active && isAdminRole(membership.role) && otherAdmins() === 0) {
          throw badRequest('Kompaniyada kamida bitta direktor qolishi kerak', 'LAST_ADMIN');
        }
        db.prepare('UPDATE memberships SET is_active=? WHERE id=?').run(active, membership.id);
      }
      if (body.branchId !== undefined) db.prepare('UPDATE memberships SET branch_id=? WHERE id=?').run(b.str(body.branchId) || null, membership.id);
      if (body.departmentId !== undefined) db.prepare('UPDATE memberships SET department_id=? WHERE id=?').run(b.str(body.departmentId) || null, membership.id);
      if (body.jobTitle !== undefined) db.prepare('UPDATE memberships SET job_title=? WHERE id=?').run(b.str(body.jobTitle) || null, membership.id);
      return listUsers(db, info.company.id);
    },
  },
  'GET /audit': {
    permission: 'settings.view',
    handler: ({ db, info, query }) => listAuditLogs(db, info.company.id, Number(query.get('limit')) || 150),
  },

  /* ───────────── Helpers used by forms ───────────── */
  'GET /lookup/accounts': {
    permission: 'accounting.view',
    handler: ({ db, ctx }) =>
      db.prepare("SELECT id, code, name, type, subtype FROM accounts WHERE company_id=? AND is_active=1 ORDER BY code").all(ctx.companyId),
  },
  'GET /lookup/next-number': {
    noAudit: true,
    handler: ({ db, ctx, query }) => {
      const type = q.str(query, 'type', 'journal');
      const row = db.prepare('SELECT prefix, next_number, padding FROM numbering WHERE company_id=? AND doc_type=?').get(ctx.companyId, type) as
        | { prefix: string; next_number: number; padding: number }
        | undefined;
      if (!row) return { number: null };
      return { number: `${row.prefix}-${String(row.next_number).padStart(row.padding, '0')}` };
    },
  },
};

