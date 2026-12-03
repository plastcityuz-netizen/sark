/** Documents — contracts, acts, letters and other company records. */
import Link from 'next/link';
import type { Metadata } from 'next';
import { FilePlus2, Paperclip, Search } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { listDocuments } from '@/server/queries';
import { listCustomers, listSuppliers } from '@/lib/services/catalog';
import { DOCUMENT_CATEGORY_LABELS, DOCUMENT_STATUS_LABELS } from '@/lib/labels';
import { dateUz, STATUS_TONE } from '@/lib/format';
import { param } from '@/lib/period';
import { todayISO } from '@/lib/core/dates';
import { Badge, Card, PageHeader } from '@/components/ui/primitives';
import { DataTable } from '@/components/ui/data-table';
import { DocumentEditor, type PartyOption } from '@/components/app/admin-forms';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Hujjatlar' };

type DocRow = ReturnType<typeof listDocuments>[number];

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['documents.view'])) return <AccessDenied permission="documents.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const category = param(sp, 'category');
  const status = param(sp, 'status');
  const search = param(sp, 'q');
  const canManage = info.permissions.includes('documents.manage');

  const docs = listDocuments(db, companyId, { category: category || undefined, status: status || undefined, search: search || undefined });
  const parties: PartyOption[] = [
    ...listCustomers(db, companyId).map((c) => ({ value: `customer:${c.id}`, label: `Mijoz: ${c.name}` })),
    ...listSuppliers(db, companyId).map((s) => ({ value: `supplier:${s.id}`, label: `Ta’minotchi: ${s.name}` })),
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Hujjatlar"
        subtitle="Shartnomalar, dalolatnomalar, xatlar va ularning versiyalari"
        actions={
          canManage ? (
            <DocumentEditor
              trigger={<span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-medium text-on-brand shadow-sm hover:bg-brand-hover"><FilePlus2 className="h-3.5 w-3.5" /> Yangi hujjat</span>}
              categories={Object.entries(DOCUMENT_CATEGORY_LABELS).map(([value, label]) => ({ value, label }))}
              statuses={Object.entries(DOCUMENT_STATUS_LABELS).map(([value, label]) => ({ value, label }))}
              parties={parties}
              today={todayISO()}
            />
          ) : undefined
        }
      />

      <Card className="p-4">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <label className="block min-w-56 flex-1">
            <span className="mb-1 block text-[11px] text-fg-muted">Qidirish</span>
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-fg-subtle" />
              <input type="search" name="q" defaultValue={search} placeholder="Nomi, raqami yoki teglari" className="h-9 w-full rounded-lg border border-border bg-surface pr-2.5 pl-8 text-xs" />
            </div>
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-fg-muted">Toifa</span>
            <select name="category" defaultValue={category} className="h-9 rounded-lg border border-border bg-surface px-2.5 text-xs">
              <option value="">Barchasi</option>
              {Object.entries(DOCUMENT_CATEGORY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-fg-muted">Holat</span>
            <select name="status" defaultValue={status} className="h-9 rounded-lg border border-border bg-surface px-2.5 text-xs">
              <option value="">Barchasi</option>
              {Object.entries(DOCUMENT_STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <button type="submit" className="h-9 rounded-lg bg-brand px-3.5 text-xs font-medium text-on-brand hover:bg-brand-hover">Ko‘rsatish</button>
          {(category || status || search) && <Link href="/documents" className="h-9 px-2 leading-9 text-xs text-fg-muted hover:text-fg">Tozalash</Link>}
        </form>
      </Card>

      <Card>
        <DataTable
          columns={[
            { key: 'number', header: 'Raqam', render: (d: DocRow) => <span className="tabular text-fg-muted">{d.number}</span> },
            {
              key: 'title',
              header: 'Hujjat',
              render: (d: DocRow) => (
                <div>
                  <Link href={`/documents/${d.id}`} className="font-medium text-brand hover:underline">{d.title}</Link>
                  <div className="text-[11px] text-fg-subtle">
                    {d.counterparty_name ?? 'Kompaniya ichki hujjati'}
                    {d.tags ? ` · ${d.tags}` : ''}
                  </div>
                </div>
              ),
            },
            { key: 'category', header: 'Toifa', render: (d: DocRow) => DOCUMENT_CATEGORY_LABELS[d.category] ?? d.category },
            { key: 'doc_date', header: 'Sana', render: (d: DocRow) => dateUz(d.doc_date) },
            { key: 'status', header: 'Holat', render: (d: DocRow) => <Badge tone={STATUS_TONE[d.status] ?? 'neutral'}>{DOCUMENT_STATUS_LABELS[d.status] ?? d.status}</Badge> },
            { key: 'att', header: 'Fayllar', align: 'right', hideOnMobile: true, render: (d: DocRow) => <span className="inline-flex items-center gap-1 tabular text-fg-muted"><Paperclip className="h-3 w-3" />{d.attachment_count}</span> },
            { key: 'by', header: 'Muallif', hideOnMobile: true, render: (d: DocRow) => <span className="text-fg-muted">{d.created_by_name ?? '—'}</span> },
          ]}
          rows={docs}
          rowKey={(d) => d.id}
          empty="Hujjatlar topilmadi"
          emptyDescription={canManage ? 'Yangi hujjat yarating yoki filtrlarni o‘zgartiring.' : 'Hozircha hujjatlar yo‘q.'}
        />
      </Card>
    </div>
  );
}
