'use client';

/**
 * Document form with line items — used for sales/purchase invoices and orders.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { money } from '@/lib/format';
import { useFormValidation } from '@/lib/use-form-validation';
import { compressImage, evidenceFilename, takenAtOf, toBase64, uploadEvidence } from '@/lib/evidence-client';
import { LOADING_PHOTO_TITLE } from '@/lib/loading-photo';
import { useToast } from '@/components/ui/controls';
import { DateInput, todayInTashkent } from '@/components/ui/date-input';
import { Dialog, ModalTrigger, useQueryFlag } from '@/components/ui/dialog';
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
  branches, defaultBranchId, companyName, employeeName, defaultOpen = false,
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
  /** Opens the form right away (`?new=1` in the address). */
  defaultOpen?: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [requested, clearRequested] = useQueryFlag('new');
  const { formRef, validate, clear } = useFormValidation<HTMLFormElement>();
  const formId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = todayInTashkent();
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

  // a link with `?new=1` opens the form even when the component was already mounted
  useEffect(() => {
    if (requested) setOpen(true);
  }, [requested]);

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
    clear();
    clearRequested();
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
    if (!validate()) return;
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

  const input = 'field h-9 w-full rounded-xl px-2.5 pr-7 text-[13px] text-fg';
  const title = mode === 'invoice' ? (type === 'sales' ? 'Yangi sotuv hisob-fakturasi' : 'Yangi xarid hisob-fakturasi') : type === 'sales' ? 'Yangi sotuv buyurtmasi' : 'Yangi xarid buyurtmasi';

  return (
    <>
      {/* the trigger stays mounted, so focus returns to it when the form closes */}
      <ModalTrigger onClick={() => setOpen(true)}>{trigger}</ModalTrigger>
      <Dialog
        open={open}
        onClose={close}
      title={title}
      description={mode === 'invoice' ? 'Provodka, ombor harakati va QQS avtomatik hisoblanadi.' : 'Buyurtma tasdiqlangach hisob-faktura chiqarish mumkin.'}
      size="xl"
      footer={
        createdOrderId ? (
          <>
            <button type="button" onClick={close} className="h-9 rounded-xl px-3 text-[13px] text-fg-muted hover:bg-surface-2">
              Yopish
            </button>
            {uploadError && photoFile && (
              <button type="button" onClick={() => void uploadPhoto(createdOrderId, photoFile)} disabled={progress !== null} className="btn-secondary h-9 rounded-full px-3 text-[13px] font-medium text-fg transition disabled:opacity-60">
                Qayta urinish
              </button>
            )}
            <button type="button" onClick={() => { close(); router.push(`/orders/${createdOrderId}`); }} className="btn-primary h-9 rounded-full px-4 text-[13px] font-medium transition">
              Buyurtmaga o‘tish
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={close} className="h-9 rounded-xl px-3 text-[13px] text-fg-muted hover:bg-surface-2">
              Bekor qilish
            </button>
            <button type="submit" form={formId} disabled={loading || progress !== null} className="btn-primary h-9 rounded-full px-4 text-[13px] font-medium transition disabled:opacity-60">
              {loading ? 'Saqlanmoqda…' : progress !== null ? `Rasm yuklanmoqda… ${progress}%` : 'Saqlash'}
            </button>
          </>
        )
      }
    >
      <form id={formId} ref={formRef} noValidate onSubmit={submit} className="space-y-4">
        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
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
          <div className="block">
            <span className="mb-1 block text-xs font-medium text-fg-muted">Sana *</span>
            <DateInput value={date} onChange={setDate} required ariaLabel="Sana" />
          </div>
          <div className="block">
            <span className="mb-1 block text-xs font-medium text-fg-muted">{mode === 'invoice' ? 'To‘lov muddati' : 'Yetkazib berish'}</span>
            <DateInput value={dueDate} onChange={setDueDate} ariaLabel={mode === 'invoice' ? 'To‘lov muddati' : 'Yetkazib berish sanasi'} />
          </div>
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
                const product = products.find((p) => p.value === l.productId);
                const noPrice = Boolean(l.productId) && (Number(l.price) || 0) === 0;
                return (
                  <tr key={l.key}>
                    <td className="px-3 py-1.5 align-top">
                      <select
                        value={l.productId}
                        onChange={(e) => patch(l.key, { productId: e.target.value, price: e.target.value ? String(priceOf(e.target.value)) : '' })}
                        required
                        data-label="Mahsulot"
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
                    <td className="px-2 py-1.5 align-top">
                      <input type="number" min="0.0001" step="any" value={l.qty} onChange={(e) => patch(l.key, { qty: e.target.value })} required data-label="Miqdor" className={input} />
                    </td>
                    <td className="px-2 py-1.5 align-top">
                      <input type="number" min="0.01" step="0.01" value={l.price} onChange={(e) => patch(l.key, { price: e.target.value })} required data-label="Narx" className={input} />
                      {noPrice && (
                        <p className="mt-1 text-[11px] leading-4 text-warning">
                          {product && product.price === 0 ? 'Bu mahsulot uchun narx belgilanmagan — narxni kiriting.' : 'Narx 0 ga teng — tekshiring.'}
                        </p>
                      )}
                    </td>
                    <td className="px-2 py-1.5 align-top">
                      <input type="number" min="0" max="100" step="0.1" value={l.discountPct} onChange={(e) => patch(l.key, { discountPct: e.target.value })} data-label="Chegirma" className={input} />
                    </td>
                    <td className="tabular px-3 py-1.5 text-right align-top font-medium text-fg">{money(total)}</td>
                    <td className="px-1 py-1.5 text-center align-top">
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
                  <button type="button" onClick={addLine} className="inline-flex items-center gap-1 text-xs font-medium text-brand transition hover:text-brand-hover">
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
      </form>
      </Dialog>
    </>
  );
}
