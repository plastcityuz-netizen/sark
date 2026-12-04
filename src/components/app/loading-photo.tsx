'use client';

/**
 * "Yuk avtomobilga ortilganini tasdiqlovchi rasm" — the photo that proves the
 * goods were loaded onto the vehicle.
 *
 *  • `LoadingPhotoField` — controlled picker used inside the new-order form
 *    (camera / gallery / upload buttons, drag-and-drop, preview, validation).
 *  • `LoadingPhotoCard` — the stored photo on the order page with its metadata,
 *    manager review (verify / reject), replace / delete and the audit trail of
 *    replaced photos.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Camera, CheckCircle2, Download, Image as ImageIcon, RefreshCw, ShieldCheck, Trash2, Upload, XCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { dateTimeUz } from '@/lib/format';
import {
  compressImage, evidenceFilename, formatSize, IMAGE_ACCEPT, takenAtOf, toBase64, uploadEvidence, validateImageFile,
} from '@/lib/evidence-client';
import { LOADING_PHOTO_REQUIRED_MESSAGE, LOADING_PHOTO_TITLE, VERIFICATION_LABELS } from '@/lib/loading-photo';
import { Badge, Card, Progress } from '@/components/ui/primitives';
import { Button, Input, useToast } from '@/components/ui/controls';

export interface EvidenceItem {
  id: string;
  order_id: string;
  kind: string;
  title: string | null;
  filename: string;
  mime_type: string;
  size: number;
  note: string | null;
  lat: number | null;
  lng: number | null;
  taken_at: string | null;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  uploaded_at: string;
  vehicle_plate: string | null;
  branch_id: string | null;
  branch_name: string | null;
  employee_id: string | null;
  employee_name: string | null;
  product_summary: string | null;
  verification_status: string;
  verified_by: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  verification_note: string | null;
  superseded_at: string | null;
}

const errorOf = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : err instanceof Error ? err.message : fallback);

/* ───────────── Picker (new-order form) ───────────── */

export function LoadingPhotoField({
  file,
  onFile,
  vehiclePlate,
  onVehiclePlate,
  disabled,
  progress,
  uploaded,
  error,
  context,
  branchOptions,
  branchId,
  onBranchId,
}: {
  file: File | null;
  onFile: (file: File | null) => void;
  vehiclePlate: string;
  onVehiclePlate: (value: string) => void;
  disabled?: boolean;
  /** 0–100 while the photo is being uploaded, `null` otherwise. */
  progress?: number | null;
  uploaded?: boolean;
  error?: string | null;
  /** Who / where the photo will be stored with (employee, company, branch). */
  context?: { employeeName?: string | null; companyName?: string | null; branchName?: string | null };
  /** When the company has branches, the loading branch can be chosen. */
  branchOptions?: Array<{ value: string; label: string }>;
  branchId?: string;
  onBranchId?: (value: string) => void;
}) {
  const [localError, setLocalError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const pick = (f: File | undefined) => {
    if (!f) return;
    const invalid = validateImageFile(f);
    if (invalid) {
      setLocalError(invalid);
      return;
    }
    setLocalError(null);
    onFile(f);
  };
  const resetInputs = () => {
    for (const ref of [cameraRef, galleryRef, fileRef]) if (ref.current) ref.current.value = '';
  };
  const message = localError ?? error ?? null;
  const uploading = progress !== null && progress !== undefined;

  return (
    <section className="rounded-xl border border-border bg-surface-2/40 p-4" aria-labelledby="loading-photo-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-soft text-brand">
            <Camera className="h-4 w-4" />
          </span>
          <div>
            <h3 id="loading-photo-title" className="text-[13px] font-semibold text-fg">{LOADING_PHOTO_TITLE}</h3>
            <p className="text-[11px] text-fg-muted">Yuklangan mahsulot va transport ko‘rinishi. Buyurtma bilan birga saqlanadi.</p>
          </div>
        </div>
        {uploaded ? (
          <Badge tone="success"><CheckCircle2 className="h-3 w-3" /> Yuklandi</Badge>
        ) : file ? (
          <Badge tone="brand">Rasm tanlandi</Badge>
        ) : (
          <Badge tone="warning">Rasm yuklanmagan</Badge>
        )}
      </div>

      {!file && !uploaded && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{LOADING_PHOTO_REQUIRED_MESSAGE}</span>
        </div>
      )}

      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-[1fr_260px]">
        <div>
          {file ? (
            <div className="flex items-center gap-3 rounded-xl border border-border bg-surface p-2.5">
              {preview && <img src={preview} alt="Tanlangan rasm" className="h-24 w-24 shrink-0 rounded-lg object-cover" />}
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-fg">{file.name}</div>
                <div className="text-[11px] text-fg-subtle">{formatSize(file.size)} · {file.type || 'rasm'}</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Button type="button" size="sm" variant="secondary" icon={<RefreshCw className="h-3.5 w-3.5" />} disabled={disabled || uploading} onClick={() => fileRef.current?.click()}>
                    Almashtirish
                  </Button>
                  <Button type="button" size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} disabled={disabled || uploading} onClick={() => { setLocalError(null); onFile(null); }}>
                    O‘chirish
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div
              onDragOver={(e) => { e.preventDefault(); if (!disabled) setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); if (!disabled) pick(e.dataTransfer.files?.[0]); }}
              className={cn(
                'flex min-h-36 flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-5 text-center transition',
                dragging ? 'border-brand bg-brand-soft/50' : 'border-border bg-surface',
                disabled && 'pointer-events-none opacity-60',
              )}
            >
              <Camera className="h-6 w-6 text-fg-subtle" />
              <p className="text-xs text-fg-muted">Rasmni shu yerga tashlang yoki quyidagi tugmalardan foydalaning</p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button type="button" size="sm" icon={<Camera className="h-3.5 w-3.5" />} disabled={disabled} onClick={() => cameraRef.current?.click()}>
                  Suratga olish
                </Button>
                <Button type="button" size="sm" variant="secondary" icon={<ImageIcon className="h-3.5 w-3.5" />} disabled={disabled} onClick={() => galleryRef.current?.click()}>
                  Galereyadan tanlash
                </Button>
                <Button type="button" size="sm" variant="secondary" icon={<Upload className="h-3.5 w-3.5" />} disabled={disabled} onClick={() => fileRef.current?.click()}>
                  Rasm yuklash
                </Button>
              </div>
              <p className="text-[11px] text-fg-subtle">JPG, JPEG, PNG yoki WEBP · 25 MB gacha</p>
            </div>
          )}
          <input ref={cameraRef} type="file" accept={IMAGE_ACCEPT} capture="environment" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); resetInputs(); }} />
          <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); resetInputs(); }} />
          <input ref={fileRef} type="file" accept={IMAGE_ACCEPT} className="hidden" onChange={(e) => { pick(e.target.files?.[0]); resetInputs(); }} />
          {message && (
            <div className="mt-2 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{message}</span>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-fg-muted">Avtomobil raqami {file ? '*' : ''}</span>
            <Input value={vehiclePlate} onChange={(e) => onVehiclePlate(e.target.value)} placeholder="01 A 123 BC" disabled={disabled || uploading} />
          </label>
          {branchOptions && branchOptions.length > 0 && (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-fg-muted">Filial</span>
              <select value={branchId ?? ''} onChange={(e) => onBranchId?.(e.target.value)} disabled={disabled || uploading} className="h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-[13px] text-fg focus:border-brand focus:outline-none">
                <option value="">— tanlang —</option>
                {branchOptions.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
          )}
          <dl className="space-y-1 text-[11px] text-fg-subtle">
            <div className="flex justify-between gap-2"><dt>Xodim</dt><dd className="truncate text-fg-muted">{context?.employeeName || '—'}</dd></div>
            <div className="flex justify-between gap-2"><dt>Kompaniya</dt><dd className="truncate text-fg-muted">{context?.companyName || '—'}</dd></div>
            {!branchOptions?.length && <div className="flex justify-between gap-2"><dt>Filial</dt><dd className="truncate text-fg-muted">{context?.branchName || '—'}</dd></div>}
          </dl>
          <p className="text-[11px] leading-4 text-fg-subtle">Rasm bo‘lmasa buyurtma saqlanadi, lekin uni “Yuklangan” yoki “Jo‘natilgan” deb belgilab bo‘lmaydi.</p>
        </div>
      </div>

      {uploading && (
        <div className="mt-3">
          <div className="mb-1 flex items-center justify-between text-[11px] text-fg-muted">
            <span>Rasm yuklanmoqda…</span>
            <span className="tabular">{progress}%</span>
          </div>
          <Progress value={progress ?? 0} />
        </div>
      )}
      {uploaded && !uploading && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-xs text-success" role="status">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Rasm muvaffaqiyatli yuklandi va buyurtmaga biriktirildi.</span>
        </div>
      )}
    </section>
  );
}

/* ───────────── Stored photo (order page) ───────────── */

const VERIFY_TONE: Record<string, 'neutral' | 'success' | 'danger'> = { pending: 'neutral', verified: 'success', rejected: 'danger' };

export function LoadingPhotoCard({
  orderId,
  orderNumber,
  companyName,
  photo,
  photos,
  defaultPlate,
  canUpload,
  canModify,
  canVerify,
  onChanged,
}: {
  orderId: string;
  orderNumber: string;
  companyName: string;
  /** The active loading photo, if any. */
  photo: EvidenceItem | null;
  /** Every loading photo of the order, newest first (replaced ones included). */
  photos: EvidenceItem[];
  defaultPlate: string;
  canUpload: boolean;
  canModify: boolean;
  canVerify: boolean;
  onChanged: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [plate, setPlate] = useState(defaultPlate);
  const [busy, setBusy] = useState<'upload' | 'verify' | 'delete' | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [rejectNote, setRejectNote] = useState('');
  const [dragging, setDragging] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => setPlate(defaultPlate), [defaultPlate]);

  const resetInputs = () => {
    for (const ref of [cameraRef, galleryRef, fileRef]) if (ref.current) ref.current.value = '';
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    const invalid = validateImageFile(file);
    if (invalid) {
      setError(invalid);
      return;
    }
    if (!plate.trim()) {
      setError('Avtomobil raqamini kiriting');
      return;
    }
    setBusy('upload');
    setError(null);
    setProgress(0);
    try {
      const { blob, mimeType } = await compressImage(file);
      const dataBase64 = await toBase64(blob);
      await uploadEvidence(
        orderId,
        {
          filename: evidenceFilename(file),
          mimeType,
          dataBase64,
          kind: 'loading',
          title: LOADING_PHOTO_TITLE,
          vehiclePlate: plate.trim(),
          takenAt: takenAtOf(file),
        },
        setProgress,
      );
      await onChanged();
      toast(photo ? 'Rasm almashtirildi' : 'Rasm yuklandi');
    } catch (err) {
      setError(errorOf(err, 'Rasmni yuklab bo‘lmadi'));
    } finally {
      setBusy(null);
      setProgress(null);
      resetInputs();
    }
  };

  const verify = async (status: 'verified' | 'rejected') => {
    if (!photo) return;
    if (status === 'rejected' && !rejectNote.trim()) {
      setError('Rad etish sababini yozing');
      return;
    }
    setBusy('verify');
    setError(null);
    try {
      await api.post(`/evidence/${photo.id}/verify`, { status, note: rejectNote.trim() || null });
      setRejecting(false);
      setRejectNote('');
      await onChanged();
      toast(status === 'verified' ? 'Rasm tasdiqlandi' : 'Rasm rad etildi');
    } catch (err) {
      setError(errorOf(err, 'Tekshiruvni saqlab bo‘lmadi'));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!photo || !window.confirm('Yuk avtomobilga ortilganini tasdiqlovchi rasm o‘chirilsinmi?')) return;
    setBusy('delete');
    setError(null);
    try {
      await api.del(`/evidence/${photo.id}`);
      await onChanged();
      toast('Rasm o‘chirildi');
    } catch (err) {
      setError(errorOf(err, 'Rasmni o‘chirib bo‘lmadi'));
    } finally {
      setBusy(null);
    }
  };

  const replaced = photos.filter((p) => p.superseded_at);
  const rejected = photo?.verification_status === 'rejected';
  const showPicker = canUpload && (!photo || canModify);
  const disabled = busy !== null;

  return (
    <Card className="p-4 lg:col-span-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Camera className="h-4 w-4 text-brand" />
          <h2 className="text-sm font-semibold text-fg">{LOADING_PHOTO_TITLE}</h2>
          {photo ? (
            <Badge tone={VERIFY_TONE[photo.verification_status] ?? 'neutral'}>{VERIFICATION_LABELS[photo.verification_status] ?? photo.verification_status}</Badge>
          ) : (
            <Badge tone="warning">Rasm yuklanmagan</Badge>
          )}
        </div>
        {photo && (
          <a href={`/api/evidence/${photo.id}`} download={photo.filename} className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-fg">
            <Download className="h-3.5 w-3.5" /> Yuklab olish
          </a>
        )}
      </div>

      {!photo && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{LOADING_PHOTO_REQUIRED_MESSAGE}</span>
        </div>
      )}
      {rejected && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger" role="alert">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Rasm rad etilgan{photo?.verification_note ? `: ${photo.verification_note}` : ''}. Davom etish uchun yangi rasm yuklang.
            {photo?.verified_by_name ? ` (${photo.verified_by_name})` : ''}
          </span>
        </div>
      )}

      <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,420px)_1fr]">
        <div>
          {photo ? (
            <a href={`/api/evidence/${photo.id}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-border bg-surface-2">
              <img src={`/api/evidence/${photo.id}`} alt={LOADING_PHOTO_TITLE} className="max-h-80 w-full object-cover" />
            </a>
          ) : (
            <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-border bg-surface-2/40 text-xs text-fg-muted">
              Rasm hali yuklanmagan
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-3">
          {photo && (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
              <div><dt className="text-fg-subtle">Buyurtma</dt><dd className="text-fg">{orderNumber}</dd></div>
              <div><dt className="text-fg-subtle">Avtomobil raqami</dt><dd className="text-fg">{photo.vehicle_plate ?? '—'}</dd></div>
              <div className="sm:col-span-2"><dt className="text-fg-subtle">Mahsulotlar</dt><dd className="text-fg">{photo.product_summary ?? '—'}</dd></div>
              <div><dt className="text-fg-subtle">Xodim</dt><dd className="text-fg">{photo.employee_name ?? photo.uploaded_by_name ?? '—'}</dd></div>
              <div><dt className="text-fg-subtle">Kompaniya / filial</dt><dd className="text-fg">{companyName}{photo.branch_name ? ` · ${photo.branch_name}` : ''}</dd></div>
              <div><dt className="text-fg-subtle">Suratga olingan</dt><dd className="text-fg">{dateTimeUz(photo.taken_at ?? photo.uploaded_at)}</dd></div>
              <div><dt className="text-fg-subtle">Serverga yuklangan</dt><dd className="text-fg">{dateTimeUz(photo.uploaded_at)} · {formatSize(photo.size)}</dd></div>
              <div className="sm:col-span-2">
                <dt className="text-fg-subtle">Tekshiruv</dt>
                <dd className="text-fg">
                  {VERIFICATION_LABELS[photo.verification_status] ?? photo.verification_status}
                  {photo.verified_by_name ? ` · ${photo.verified_by_name}` : ''}
                  {photo.verified_at ? ` · ${dateTimeUz(photo.verified_at)}` : ''}
                  {photo.verification_note ? ` — ${photo.verification_note}` : ''}
                </dd>
              </div>
            </dl>
          )}

          {canVerify && photo && !photo.superseded_at && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="success" icon={<ShieldCheck className="h-3.5 w-3.5" />} loading={busy === 'verify'} disabled={disabled || photo.verification_status === 'verified'} onClick={() => void verify('verified')}>
                  Tasdiqlash
                </Button>
                <Button size="sm" variant="danger" icon={<XCircle className="h-3.5 w-3.5" />} disabled={disabled} onClick={() => setRejecting((v) => !v)}>
                  Rad etish
                </Button>
              </div>
              {rejecting && (
                <div className="flex flex-wrap items-center gap-2">
                  <Input value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} placeholder="Rad etish sababi" className="max-w-sm" />
                  <Button size="sm" variant="danger" loading={busy === 'verify'} onClick={() => void verify('rejected')}>
                    Rad etishni tasdiqlash
                  </Button>
                </div>
              )}
            </div>
          )}

          {showPicker && (
            <div
              onDragOver={(e) => { e.preventDefault(); if (!disabled) setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); if (!disabled) void upload(e.dataTransfer.files?.[0]); }}
              className={cn('rounded-xl border border-dashed p-3 transition', dragging ? 'border-brand bg-brand-soft/50' : 'border-border bg-surface-2/30')}
            >
              <div className="flex flex-wrap items-end gap-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-fg-muted">Avtomobil raqami *</span>
                  <Input value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="01 A 123 BC" className="w-44" disabled={disabled} />
                </label>
                <Button size="sm" icon={<Camera className="h-3.5 w-3.5" />} loading={busy === 'upload'} disabled={disabled} onClick={() => cameraRef.current?.click()}>
                  Suratga olish
                </Button>
                <Button size="sm" variant="secondary" icon={<ImageIcon className="h-3.5 w-3.5" />} disabled={disabled} onClick={() => galleryRef.current?.click()}>
                  Galereyadan tanlash
                </Button>
                <Button size="sm" variant="secondary" icon={photo ? <RefreshCw className="h-3.5 w-3.5" /> : <Upload className="h-3.5 w-3.5" />} disabled={disabled} onClick={() => fileRef.current?.click()}>
                  {photo ? 'Almashtirish' : 'Rasm yuklash'}
                </Button>
                {photo && canModify && (
                  <Button size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} loading={busy === 'delete'} disabled={disabled} onClick={() => void remove()}>
                    O‘chirish
                  </Button>
                )}
              </div>
              <p className="mt-2 text-[11px] text-fg-subtle">JPG, JPEG, PNG yoki WEBP · 25 MB gacha. Rasm brauzerda siqiladi va serverda saqlanadi.</p>
              <input ref={cameraRef} type="file" accept={IMAGE_ACCEPT} capture="environment" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
              <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
              <input ref={fileRef} type="file" accept={IMAGE_ACCEPT} className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
            </div>
          )}
          {!canUpload && !photo && <p className="text-xs text-fg-muted">Rasm yuklash huquqi yo‘q. Ombordan yoki rahbardan so‘rang.</p>}

          {progress !== null && (
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-fg-muted"><span>Yuklanmoqda…</span><span className="tabular">{progress}%</span></div>
              <Progress value={progress} />
            </div>
          )}
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>
      </div>

      {replaced.length > 0 && (
        <div className="mt-4 border-t border-border pt-3">
          <h3 className="mb-2 text-xs font-semibold text-fg-muted">Almashtirilgan rasmlar ({replaced.length})</h3>
          <div className="flex flex-wrap gap-2">
            {replaced.map((p) => (
              <a key={p.id} href={`/api/evidence/${p.id}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-lg border border-border bg-surface-2/40 p-1.5 hover:border-border-strong" title={p.filename}>
                <img src={`/api/evidence/${p.id}`} alt={p.filename} loading="lazy" className="h-10 w-10 rounded object-cover" />
                <div className="text-[11px] leading-4">
                  <div className="text-fg-muted">{dateTimeUz(p.uploaded_at)}</div>
                  <div className="text-fg-subtle">{p.uploaded_by_name ?? '—'} · {VERIFICATION_LABELS[p.verification_status] ?? p.verification_status}</div>
                </div>
              </a>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
