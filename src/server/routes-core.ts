/**
 * Core routes: dashboard, analytics, accounting, reports, AI CFO, exports,
 * notifications and settings.
 */
import { NextResponse } from 'next/server';
import { newId } from '@/lib/core/ids';
import { nowISO, todayISO } from '@/lib/core/dates';
import { badRequest, notFound } from '@/lib/core/errors';
import { closePeriod, postEntry, reopenPeriod, reverseEntry } from '@/lib/accounting/engine';
import { dashboard, businessAnalytics, resolvePeriod } from '@/lib/services/analytics';
import { SUGGESTED_QUESTIONS, aiProviderStatus, analyze, dashboardInsights } from '@/lib/ai/engine';
import { enrichWithProvider } from '@/lib/ai/provider';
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
        provider: aiProviderStatus(),
        suggestions: SUGGESTED_QUESTIONS,
        insights: dashboardInsights(db, ctx.companyId, period),
        period,
      };
    },
  },
  'POST /ai/ask': {
    permission: 'ai.use',
    handler: async ({ db, ctx, body }) => {
      const question = b.str(body.question);
      if (!question) throw badRequest('Savolni kiriting', 'QUESTION_REQUIRED');
      if (question.length > 500) throw badRequest('Savol juda uzun', 'QUESTION_TOO_LONG');
      const periodKey = b.str(body.periodKey) || undefined;
      const base = analyze(db, ctx.companyId, question, { periodKey });
      const history = Array.isArray(body.history)
        ? body.history
            .filter((m: unknown): m is { role: string; content: string } => !!m && typeof m === 'object' && typeof (m as { content?: unknown }).content === 'string')
            .map((m) => ({ role: String((m as { role?: unknown }).role ?? 'user'), content: String((m as { content: string }).content).slice(0, 2000) }))
        : [];

      const provider = await enrichWithProvider(question, base, history);
      const response = {
        ...base,
        answer: provider.answer ?? base.answer,
        advice: provider.advice,
        mode: provider.answer ? ('provider' as const) : base.mode,
        providerNote: provider.note ?? base.providerNote,
      };

      // persist the exchange (best-effort)
      let conversationId = b.str(body.conversationId);
      try {
        const now = nowISO();
        if (!conversationId) {
          conversationId = newId('aic');
          db.prepare('INSERT INTO ai_conversations (id, company_id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
            conversationId, ctx.companyId, ctx.userId, question.slice(0, 80), now, now,
          );
        } else {
          db.prepare('UPDATE ai_conversations SET updated_at=? WHERE id=? AND company_id=? AND user_id=?').run(now, conversationId, ctx.companyId, ctx.userId);
        }
        const ins = db.prepare('INSERT INTO ai_messages (id, conversation_id, role, content, meta, is_voice, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        ins.run(newId('aim'), conversationId, 'user', question, null, body.isVoice ? 1 : 0, now);
        ins.run(newId('aim'), conversationId, 'assistant', response.answer, JSON.stringify({ intent: base.intent, mode: response.mode }), 0, now);
      } catch (err) {
        console.error('[ai] conversation log failed', err);
      }

      return { ...response, conversationId: conversationId || undefined };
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
      const { hashPassword } = await import('@/lib/auth/password');
      const now = nowISO();
      let user = db.prepare('SELECT id FROM users WHERE lower(email)=?').get(email) as { id: string } | undefined;
      if (!user) {
        const id = newId('usr');
        db.prepare('INSERT INTO users (id, email, password_hash, full_name, phone, is_active, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)').run(
          id, email, hashPassword(b.str(body.password, 'Balans2026!')), b.str(body.fullName, email), b.str(body.phone) || null, now, now,
        );
        user = { id };
      }
      if (db.prepare('SELECT id FROM memberships WHERE user_id=? AND company_id=?').get(user.id, info.company.id)) {
        throw badRequest('Foydalanuvchi allaqachon qo‘shilgan', 'ALREADY_MEMBER');
      }
      db.prepare('INSERT INTO memberships (id, user_id, company_id, role, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
        newId('mem'), user.id, info.company.id, role, now,
      );
      return listUsers(db, info.company.id);
    },
  },
  'PATCH /users/:id': {
    permission: 'users.manage',
    handler: ({ db, info, params, body }) => {
      if (body.role) db.prepare('UPDATE memberships SET role=? WHERE user_id=? AND company_id=?').run(b.str(body.role), params.id, info.company.id);
      if (body.isActive !== undefined) {
        db.prepare('UPDATE memberships SET is_active=? WHERE user_id=? AND company_id=?').run(b.bool(body.isActive) ? 1 : 0, params.id, info.company.id);
      }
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

