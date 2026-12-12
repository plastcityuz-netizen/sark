/** Order detail with lines, linked invoices and status actions. */
import Link from 'next/link';
import { ArrowLeft, Ban, CheckCircle2, FilePlus2 } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { RecordNotFound } from '@/components/app/record-not-found';
import { getOrder } from '@/lib/services/orders';
import { ORDER_STATUS_LABELS, INVOICE_STATUS_LABELS } from '@/lib/labels';
import { dateUz, money, STATUS_TONE } from '@/lib/format';
import { Badge, Card, CardHeader, KeyValue } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { ActionButton } from '@/components/ui/controls';
import { OrderDelivery } from '@/components/app/order-delivery';
import { getDelivery } from '@/lib/services/delivery';

export const dynamic = 'force-dynamic';

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['sales.view', 'purchases.view'])) return <AccessDenied permission="sales.view / purchases.view" />;
  const db = getDb();
  let order;
  try {
    order = getOrder(db, info.company.id, id);
  } catch {
    return <RecordNotFound title="Buyurtma topilmadi" backHref="/orders" />;
  }
  const managePermission = order.type === 'purchase' ? 'purchases.manage' : 'sales.manage';
  const canManage = info.permissions.includes(managePermission);
  const canDelivery = canManage || info.permissions.includes('delivery.manage');
  const canEvidence = canManage || info.permissions.includes('evidence.manage');
  const canVerify = info.permissions.includes('evidence.verify');
  const canSeeDelivery = info.permissions.includes('delivery.view') || info.permissions.includes(order.type === 'purchase' ? 'purchases.view' : 'sales.view');
  const delivery = canSeeDelivery ? getDelivery(db, info.company.id, order.id) : null;
  const drivers = db
    .prepare("SELECT id, full_name, phone FROM employees WHERE company_id=? AND status='active' ORDER BY full_name")
    .all(info.company.id) as Array<{ id: string; full_name: string; phone: string | null }>;
  const lines = order.lines as Array<{ id: string; product_name: string; sku: string; unit: string; qty: number; price: number; qty_invoiced: number; total: number }>;
  const invoices = order.invoices as Array<{ id: string; number: string; date: string; total: number; status: string }>;
  const invoiceBody = {
    type: order.type,
    counterpartyId: order.counterparty_id,
    orderId: order.id,
    date: new Date().toISOString().slice(0, 10),
    lines: lines.filter((l) => l.qty - l.qty_invoiced > 0).map((l) => ({ productId: (l as unknown as { product_id: string }).product_id, qty: l.qty - l.qty_invoiced, price: l.price })),
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href={`/orders?type=${order.type}`} className="btn-secondary rounded-full p-2 text-fg-muted transition" aria-label="Orqaga"><ArrowLeft className="h-4 w-4" /></Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold text-fg">{order.number}</h1>
              <Badge tone={STATUS_TONE[order.status] ?? 'neutral'}>{ORDER_STATUS_LABELS[order.status] ?? order.status}</Badge>
            </div>
            <p className="text-xs text-fg-muted">{order.counterparty_name ?? '—'} · {dateUz(order.date)}</p>
          </div>
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            {order.status === 'draft' && <ActionButton endpoint={`/orders/${order.id}/status`} body={{ status: 'confirmed' }} label="Tasdiqlash" variant="primary" icon={<CheckCircle2 className="h-3.5 w-3.5" />} successMessage="Buyurtma tasdiqlandi" />}
            {(order.status === 'confirmed' || order.status === 'partially_invoiced') && invoiceBody.lines.length > 0 && (
              <ActionButton endpoint="/invoices" body={invoiceBody} label="Hisob-faktura chiqarish" variant="primary" icon={<FilePlus2 className="h-3.5 w-3.5" />} confirm="Buyurtma bo‘yicha hisob-faktura chiqarilsinmi?" successMessage="Hisob-faktura yaratildi" />
            )}
            {order.status !== 'cancelled' && order.status !== 'invoiced' && invoices.length === 0 && (
              <ActionButton endpoint={`/orders/${order.id}/status`} body={{ status: 'cancelled' }} label="Bekor qilish" variant="danger" icon={<Ban className="h-3.5 w-3.5" />} confirm="Buyurtma bekor qilinsinmi?" successMessage="Buyurtma bekor qilindi" />
            )}
          </div>
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Buyurtma qatorlari" subtitle={`${lines.length} ta`} />
          <DataTable
            columns={[
              { key: 'name', header: 'Mahsulot', render: (l) => <div><div className="font-medium text-fg">{l.product_name}</div><div className="text-[11px] text-fg-subtle">{l.sku}</div></div> },
              { key: 'qty', header: 'Miqdor', align: 'right', render: (l) => <span className="tabular">{l.qty} {l.unit}</span> },
              { key: 'inv', header: 'Hisob-fakturalangan', align: 'right', render: (l) => <span className="tabular text-fg-muted">{l.qty_invoiced}</span> },
              { key: 'price', header: 'Narx', align: 'right', render: (l) => <span className="tabular">{money(l.price)}</span> },
              { key: 'total', header: 'Jami', align: 'right', render: (l) => <span className="tabular font-medium">{money(l.total)}</span> },
            ]}
            rows={lines}
            rowKey={(l) => l.id}
          />
        </Card>
        <div className="space-y-4">
          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-fg">Ma’lumotlar</h2>
            <KeyValue items={[{ label: 'Sana', value: dateUz(order.date) }, { label: 'Yetkazib berish', value: dateUz(order.delivery_date) }, { label: 'Jami', value: money(order.total) }, { label: 'QQS', value: money(order.tax_total) }, { label: 'Izoh', value: order.notes ?? '—' }]} />
          </Card>
          <Card>
            <CardHeader title="Hisob-fakturalar" subtitle={`${invoices.length} ta`} />
            <div className="divide-y divide-border">
              {invoices.map((inv) => (
                <Link key={inv.id} href={`/invoices/${inv.id}`} className="flex items-center justify-between px-4 py-2.5 hover:bg-surface-2">
                  <div>
                    <div className="text-xs font-medium text-brand">{inv.number}</div>
                    <div className="text-[11px] text-fg-muted">{dateUz(inv.date)}</div>
                  </div>
                  <div className="text-right">
                    <div className="tabular text-xs font-semibold text-fg">{money(inv.total)}</div>
                    <Badge tone={STATUS_TONE[inv.status] ?? 'neutral'}>{INVOICE_STATUS_LABELS[inv.status] ?? inv.status}</Badge>
                  </div>
                </Link>
              ))}
              {!invoices.length && <p className="px-4 py-6 text-center text-xs text-fg-muted">Hisob-faktura chiqarilmagan.</p>}
            </div>
          </Card>
        </div>
      </div>
      {delivery && (
        <OrderDelivery
          orderId={order.id}
          initial={delivery}
          drivers={drivers}
          canManage={canDelivery}
          canManageEvidence={canEvidence}
          canVerify={canVerify}
          actor={{ userId: info.user.id, role: info.role, permissions: info.permissions }}
          companyName={info.company.name}
        />
      )}
    </div>
  );
}
