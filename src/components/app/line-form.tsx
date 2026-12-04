'use client';

/**
 * Document form with line items — used for sales/purchase invoices and orders.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { money } from '@/lib/format';
import { compressImage, evidenceFilename, takenAtOf, toBase64, uploadEvidence } from '@/lib/evidence-client';
import { LOADING_PHOTO_TITLE } from '@/lib/loading-photo';
import { useToast } from '@/components/ui/controls';
import { LoadingPhotoField } from './loading-photo';

export interface Option {
  value: string;
  label: string;
}

export interface ProductOption extends Option {
  price: number;
  unit: string;
}

interface Line {
  key: number;
  productId: string;
  qty: string;
  price: string;
  discountPct: string;
}

export function DocumentForm({
  mode, type, counterparties, products, warehouses, trigger, defaultCounterpartyId, defaultStatus,
  branches, defaultBranchId, companyName, employeeName,
}: {
  mode: 'invoice' | 'order';
  type: 'sales' | 'purchase';
  counterparties: Option[];
  products: ProductOption[];
  warehouses?: Option[];
  trigger: ReactNode;
  defaultCounterpartyId?: string;
  defaultStatus?: 'draft' | 'posted' | 'confirmed';
  /** Orders only: where the loading photo is taken and who stores it. */
  branches?: Option[];
  defaultBranchId?: string;
  companyName?: string;
  employeeName?: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const [counterpartyId, setCounterpartyId] = useState(defaultCounterpartyId ?? '');
  const [date, setDate] = useState(today);
  const [dueDate, setDueDate] = useState('');
  const [warehouseId, setWarehouseId] = useState(warehouses?.[0]?.value ?? '');
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<'draft' | 'posted' | 'confirmed'>(defaultStatus ?? (mode === 'invoice' ? 'posted' : 'confirmed'));
  const [lines, setLines] = useState<Line[]>([{ key: 1, productId: '', qty: '1', price: '', discountPct: '0' }]);
  // loading photo (orders only)
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [branchId, setBranchId] = useState(defaultBranchId ?? '');
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState(false);
  const [createdOrderId, setCreatedOrderId] = useState<string | null>(null);
  const isOrder = mode === 'order';

  const priceOf = (productId: string) => products.find((p) => p.value === productId)?.price ?? 0;
  const totals = useMemo(() => {
    let subtotal = 0;
    for (const l of lines) {
      const qty = Number(l.qty) || 0;
      const price = Number(l.price) || 0;
      const disc = Number(l.discountPct) || 0;
      subtotal += qty * price * (1 - disc / 100);
    }
    return { subtotal };
  }, [lines]);

  const addLine = () => setLines((prev) => [...prev, { key: Date.now(), productId: '', qty: '1', price: '', discountPct: '0' }]);
  const removeLine = (key: number) => setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));
  const patch = (key: number, changes: Partial<Line>) => setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...changes } : l)));

  const close = () => {
    setOpen(false);
    setError(null);
    setUploadError(null);
    setUploaded(false);
    setProgress(null);
    setCreatedOrderId(null);
    setPhotoFile(null);
    setVehiclePlate('');
  };

  /** Uploads the chosen loading photo for an order that already exists. */
  const uploadPhoto = async (orderId: string, file: File) => {
    setProgress(0);
    setUploadError(null);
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
          vehiclePlate: vehiclePlate.trim(),
          branchId: branchId || null,
          takenAt: takenAtOf(file),
        },
        setProgress,
      );
      setUploaded(true);
      return true;
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : err instanceof Error ? err.message : 'Rasmni yuklab bo‘lmadi';
      setUploadError(`Buyurtma yaratildi, lekin rasm yuklanmadi: ${msg}. Rasmni buyurtma sahifasida qayta yuklang.`);
      return false;
    } finally {
      setProgress(null);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isOrder && photoFile && !vehiclePlate.trim()) {
      setError('Rasm uchun avtomobil raqamini kiriting');
      return;
    }
    setLoading(true);
    setError(null);
    setUploadError(null);
    try {
      const payload = {
        type,
        counterpartyId,
        date,
        ...(mode === 'invoice' ? { dueDate: dueDate || undefined, warehouseId: warehouseId || undefined } : { deliveryDate: dueDate || undefined }),
        notes: notes || undefined,
        status,
        ...(isOrder && vehiclePlate.trim() ? { vehiclePlate: vehiclePlate.trim() } : {}),
        lines: lines.map((l) => ({ productId: l.productId, qty: Number(l.qty), price: l.price === '' ? undefined : Number(l.price), discountPct: Number(l.discountPct) || 0 })),
      };
      const res = await api.post<{ id?: string; invoice?: { id: string }; order?: { id: string }; duplicate?: boolean }>(mode === 'invoice' ? '/invoices' : '/orders', payload);
      const id = res.invoice?.id ?? res.order?.id ?? res.id;
      if (isOrder && id && photoFile) {
        // the order exists now, so the photo can be stored against its id
        setCreatedOrderId(id);
        setLoading(false);
        const ok = await uploadPhoto(id, photoFile);
        if (ok) {
          toast('Buyurtma yaratildi va rasm yuklandi');
          await new Promise((resolve) => setTimeout(resolve, 900));
          close();
          router.push(`/orders/${id}`);
          router.refresh();
        } else {
          toast('Buyurtma yaratildi', 'info');
          router.refresh();
        }
        return;
      }
      toast(mode === 'invoice' ? 'Hisob-faktura yaratildi' : 'Buyurtma yaratildi');
      close();
      router.refresh();
      if (id && mode === 'invoice') router.push(`/invoices/${id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Xatolik yuz berdi');
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return (
      <span onClick={() => setOpen(true)} className="inline-flex">
        {trigger}
      </span>
    );
  }

  const input = 'h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-[13px] text-fg focus:border-brand focus:outline-none';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/45" onClick={close} />
      <form onSubmit={submit} className="animate-fade relative z-10 flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-semibold text-fg">
            {mode === 'invoice' ? (type === 'sales' ? 'Yangi sotuv hisob-fakturasi' : 'Yangi xarid hisob-fakturasi') : type === 'sales' ? 'Yangi sotuv buyurtmasi' : 'Yangi xarid buyurtmasi'}
          </h2>
          <p className="mt-0.5 text-xs text-fg-muted">
            {mode === 'invoice' ? 'Provodka, ombor harakati va QQS avtomatik hisoblanadi.' : 'Buyurtma tasdiqlangach hisob-faktura chiqarish mumkin.'}
          </p>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block lg:col-span-2">
              <span className="mb-1 block text-xs font-medium text-fg-muted">{type === 'sales' ? 'Mijoz' : 'Ta’minotchi'} *</span>
              <select value={counterpartyId} onChange={(e) => setCounterpartyId(e.target.value)} required className={input}>
                <option value="">— tanlang —</option>
                {counterparties.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-fg-muted">Sana *</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className={input} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-fg-muted">{mode === 'invoice' ? 'To‘lov muddati' : 'Yetkazib berish'}</span>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={input} />
            </label>
            {mode === 'invoice' && warehouses && (
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-fg-muted">Ombor</span>
                <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className={input}>
                  {warehouses.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-fg-muted">Holat</span>
              <select value={status} onChange={(e) => setStatus(e.target.value as 'draft' | 'posted' | 'confirmed')} className={input}>
                {mode === 'invoice' ? (
                  <>
                    <option value="posted">Provodka qilinsin</option>
                    <option value="draft">Qoralama</option>
                  </>
                ) : (
                  <>
                    <option value="confirmed">Tasdiqlangan</option>
                    <option value="draft">Qoralama</option>
                  </>
                )}
              </select>
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-fg-muted">Izoh</span>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ixtiyoriy" className={input} />
            </label>
          </div>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[640px] text-left text-[13px]">
              <thead className="bg-surface-2 text-[11px] uppercase tracking-wide text-fg-subtle">
                <tr>
                  <th className="px-3 py-2 font-semibold">Mahsulot</th>
                  <th className="w-24 px-2 py-2 font-semibold">Miqdor</th>
                  <th className="w-32 px-2 py-2 font-semibold">Narx</th>
                  <th className="w-20 px-2 py-2 font-semibold">Chegirma %</th>
                  <th className="w-36 px-3 py-2 text-right font-semibold">Jami</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {lines.map((l) => {
                  const total = (Number(l.qty) || 0) * (Number(l.price) || 0) * (1 - (Number(l.discountPct) || 0) / 100);
                  return (
                    <tr key={l.key}>
                      <td className="px-3 py-1.5">
                        <select
                          value={l.productId}
                          onChange={(e) => patch(l.key, { productId: e.target.value, price: e.target.value ? String(priceOf(e.target.value)) : '' })}
                          required
                          className={input}
                        >
                          <option value="">— tanlang —</option>
                          {products.map((p) => (
                            <option key={p.value} value={p.value}>
                              {p.label} ({p.unit})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1.5">
                        <input type="number" min="0.0001" step="any" value={l.qty} onChange={(e) => patch(l.key, { qty: e.target.value })} required className={input} />
                      </td>
                      <td className="px-2 py-1.5">
                        <input type="number" min="0" step="0.01" value={l.price} onChange={(e) => patch(l.key, { price: e.target.value })} required className={input} />
                      </td>
                      <td className="px-2 py-1.5">
                        <input type="number" min="0" max="100" step="0.1" value={l.discountPct} onChange={(e) => patch(l.key, { discountPct: e.target.value })} className={input} />
                      </td>
                      <td className="tabular px-3 py-1.5 text-right font-medium text-fg">{money(total)}</td>
                      <td className="px-1 py-1.5 text-center">
                        <button type="button" onClick={() => removeLine(l.key)} className="rounded p-1 text-fg-subtle hover:bg-danger-soft hover:text-danger" aria-label="Qatorni o‘chirish">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-surface-2/60">
                <tr>
                  <td colSpan={4} className="px-3 py-2">
                    <button type="button" onClick={addLine} className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
                      <Plus className="h-3.5 w-3.5" /> Qator qo‘shish
                    </button>
                  </td>
                  <td className="tabular px-3 py-2 text-right text-sm font-semibold text-fg">{money(totals.subtotal)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-[11px] text-fg-subtle">QQS va jami summa serverda hisoblanadi. Xarid hujjatlarida tannarx narxi ko‘rsatiladi.</p>

          {isOrder && (
            <LoadingPhotoField
              file={photoFile}
              onFile={(f) => { setPhotoFile(f); setUploaded(false); setUploadError(null); }}
              vehiclePlate={vehiclePlate}
              onVehiclePlate={setVehiclePlate}
              disabled={loading || createdOrderId !== null}
              progress={progress}
              uploaded={uploaded}
              error={uploadError}
              context={{ employeeName, companyName, branchName: branches?.find((b) => b.value === branchId)?.label ?? null }}
              branchOptions={branches}
              branchId={branchId}
              onBranchId={setBranchId}
            />
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface-2/50 px-5 py-3">
          {createdOrderId ? (
            <>
              <button type="button" onClick={close} className="h-9 rounded-lg px-3 text-[13px] text-fg-muted hover:bg-surface-2">
                Yopish
              </button>
              {uploadError && photoFile && (
                <button type="button" onClick={() => void uploadPhoto(createdOrderId, photoFile)} disabled={progress !== null} className="h-9 rounded-lg border border-border px-3 text-[13px] font-medium text-fg hover:bg-surface-2 disabled:opacity-60">
                  Qayta urinish
                </button>
              )}
              <button type="button" onClick={() => { close(); router.push(`/orders/${createdOrderId}`); }} className="h-9 rounded-lg bg-brand px-4 text-[13px] font-medium text-on-brand hover:bg-brand-hover">
                Buyurtmaga o‘tish
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={close} className="h-9 rounded-lg px-3 text-[13px] text-fg-muted hover:bg-surface-2">
                Bekor qilish
              </button>
              <button type="submit" disabled={loading || progress !== null} className="h-9 rounded-lg bg-brand px-4 text-[13px] font-medium text-on-brand hover:bg-brand-hover disabled:opacity-60">
                {loading ? 'Saqlanmoqda…' : progress !== null ? `Rasm yuklanmoqda… ${progress}%` : 'Saqlash'}
              </button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
