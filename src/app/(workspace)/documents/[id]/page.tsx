/** Document detail — content, attachments and version history. */
import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowLeft, Download, History } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { RecordNotFound } from '@/components/app/record-not-found';
import { getDocument } from '@/lib/services/documents';
import { DOCUMENT_CATEGORY_LABELS, DOCUMENT_STATUS_LABELS } from '@/lib/labels';
import { dateTimeUz, dateUz, STATUS_TONE } from '@/lib/format';
import { Badge, Card, CardHeader, PageHeader } from '@/components/ui/primitives';
import { DetailGrid } from '@/components/ui/data-table';
import { ActionButton } from '@/components/ui/controls';
import { DocumentContentForm } from '@/components/app/admin-forms';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Hujjat' };

type Attachment = { id: string; filename: string; mime_type: string; size: number; uploaded_at: string };
type Version = { id: string; version: number; note: string | null; created_at: string; author: string | null };

export default async function DocumentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['documents.view'])) return <AccessDenied permission="documents.view" />;
  const db = getDb();
  const companyId = info.company.id;
  if (!db.prepare('SELECT id FROM documents WHERE company_id=? AND id=?').get(companyId, id)) return <RecordNotFound title="Hujjat topilmadi" backHref="/documents" />;

  const doc = getDocument(db, companyId, id);
  const attachments = doc.attachments as Attachment[];
  const versions = doc.versions as Version[];
  const canManage = info.permissions.includes('documents.manage');

  return (
    <div className="space-y-4">
      <PageHeader
        title={doc.title}
        subtitle={`${doc.number} · ${DOCUMENT_CATEGORY_LABELS[doc.category] ?? doc.category}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/documents" className="btn-secondary inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-fg transition"><ArrowLeft className="h-3.5 w-3.5" /> Orqaga</Link>
            {canManage && Object.entries(DOCUMENT_STATUS_LABELS)
              .filter(([value]) => value !== doc.status)
              .map(([value, label]) => (
                <ActionButton key={value} endpoint={`/documents/${doc.id}`} method="PATCH" body={{ status: value }} label={label} size="sm" />
              ))}
          </div>
        }
      />

      <Card className="p-4">
        <DetailGrid
          items={[
            { label: 'Holat', value: <Badge tone={STATUS_TONE[doc.status] ?? 'neutral'}>{DOCUMENT_STATUS_LABELS[doc.status] ?? doc.status}</Badge> },
            { label: 'Sana', value: dateUz(doc.doc_date) },
            { label: 'Kontragent', value: doc.counterparty_name ?? '—' },
            { label: 'Muallif', value: doc.created_by_name ?? '—' },
            { label: 'Teglar', value: doc.tags || '—' },
            { label: 'Yaratilgan', value: dateTimeUz(doc.created_at) },
          ]}
        />
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Mazmuni" subtitle={canManage ? 'Matnni tahrirlash yangi versiya yaratadi' : undefined} />
          <div className="p-4">
            <DocumentContentForm id={doc.id} content={String(doc.content ?? '')} canManage={canManage} />
          </div>
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Fayllar" subtitle={`${attachments.length} ta biriktirma`} />
            <div className="divide-y divide-border">
              {attachments.length === 0 && <p className="px-4 py-6 text-center text-xs text-fg-subtle">Biriktirilgan fayl yo‘q</p>}
              {attachments.map((a) => (
                <a key={a.id} href={`/api/attachments/${a.id}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-surface-2">
                  <span className="min-w-0 truncate font-medium text-brand">{a.filename}</span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-fg-subtle"><Download className="h-3.5 w-3.5" />{(a.size / 1024).toFixed(1)} KB</span>
                </a>
              ))}
            </div>
          </Card>
          <Card>
            <CardHeader title="Versiyalar" subtitle={`${versions.length} ta`} />
            <div className="divide-y divide-border">
              {versions.map((v) => (
                <div key={v.id} className="flex items-start gap-2.5 px-4 py-2.5 text-xs">
                  <History className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-subtle" />
                  <div className="min-w-0">
                    <div className="font-medium text-fg">v{v.version} — {v.note ?? 'O‘zgarish'}</div>
                    <div className="text-[11px] text-fg-subtle">{v.author ?? '—'} · {dateTimeUz(v.created_at)}</div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
