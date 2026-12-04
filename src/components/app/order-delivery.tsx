'use client';

/**
 * Delivery panel of an order: status stepper, delivery details, photo evidence
 * (compressed in the browser before upload) and the status history.
 */
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, CheckCircle2, Clock, Download, Eye, Loader2, MapPin, Pencil, Trash2, Truck, Upload, X } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { dateTimeUz, dateUz } from '@/lib/format';
import { compressImage, formatSize, toBase64 } from '@/lib/evidence-client';
import { canModifyLoadingPhoto } from '@/lib/loading-photo';
import { Badge, Card, CardHeader } from '@/components/ui/primitives';
import { Button, Input, Select, Textarea, useToast } from '@/components/ui/controls';
import { LoadingPhotoCard, type EvidenceItem } from './loading-photo';

export interface DeliveryData {
  order: {
    id: string;
    number: string;
    type: string;
    date: string;
    delivery_date: string | null;
    customer_name: string | null;
    customer_phone: string | null;
    delivery_address: string | null;
    delivery_status: string;
    driver_employee_id: string | null;
    vehicle_plate: string | null;
    receiver_name: string | null;
    delivered_at: string | null;
    delivery_note: string | null;
    delivery_lat: number | null;
    delivery_lng: number | null;
  };
  driver: { id: string; full_name: string; phone: string | null } | null;
  evidence: EvidenceItem[];
  /** The loading photo that currently counts as proof (null when there is none). */
  loading_photo: EvidenceItem | null;
  /** Every loading photo of the order, replaced ones included. */
  loading_photos: EvidenceItem[];
  can_dispatch: boolean;
  history: Array<{ id: string; from_status: string | null; to_status: string; note: string | null; changed_by_name: string | null; changed_at: string }>;
}

export const DELIVERY_STATUS_LABELS: Record<string, string> = {
  pending: 'Kutilmoqda',
  assigned: 'Haydovchi tayinlangan',
  loaded: 'Yuklangan',
  dispatched: 'Jo‘natilgan',
  in_transit: 'Yo‘lda',
  delivered: 'Yetkazib berildi',
  failed: 'Yetkazilmadi',
  returned: 'Qaytarildi',
};

/** History entries that are not delivery statuses. */
const EVENT_LABELS: Record<string, string> = {
  evidence_removed: 'Dalil o‘chirildi',
  evidence_verified: 'Rasm tasdiqlandi',
  evidence_rejected: 'Rasm rad etildi',
};

const DELIVERY_TONE: Record<string, 'neutral' | 'info' | 'brand' | 'success' | 'danger' | 'warning'> = {
  pending: 'neutral',
  assigned: 'info',
  loaded: 'brand',
  dispatched: 'brand',
  in_transit: 'brand',
  delivered: 'success',
  failed: 'danger',
  returned: 'warning',
};

/** `in_transit` is the status orders had before "loaded → dispatched" existed. */
const STEPS = ['pending', 'assigned', 'loaded', 'dispatched', 'delivered'];
const STEP_OF: Record<string, string> = { in_transit: 'dispatched' };
const KIND_LABELS: Record<string, string> = { photo: 'Foto', signature: 'Imzo', document: 'Hujjat', loading: 'Yuklangan rasm' };
const MAX_BYTES = 5 * 1024 * 1024;

export function OrderDelivery({
  orderId,
  initial,
  drivers,
  canManage,
  canManageEvidence,
  canVerify,
  actor,
  companyName,
}: {
  orderId: string;
  initial: DeliveryData;
  drivers: Array<{ id: string; full_name: string; phone: string | null }>;
  canManage: boolean;
  canManageEvidence: boolean;
  canVerify: boolean;
  /** Signed-in user, used to decide whether the loading photo may be replaced. */
  actor: { userId: string; role: string; permissions: string[] };
  companyName: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [data, setData] = useState<DeliveryData>(initial);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<EvidenceItem | null>(null);
  const [note, setNote] = useState('');
  const [kind, setKind] = useState<'photo' | 'signature' | 'document'>('photo');
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    customerName: initial.order.customer_name ?? '',
    customerPhone: initial.order.customer_phone ?? '',
    deliveryAddress: initial.order.delivery_address ?? '',
    deliveryDate: initial.order.delivery_date ?? '',
    driverEmployeeId: initial.order.driver_employee_id ?? '',
    vehiclePlate: initial.order.vehicle_plate ?? '',
    receiverName: initial.order.receiver_name ?? '',
    deliveryNote: initial.order.delivery_note ?? '',
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm((v) => ({ ...v, [k]: e.target.value }));

  const status = data.order.delivery_status;
  const stepIndex = STEPS.indexOf(STEP_OF[status] ?? status);
  const loadingPhoto = data.loading_photo;
  const canModifyLoading = loadingPhoto ? canModifyLoadingPhoto(loadingPhoto, status, actor) : false;

  /** Re-reads delivery, evidence and history from the server. */
  const refresh = async () => {
    const fresh = await api.get<DeliveryData>(`/orders/${orderId}/delivery`);
    setData(fresh);
    router.refresh();
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await api.patch<DeliveryData>(`/orders/${orderId}/delivery`, {
        customerName: form.customerName,
        customerPhone: form.customerPhone,
        deliveryAddress: form.deliveryAddress,
        deliveryDate: form.deliveryDate,
        driverEmployeeId: form.driverEmployeeId || null,
        vehiclePlate: form.vehiclePlate,
        receiverName: form.receiverName,
        deliveryNote: form.deliveryNote,
      });
      setData(res);
      setEditing(false);
      toast('Yetkazib berish ma’lumotlari saqlandi');
      router.refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Saqlab bo‘lmadi', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (next: string) => {
    if (next === status) return;
    let receiverName: string | undefined;
    if (next === 'delivered' && !data.order.receiver_name && !form.receiverName) {
      const answer = window.prompt('Qabul qiluvchi F.I.Sh.')?.trim();
      if (answer) {
        receiverName = answer;
        setForm((v) => ({ ...v, receiverName: answer }));
      }
    }
    setSaving(true);
    try {
      const res = await api.patch<DeliveryData>(`/orders/${orderId}/delivery`, { deliveryStatus: next, ...(receiverName ? { receiverName } : {}) });
      setData(res);
      toast(`Holat: ${DELIVERY_STATUS_LABELS[next] ?? next}`);
      router.refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Holatni o‘zgartirib bo‘lmadi', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast('Faqat JPG, PNG yoki WebP rasm yuklash mumkin', 'danger');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      toast('Rasm hajmi juda katta (25 MB gacha)', 'danger');
      return;
    }
    setUploading(true);
    try {
      const { blob, mimeType } = await compressImage(file);
      if (blob.size > MAX_BYTES) {
        toast('Siqilgandan keyin ham rasm 5 MB dan oshdi', 'danger');
        return;
      }
      const dataBase64 = await toBase64(blob);
      const coords = await new Promise<{ lat: number; lng: number } | null>((resolve) => {
        if (!navigator.geolocation) return resolve(null);
        navigator.geolocation.getCurrentPosition(
          (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
          () => resolve(null),
          { timeout: 4000, maximumAge: 60_000 },
        );
      });
      const base = file.name.replace(/\.[^.]+$/, '') || 'dalil';
      await api.post(`/orders/${orderId}/evidence`, {
        filename: `${base}.jpg`,
        mimeType,
        dataBase64,
        kind,
        note: note.trim() || null,
        takenAt: new Date().toISOString(),
        ...(coords ?? {}),
      });
      const fresh = await api.get<DeliveryData>(`/orders/${orderId}/delivery`);
      setData(fresh);
      setNote('');
      toast('Dalil yuklandi');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : err instanceof Error ? err.message : 'Yuklab bo‘lmadi', 'danger');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
      if (cameraRef.current) cameraRef.current.value = '';
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Dalil o‘chirilsinmi?')) return;
    try {
      await api.del(`/evidence/${id}`);
      setData((d) => ({ ...d, evidence: d.evidence.filter((e) => e.id !== id) }));
      setPreview(null);
      toast('Dalil o‘chirildi');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'O‘chirib bo‘lmadi', 'danger');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <LoadingPhotoCard
        orderId={orderId}
        orderNumber={data.order.number}
        companyName={companyName}
        photo={loadingPhoto}
        photos={data.loading_photos}
        defaultPlate={data.order.vehicle_plate ?? ''}
        canUpload={canManageEvidence}
        canModify={canModifyLoading}
        canVerify={canVerify}
        onChanged={refresh}
      />
      <Card className="p-4 lg:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Truck className="h-4 w-4 text-brand" />
            <h2 className="text-sm font-semibold text-fg">Yetkazib berish</h2>
            <Badge tone={DELIVERY_TONE[status] ?? 'neutral'}>{DELIVERY_STATUS_LABELS[status] ?? status}</Badge>
          </div>
          {canManage && (
            <Button size="sm" variant="secondary" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEditing((v) => !v)}>
              {editing ? 'Yopish' : 'Tahrirlash'}
            </Button>
          )}
        </div>

        {/* stepper */}
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
          {STEPS.map((step, i) => {
            const reached = stepIndex >= i && status !== 'failed' && status !== 'returned';
            const current = step === status;
            return (
              <button
                key={step}
                type="button"
                disabled={!canManage || saving}
                onClick={() => void changeStatus(step)}
                className={cn(
                  'rounded-xl border px-2 py-2 text-left transition disabled:cursor-default',
                  current ? 'border-brand bg-brand-soft' : reached ? 'border-success/40 bg-success-soft/50' : 'border-border bg-surface-2/40',
                  canManage && !current && 'hover:border-brand/50',
                  (step === 'loaded' || step === 'dispatched') && !data.can_dispatch && !reached && 'opacity-70',
                )}
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      'flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold',
                      current ? 'bg-brand text-on-brand' : reached ? 'bg-success text-on-success' : 'bg-surface-3 text-fg-subtle',
                    )}
                  >
                    {reached && !current ? <CheckCircle2 className="h-3 w-3" /> : i + 1}
                  </span>
                  <span className="truncate text-[11px] font-medium text-fg">{DELIVERY_STATUS_LABELS[step]}</span>
                </div>
              </button>
            );
          })}
        </div>
        {canManage && (
          <div className="mt-2 flex flex-wrap gap-2">
            {(['failed', 'returned'] as const)
              .filter((s) => status !== s && (status !== 'delivered' || s === 'returned'))
              .map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={saving}
                  onClick={() => void changeStatus(s)}
                  className="rounded-lg border border-border px-2.5 py-1 text-[11px] text-fg-muted hover:border-danger/40 hover:text-danger"
                >
                  {DELIVERY_STATUS_LABELS[s]} deb belgilash
                </button>
              ))}
          </div>
        )}

        {editing ? (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs text-fg-muted">Qabul qiluvchi</span>
              <Input value={form.customerName} onChange={set('customerName')} placeholder="F.I.Sh." />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-fg-muted">Telefon</span>
              <Input value={form.customerPhone} onChange={set('customerPhone')} placeholder="+998 90 000 00 00" />
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs text-fg-muted">Manzil</span>
              <Input value={form.deliveryAddress} onChange={set('deliveryAddress')} placeholder="Toshkent sh., Chilonzor tumani, 9-daha" />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-fg-muted">Haydovchi</span>
              <Select value={form.driverEmployeeId} onChange={set('driverEmployeeId')}>
                <option value="">— Tayinlanmagan —</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.full_name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-fg-muted">Avtomobil raqami</span>
              <Input value={form.vehiclePlate} onChange={set('vehiclePlate')} placeholder="01 A 123 BC" />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-fg-muted">Yetkazish sanasi</span>
              <Input type="date" value={form.deliveryDate} onChange={set('deliveryDate')} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-fg-muted">Qabul qiluvchi (imzo)</span>
              <Input value={form.receiverName} onChange={set('receiverName')} placeholder="Kim qabul qildi" />
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs text-fg-muted">Izoh</span>
              <Textarea value={form.deliveryNote} onChange={set('deliveryNote')} rows={2} placeholder="Yetkazish bo‘yicha izoh" />
            </label>
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button variant="secondary" size="sm" onClick={() => setEditing(false)} disabled={saving}>
                Bekor qilish
              </Button>
              <Button size="sm" onClick={() => void save()} loading={saving}>
                Saqlash
              </Button>
            </div>
          </div>
        ) : (
          <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-fg-subtle">Qabul qiluvchi</dt>
              <dd className="text-fg">{data.order.customer_name ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-fg-subtle">Telefon</dt>
              <dd className="text-fg">{data.order.customer_phone ?? '—'}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-fg-subtle">Manzil</dt>
              <dd className="text-fg">{data.order.delivery_address ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-fg-subtle">Haydovchi</dt>
              <dd className="text-fg">{data.driver ? `${data.driver.full_name}${data.driver.phone ? ` · ${data.driver.phone}` : ''}` : '—'}</dd>
            </div>
            <div>
              <dt className="text-fg-subtle">Avtomobil</dt>
              <dd className="text-fg">{data.order.vehicle_plate ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-fg-subtle">Yetkazish sanasi</dt>
              <dd className="text-fg">{data.order.delivery_date ? dateUz(data.order.delivery_date) : '—'}</dd>
            </div>
            <div>
              <dt className="text-fg-subtle">Qabul qiluvchi (imzo)</dt>
              <dd className="text-fg">{data.order.receiver_name ?? '—'}</dd>
            </div>
            {data.order.delivered_at && (
              <div>
                <dt className="text-fg-subtle">Yetkazilgan vaqt</dt>
                <dd className="text-success">{dateTimeUz(data.order.delivered_at)}</dd>
              </div>
            )}
            {data.order.delivery_note && (
              <div className="sm:col-span-2">
                <dt className="text-fg-subtle">Izoh</dt>
                <dd className="text-fg">{data.order.delivery_note}</dd>
              </div>
            )}
            {data.order.delivery_lat !== null && data.order.delivery_lng !== null && (
              <div>
                <dt className="text-fg-subtle">Koordinata</dt>
                <dd className="flex items-center gap-1 text-fg">
                  <MapPin className="h-3 w-3 text-brand" /> {data.order.delivery_lat.toFixed(5)}, {data.order.delivery_lng.toFixed(5)}
                </dd>
              </div>
            )}
          </dl>
        )}
      </Card>

      {/* ── evidence ── */}
      <Card className="p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-brand" />
            <h2 className="text-sm font-semibold text-fg">Yetkazish dalillari</h2>
            <Badge tone="neutral">{data.evidence.filter((ev) => ev.kind !== 'loading').length}</Badge>
          </div>
        </div>

        {canManageEvidence && (
          <div className="mt-3 space-y-2">
            <div className="grid grid-cols-3 gap-1.5">
              {(['photo', 'signature', 'document'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKind(k)}
                  className={cn(
                    'h-8 rounded-lg border text-[11px] font-medium transition',
                    kind === k ? 'border-brand bg-brand-soft text-brand' : 'border-border text-fg-muted hover:text-fg',
                  )}
                >
                  {KIND_LABELS[k]}
                </button>
              ))}
            </div>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Izoh (ixtiyoriy)" />
            <div className="grid grid-cols-2 gap-2">
              <Button size="sm" onClick={() => cameraRef.current?.click()} disabled={uploading} icon={uploading ? undefined : <Camera className="h-3.5 w-3.5" />} loading={uploading}>
                Suratga olish
              </Button>
              <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()} disabled={uploading} icon={<Upload className="h-3.5 w-3.5" />}>
                Yuklash
              </Button>
            </div>
            <input ref={cameraRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
            <p className="text-[11px] leading-4 text-fg-subtle">Rasm brauzerda siqiladi va serverda saqlanadi. Bitta buyurtmaga 12 tagacha dalil.</p>
          </div>
        )}

        <div className="mt-3 grid grid-cols-3 gap-2">
          {data.evidence.filter((ev) => ev.kind !== 'loading').map((ev) => (
            <button
              key={ev.id}
              type="button"
              onClick={() => setPreview(ev)}
              className="group relative aspect-square overflow-hidden rounded-xl border border-border bg-surface-2"
              title={ev.filename}
            >
              <img src={`/api/evidence/${ev.id}`} alt={ev.note ?? ev.filename} loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" />
              <span className="absolute right-1 bottom-1 rounded bg-black/60 px-1 py-0.5 text-[9px] text-white">{KIND_LABELS[ev.kind] ?? ev.kind}</span>
            </button>
          ))}
          {!data.evidence.some((ev) => ev.kind !== 'loading') && <p className="col-span-3 py-6 text-center text-xs text-fg-muted">Hozircha dalil yo‘q.</p>}
        </div>
      </Card>

      {/* ── history ── */}
      <Card className="lg:col-span-3">
        <CardHeader title="Holatlar tarixi" subtitle={`${data.history.length} ta yozuv`} />
        <div className="divide-y divide-border">
          {data.history.map((h) => (
            <div key={h.id} className="flex items-start gap-3 px-4 py-2.5 text-xs">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-subtle" />
              <div className="min-w-0 flex-1">
                <div className="text-fg">
                  {DELIVERY_STATUS_LABELS[h.to_status] ?? EVENT_LABELS[h.to_status] ?? h.to_status}
                  {h.from_status && h.from_status !== h.to_status && (
                    <span className="text-fg-subtle"> ({DELIVERY_STATUS_LABELS[h.from_status] ?? h.from_status} →)</span>
                  )}
                </div>
                {h.note && <div className="text-[11px] text-fg-muted">{h.note}</div>}
              </div>
              <div className="shrink-0 text-right text-[11px] text-fg-subtle">
                <div>{dateTimeUz(h.changed_at)}</div>
                <div>{h.changed_by_name ?? '—'}</div>
              </div>
            </div>
          ))}
          {!data.history.length && <p className="px-4 py-6 text-center text-xs text-fg-muted">Tarix bo‘sh.</p>}
        </div>
      </Card>

      {/* ── lightbox ── */}
      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" onClick={() => setPreview(null)}>
          <div className="max-h-full w-full max-w-3xl overflow-hidden rounded-2xl border border-border bg-surface" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-fg">{preview.title ?? preview.filename}</div>
                <div className="text-[11px] text-fg-muted">
                  {KIND_LABELS[preview.kind] ?? preview.kind} · {formatSize(preview.size)} · {dateTimeUz(preview.taken_at ?? preview.uploaded_at)}
                  {preview.uploaded_by_name ? ` · ${preview.uploaded_by_name}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-1">
                <a
                  href={`/api/evidence/${preview.id}`}
                  download={preview.filename}
                  className="rounded-lg p-2 text-fg-muted hover:bg-surface-2 hover:text-fg"
                  title="Yuklab olish"
                >
                  <Download className="h-4 w-4" />
                </a>
                <a href={`/api/evidence/${preview.id}`} target="_blank" rel="noreferrer" className="rounded-lg p-2 text-fg-muted hover:bg-surface-2 hover:text-fg" title="Yangi oynada ochish">
                  <Eye className="h-4 w-4" />
                </a>
                {canManageEvidence && (
                  <button onClick={() => void remove(preview.id)} className="rounded-lg p-2 text-fg-muted hover:bg-surface-2 hover:text-danger" title="O‘chirish">
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                <button onClick={() => setPreview(null)} className="rounded-lg p-2 text-fg-muted hover:bg-surface-2 hover:text-fg" aria-label="Yopish">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex max-h-[70dvh] items-center justify-center bg-black/40 p-2">
              <img src={`/api/evidence/${preview.id}`} alt={preview.note ?? preview.filename} className="max-h-[68dvh] w-auto rounded-lg object-contain" />
            </div>
            {preview.note && <p className="border-t border-border px-4 py-2.5 text-xs text-fg-muted">{preview.note}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export default OrderDelivery;
