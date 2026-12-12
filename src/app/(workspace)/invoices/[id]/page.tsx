/**
 * Invoice detail: header, lines, VAT, payments and actions (post, void, return).
 */
import Link from 'next/link';
import { ArrowLeft, Ban, CheckCircle2, Printer, RotateCcw } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { RecordNotFound } from '@/components/app/record-not-found';
import { getInvoice } from '@/lib/services/invoices';
import { INVOICE_STATUS_LABELS, INVOICE_TYPE_LABELS, PAYMENT_METHOD_LABELS } from '@/lib/labels';
import { dateUz, money, STATUS_TONE } from '@/lib/format';
import { Badge, Card, CardHeader, KeyValue, Stat } from '@/components/ui/primitives';
import { DataTable, DetailGrid } from '@/components/ui/data-table';
import { ActionButton } from '@/components/ui/controls';

export const dynamic = 'force-dynamic';

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['sales.view', 'purchases.view'])) return <AccessDenied permission="sales.view / purchases.view" />;
  const db = getDb();
  let inv;
  try {
    inv = getInvoice(db, info.company.id, id);
  } catch {
    return <RecordNotFound title="Hisob-faktura topilmadi" backHref="/invoices" />;
  }
  const canManage = info.permissions.includes(inv.type === 'purchase' ? 'purchases.manage' : 'sales.manage');
  const isSales = inv.type === 'sales';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href={`/invoices?type=${inv.type}`} className="btn-secondary rounded-full p-2 text-fg-muted transition" aria-label="Orqaga">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold text-fg">{inv.number}</h1>
              <Badge tone={STATUS_TONE[inv.status] ?? 'neutral'}>{INVOICE_STATUS_LABELS[inv.status] ?? inv.status}</Badge>
              {inv.is_overdue && <Badge tone="danger">Muddati o‘tgan</Badge>}
            </div>
            <p className="text-xs text-fg-muted">
              {INVOICE_TYPE_LABELS[inv.type] ?? inv.type} · {dateUz(inv.date)}
            </p>
          </div>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <a href={`/api/export/invoices?format=pdf&search=${encodeURIComponent(inv.number)}`} className="btn-secondary inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-fg transition">
            <Printer className="h-3.5 w-3.5" /> Chop etish
          </a>
          {canManage && inv.status === 'draft' && <ActionButton endpoint={`/invoices/${inv.id}/post`} label="Provodka qilish" variant="primary" icon={<CheckCircle2 className="h-3.5 w-3.5" />} successMessage="Hisob-faktura provodka qilindi" />}
          {canManage && inv.status !== 'void' && inv.paid_amount === 0 && (
            <ActionButton endpoint={`/invoices/${inv.id}/void`} body={{ reason: 'Bekor qilindi' }} label="Bekor qilish" variant="danger" icon={<Ban className="h-3.5 w-3.5" />} confirm="Hisob-faktura bekor qilinsinmi? Provodka va ombor harakati teskari qaytariladi." successMessage="Hisob-faktura bekor qilindi" />
          )}
          {canManage && isSales && (inv.status === 'posted' || inv.status === 'partial' || inv.status === 'paid') && (
            <ActionButton
              endpoint={`/invoices/${inv.id}/return`}
              body={{ lines: inv.lines.map((l) => ({ invoiceLineId: l.id, qty: Math.max(0, l.qty - l.qty_returned) })).filter((l) => l.qty > 0) }}
              label="Qaytarish"
              icon={<RotateCcw className="h-3.5 w-3.5" />}
              confirm="Barcha qatorlar bo‘yicha qaytarish hujjati tuzilsinmi?"
              successMessage="Qaytarish hujjati yaratildi"
            />
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-3"><Stat label="Jami" value={money(inv.total)} /></Card>
        <Card className="p-3"><Stat label="QQS" value={money(inv.tax_total)} /></Card>
        <Card className="p-3"><Stat label="To‘langan" value={money(inv.paid_amount)} tone="success" /></Card>
        <Card className="p-3"><Stat label="Qarz" value={money(inv.outstanding)} tone={inv.outstanding > 0.01 ? 'warning' : 'neutral'} /></Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Tovar va xizmatlar" subtitle={`${inv.lines.length} ta qator`} />
          <DataTable
            columns={[
              { key: 'name', header: 'Nomi', render: (l) => <div><div className="font-medium text-fg">{l.product_name}</div><div className="text-[11px] text-fg-subtle">{l.sku}</div></div> },
              { key: 'qty', header: 'Miqdor', align: 'right', render: (l) => <span className="tabular">{l.qty}{l.qty_returned > 0 && <span className="ml-1 text-[11px] text-danger">(−{l.qty_returned} qaytgan)</span>}</span> },
              { key: 'price', header: 'Narx', align: 'right', render: (l) => <span className="tabular">{money(l.price)}</span> },
              { key: 'vat', header: 'QQS', align: 'right', hideOnMobile: true, render: (l) => <span className="tabular text-fg-muted">{money(l.tax_amount)}</span> },
              { key: 'total', header: 'Jami', align: 'right', render: (l) => <span className="tabular font-medium">{money(l.line_total)}</span> },
            ]}
            rows={inv.lines}
            rowKey={(l) => l.id}
            footer={
              <tr>
                <td colSpan={4} className="px-3 py-2 text-right text-xs text-fg-muted">Jami (QQS bilan)</td>
                <td className="tabular px-3 py-2 text-right text-sm text-fg">{money(inv.total)}</td>
              </tr>
            }
          />
        </Card>

        <div className="space-y-4">
          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-fg">Ma’lumotlar</h2>
            <KeyValue
              items={[
                { label: isSales ? 'Mijoz' : 'Ta’minotchi', value: inv.counterparty_name },
                { label: 'STIR', value: inv.counterparty_stir ?? '—' },
                { label: 'Sana', value: dateUz(inv.date) },
                { label: 'To‘lov muddati', value: dateUz(inv.due_date) },
                { label: 'Ombor', value: inv.warehouse_name ?? '—' },
                { label: 'Loyiha', value: inv.project_name ?? '—' },
                { label: 'Izoh', value: inv.notes ?? '—' },
              ]}
            />
          </Card>
          <Card>
            <CardHeader title="To‘lovlar" subtitle={`${inv.payments.length} ta`} />
            <div className="divide-y divide-border">
              {inv.payments.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-fg">{p.number} · {p.cash_account_name}</div>
                    <div className="text-[11px] text-fg-muted">
                      {dateUz(p.date)} · {PAYMENT_METHOD_LABELS[p.method ?? ''] ?? p.method ?? '—'}
                    </div>
                  </div>
                  <span className="tabular shrink-0 text-xs font-semibold text-success">{money(p.amount)}</span>
                </div>
              ))}
              {!inv.payments.length && <p className="px-4 py-6 text-center text-xs text-fg-muted">To‘lovlar hali yo‘q.</p>}
            </div>
          </Card>
        </div>
      </div>
      <DetailGrid items={[{ label: 'Yaratilgan', value: dateUz(inv.created_at) }, { label: 'Hujjat ID', value: inv.id }]} />
    </div>
  );
}
