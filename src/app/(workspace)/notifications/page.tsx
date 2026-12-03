/** Notification centre — rule-based alerts with read state and per-type settings. */
import Link from 'next/link';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { BellRing, CheckCheck, ExternalLink } from 'lucide-react';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { getNotificationSettings, listNotifications, NOTIFICATION_TYPES, scanNotifications, unreadCount } from '@/lib/services/notifications';
import { dateTimeUz, STATUS_TONE } from '@/lib/format';
import { param } from '@/lib/period';
import { Badge, Card, CardHeader, PageHeader } from '@/components/ui/primitives';
import { ActionButton, Tabs } from '@/components/ui/controls';
import { NotificationToggles } from '@/components/app/admin-forms';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Bildirishnomalar' };

type NotificationRow = Record<string, unknown> & { type_label: string };

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['notifications.view'])) return <AccessDenied permission="notifications.view" />;
  const db = getDb();
  const companyId = info.company.id;
  const filter = param(sp, 'filter', 'all') === 'unread' ? 'unread' : 'all';
  const type = param(sp, 'type');

  scanNotifications(db, companyId);
  const items = listNotifications(db, companyId, info.user.id, { filter, type: type || undefined, limit: 200 }) as NotificationRow[];
  const unread = unreadCount(db, companyId, info.user.id);
  const settings = getNotificationSettings(db, companyId, info.user.id);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Bildirishnomalar"
        subtitle="Qarzdorlik, kam qoldiq, soliq muddatlari va tasdiqlashlar bo‘yicha avtomatik ogohlantirishlar"
        actions={
          unread > 0 ? (
            <ActionButton endpoint="/notifications/read" body={{ all: true }} label="Hammasini o‘qilgan deb belgilash" icon={<CheckCheck className="h-4 w-4" />} successMessage={`${unread} ta bildirishnoma o‘qildi`} />
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Suspense fallback={null}>
            <Tabs items={[{ id: 'all', label: 'Barchasi' }, { id: 'unread', label: 'O‘qilmagan', badge: unread }]} active={filter} param="filter" />
          </Suspense>

          <Card className="p-3">
            <form method="get" className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="filter" value={filter} />
              <label className="block">
                <span className="mb-1 block text-[11px] text-fg-muted">Tur</span>
                <select name="type" defaultValue={type} className="h-9 rounded-lg border border-border bg-surface px-2.5 text-xs">
                  <option value="">Barcha turlar</option>
                  {Object.entries(NOTIFICATION_TYPES).map(([v, meta]) => <option key={v} value={v}>{meta.label}</option>)}
                </select>
              </label>
              <button type="submit" className="h-9 rounded-lg bg-brand px-3.5 text-xs font-medium text-on-brand hover:bg-brand-hover">Ko‘rsatish</button>
              {type && <Link href={`/notifications?filter=${filter}`} className="h-9 px-2 leading-9 text-xs text-fg-muted hover:text-fg">Tozalash</Link>}
            </form>
          </Card>

          <Card>
            {items.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <BellRing className="mx-auto h-6 w-6 text-fg-subtle" />
                <p className="mt-2 text-sm font-medium text-fg">Bildirishnomalar yo‘q</p>
                <p className="mt-1 text-xs text-fg-subtle">{filter === 'unread' ? 'Barcha bildirishnomalar o‘qilgan.' : 'Hozircha hech qanday ogohlantirish yo‘q.'}</p>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {items.map((n: NotificationRow) => (
                  <div key={String(n.id)} className={`flex items-start justify-between gap-3 px-4 py-3 ${n.is_read ? '' : 'bg-brand-soft/30'}`}>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={STATUS_TONE[String(n.severity)] ?? 'info'}>{String(n.type_label)}</Badge>
                        <span className="text-xs font-semibold text-fg">{String(n.title)}</span>
                        {!n.is_read && <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-label="O‘qilmagan" />}
                      </div>
                      <p className="mt-1 text-xs text-fg-muted">{String(n.message)}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-fg-subtle">
                        <span>{dateTimeUz(String(n.created_at))}</span>
                        {n.link ? (
                          <Link href={String(n.link)} className="inline-flex items-center gap-1 text-brand hover:underline">Ochish <ExternalLink className="h-3 w-3" /></Link>
                        ) : null}
                      </div>
                    </div>
                    {!n.is_read && (
                      <ActionButton endpoint="/notifications/read" body={{ id: String(n.id) }} label="O‘qildi" variant="ghost" size="sm" successMessage="O‘qilgan deb belgilandi" />
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <Card className="h-fit">
          <CardHeader title="Bildirishnoma sozlamalari" subtitle="Qaysi turdagi ogohlantirishlarni ko‘rsatish" />
          <div className="px-4 pb-3">
            <NotificationToggles items={settings} />
          </div>
        </Card>
      </div>
    </div>
  );
}
