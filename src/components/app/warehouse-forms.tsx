'use client';

/**
 * Warehouse workflows: goods receipt, dispatch, transfer, storage locations and
 * warehouse master data.
 *
 * Every form posts to the API, shows the server's own error message, uploads
 * the attached files with real progress and then refreshes the server-rendered
 * history. Dispatch and transfer are confirmed in a second step because they
 * take goods out of a warehouse and cannot be undone from the UI.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowRight, Camera, CheckCircle2, FileText, Paperclip, Plus, Trash2, X } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { compressImage, formatSize, toBase64 } from '@/lib/evidence-client';
import { money, num } from '@/lib/format';
import { ACCOUNT_TYPE_LABELS } from '@/lib/labels';
import { ACCOUNT_CODES } from '@/lib/accounting/chart-of-accounts';
import { useFormValidation } from '@/lib/use-form-validation';
import { Button, Field, Input, Select, Textarea, useToast } from '@/components/ui/controls';
import { DateInput } from '@/components/ui/date-input';
import { Dialog, ModalTrigger } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/primitives';

export interface WarehouseChoice {
  value: string;
  label: string;
}
export interface ProductChoice {
  id: string;
  name: string;
  sku: string;
  unit: string;
  cost: number;
}
export interface LocationChoice {
  id: string;
  warehouseId: string;
  code: string;
  name: string | null;
}
export interface BalanceChoice {
  warehouseId: string;
  productId: string;
  qty: number;
  locationId: string | null;
}
export interface AccountChoice {
  code: string;
  name: string;
  type: string;
}

/** Account options grouped by type; the selected account stays selected. */
function AccountOptions({ accounts }: { accounts: AccountChoice[] }) {
  const groups = useMemo(() => {
    const map = new Map<string, AccountChoice[]>();
    for (const a of accounts) {
      const list = map.get(a.type) ?? [];
      list.push(a);
      map.set(a.type, list);
    }
    return [...map.entries()];
  }, [accounts]);
  return (
    <>
      {groups.map(([type, list]) => (
        <optgroup key={type} label={ACCOUNT_TYPE_LABELS[type] ?? type}>
          {list.map((a) => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
        </optgroup>
      ))}
    </>
  );
}

const errorOf = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : err instanceof Error ? err.message : fallback);

/* ───────────── Files ───────────── */

const MAX_FILES = 3;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const FILE_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.txt';
const FILE_OK = /^(image\/(jpeg|png|webp|gif|heic)|application\/pdf|application\/vnd\.openxmlformats-officedocument\.[a-z.]+|application\/msword|application\/vnd\.ms-excel|text\/plain)$/i;

function validateFile(file: File): string | null {
  if (file.size === 0) return `${file.name}: fayl bo‘sh`;
  if (file.size > MAX_FILE_BYTES) return `${file.name}: hajmi 8 MB dan oshmasligi kerak`;
  if (!FILE_OK.test(file.type) && !/\.(jpe?g|png|webp|gif|heic|pdf|docx?|xlsx?|txt)$/i.test(file.name)) {
    return `${file.name}: faqat rasm, PDF, Word, Excel yoki matn faylini biriktirish mumkin`;
  }
  return null;
}

/** Picks documents and photos for a warehouse document. */
export function FilesField({ files, onChange }: { files: File[]; onChange: (files: File[]) => void }) {
  const [error, setError] = useState<string | null>(null);

  const add = (list: FileList | null) => {
    if (!list?.length) return;
    const next = [...files];
    for (const file of Array.from(list)) {
      const invalid = validateFile(file);
      if (invalid) {
        setError(invalid);
        continue;
      }
      if (next.length >= MAX_FILES) {
        setError(`Bir hujjatga ${MAX_FILES} tagacha fayl biriktirish mumkin`);
        break;
      }
      next.push(file);
      setError(null);
    }
    onChange(next);
  };

  return (
    <div className="rounded-xl border border-dashed border-border bg-surface-2/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="btn-secondary relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-fg transition">
          <Paperclip className="h-3.5 w-3.5" />
          Fayl biriktirish
          <input type="file" multiple accept={FILE_ACCEPT} className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        </label>
        <label className="btn-secondary relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-fg transition">
          <Camera className="h-3.5 w-3.5" />
          Rasm olish
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        </label>
        <span className="text-[11px] text-fg-subtle">Hujjat yoki rasm, 8 MB gacha, {MAX_FILES} tagacha</span>
      </div>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      {files.length > 0 && (
        <ul className="mt-2 space-y-1">
          {files.map((file, i) => (
            <li key={`${file.name}-${file.size}-${i}`} className="flex items-center justify-between gap-2 rounded-xl bg-surface px-2.5 py-1.5 text-xs">
              <span className="flex min-w-0 items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
                <span className="truncate text-fg">{file.name}</span>
                <span className="shrink-0 text-fg-subtle">{formatSize(file.size)}</span>
              </span>
              <button type="button" onClick={() => onChange(files.filter((_, j) => j !== i))} className="rounded p-1 text-fg-subtle hover:bg-surface-2 hover:text-danger" aria-label={`${file.name} faylini olib tashlash`}>
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** POST with a real upload-progress callback. */
function postWithProgress<T>(url: string, payload: unknown, onProgress?: (percent: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(Math.min(100, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      let json: { data?: T; error?: { code?: string; message?: string } } = {};
      try {
        json = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch {
        // a proxy error page, not JSON
      }
      if (xhr.status >= 200 && xhr.status < 300 && !json.error) {
        onProgress?.(100);
        resolve(json.data as T);
        return;
      }
      reject(new ApiError(xhr.status || 500, json.error?.code ?? 'ERROR', json.error?.message ?? `So‘rov xatosi (${xhr.status})`));
    };
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK_ERROR', 'Tarmoq xatosi — fayl yuklanmadi'));
    xhr.send(JSON.stringify(payload));
  });
}

/**
 * Uploads the files of a warehouse document. Images are compressed in the
 * browser first. Returns the names that could not be uploaded.
 */
async function uploadFiles(url: string, files: File[], onProgress?: (percent: number) => void): Promise<string[]> {
  const failed: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    try {
      let blob: Blob = file;
      let mimeType = file.type || 'application/octet-stream';
      let filename = file.name;
      if (mimeType.startsWith('image/')) {
        blob = (await compressImage(file)).blob;
        mimeType = 'image/jpeg';
        filename = `${file.name.replace(/\.[^.]+$/, '') || 'rasm'}.jpg`;
      }
      const dataBase64 = await toBase64(blob);
      await postWithProgress(url, { kind: mimeType.startsWith('image/') ? 'photo' : 'document', filename, mimeType, dataBase64 }, (p) =>
        onProgress?.(Math.round(((i + p / 100) / files.length) * 100)),
      );
    } catch {
      failed.push(file.name);
    }
  }
  return failed;
}

/* ───────────── Receipt / dispatch ───────────── */

interface LineDraft {
  productId: string;
  qty: string;
  unitCost: string;
  locationId: string;
}
const emptyLine = (): LineDraft => ({ productId: '', qty: '', unitCost: '', locationId: '' });

export function StockOperationForm({
  kind, warehouses, products, locations, balances, counterparties, accounts, today, defaultWarehouseId,
}: {
  kind: 'receipt' | 'dispatch';
  warehouses: WarehouseChoice[];
  products: ProductChoice[];
  locations: LocationChoice[];
  balances: BalanceChoice[];
  counterparties: WarehouseChoice[];
  /** Counter account of the ledger entry. */
  accounts: AccountChoice[];
  today: string;
  defaultWarehouseId?: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const isReceipt = kind === 'receipt';
  const [warehouseId, setWarehouseId] = useState(defaultWarehouseId || warehouses[0]?.value || '');
  const [date, setDate] = useState(today);
  const [counterpartyId, setCounterpartyId] = useState('');
  const [offset, setOffset] = useState(() => {
    const preferred = isReceipt ? ACCOUNT_CODES.payable : ACCOUNT_CODES.cogsFinished;
    return accounts.some((a) => a.code === preferred) ? preferred : accounts[0]?.code ?? '';
  });
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [review, setReview] = useState(false);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const warehouseLocations = useMemo(() => locations.filter((l) => l.warehouseId === warehouseId), [locations, warehouseId]);
  const onHand = (productId: string) => balances.find((b) => b.warehouseId === warehouseId && b.productId === productId)?.qty ?? 0;

  const setLine = (i: number, patch: Partial<LineDraft>) => setLines((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pickProduct = (i: number, productId: string) => {
    const product = productById.get(productId);
    const stored = balances.find((b) => b.warehouseId === warehouseId && b.productId === productId)?.locationId ?? '';
    setLine(i, { productId, unitCost: isReceipt && product ? String(product.cost) : '', locationId: stored });
  };

  const resolved = lines.map((l) => {
    const product = productById.get(l.productId);
    const qty = Number(l.qty);
    const unitCost = isReceipt ? (l.unitCost === '' ? product?.cost ?? 0 : Number(l.unitCost)) : product?.cost ?? 0;
    return { ...l, product, qty: Number.isFinite(qty) ? qty : 0, unitCost: Number.isFinite(unitCost) ? unitCost : 0, available: product ? onHand(product.id) : 0 };
  });
  const total = resolved.reduce((a, l) => a + l.qty * l.unitCost, 0);

  const validate = (): string | null => {
    if (!warehouseId) return 'Omborni tanlang';
    if (!date) return 'Sanani kiriting';
    if (!lines.length) return 'Kamida bitta mahsulot kiriting';
    const seen = new Set<string>();
    for (const [i, l] of resolved.entries()) {
      if (!l.product) return `${i + 1}-qator: mahsulotni tanlang`;
      if (seen.has(l.productId)) return `“${l.product.name}” ikki marta kiritilgan — bitta qatorda birlashtiring`;
      seen.add(l.productId);
      if (!(l.qty > 0)) return `${i + 1}-qator: miqdor 0 dan katta bo‘lishi kerak`;
      if (isReceipt && l.unitCost < 0) return `${i + 1}-qator: tannarx manfiy bo‘lmasligi kerak`;
      if (!isReceipt && l.qty > l.available + 1e-9) {
        return `“${l.product.name}” omborda ${num(l.available, 2)} ${l.product.unit} bor, ${num(l.qty, 2)} so‘ralmoqda`;
      }
    }
    return null;
  };

  const submit = async () => {
    const invalid = validate();
    if (invalid) {
      setError(invalid);
      setReview(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const op = await api.post<{ id: string; number: string }>(isReceipt ? '/stock/receipts' : '/stock/dispatches', {
        warehouseId,
        date,
        counterpartyId: counterpartyId || null,
        offsetAccountCode: offset,
        description: description || undefined,
        lines: resolved.map((l) => ({ productId: l.productId, qty: l.qty, unitCost: isReceipt ? l.unitCost : undefined, locationId: l.locationId || null })),
      });
      let failed: string[] = [];
      if (files.length) {
        setProgress(0);
        failed = await uploadFiles(`/api/stock/operations/${op.id}/documents`, files, setProgress);
      }
      toast(`${isReceipt ? 'Qabul qilish' : 'Jo‘natish'} ${op.number} qayd etildi`);
      if (failed.length) toast(`Hujjat saqlandi, lekin fayl yuklanmadi: ${failed.join(', ')}`, 'danger');
      setLines([emptyLine()]);
      setFiles([]);
      setDescription('');
      setCounterpartyId('');
      setReview(false);
      router.refresh();
    } catch (err) {
      setError(errorOf(err, 'Xatolik yuz berdi'));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const invalid = validate();
    if (invalid) return setError(invalid);
    setError(null);
    // taking goods out is confirmed first
    if (!isReceipt) setReview(true);
    else void submit();
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Ombor" required>
          <Select value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); setLines((prev) => prev.map((l) => ({ ...l, locationId: '' }))); setReview(false); }}>
            {warehouses.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
          </Select>
        </Field>
        <Field label="Sana" required>
          <DateInput value={date} onChange={setDate} />
        </Field>
        <Field label={isReceipt ? 'Ta’minotchi' : 'Mijoz'} hint="Ixtiyoriy">
          <Select value={counterpartyId} onChange={(e) => setCounterpartyId(e.target.value)}>
            <option value="">— tanlanmagan —</option>
            {counterparties.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </Field>
        <Field label="Buxgalteriya hisobi" hint={isReceipt ? 'Kreditlanadi' : 'Debetlanadi'}>
          <Select value={offset} onChange={(e) => setOffset(e.target.value)}>
            <AccountOptions accounts={accounts} />
          </Select>
        </Field>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-fg-muted">Mahsulotlar</span>
          <Button type="button" size="sm" variant="ghost" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setLines((prev) => [...prev, emptyLine()])}>
            Qator qo‘shish
          </Button>
        </div>
        {lines.map((draft, i) => {
          // the inputs show what the user typed (raw text); `line` holds the parsed values
          const line = resolved[i];
          return (
          <div key={i} className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-surface-2/30 p-3 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-4">
              <Field label="Mahsulot">
                <Select value={draft.productId} onChange={(e) => pickProduct(i, e.target.value)}>
                  <option value="">— tanlang —</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
                </Select>
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label={`Miqdor${line.product ? ` (${line.product.unit})` : ''}`}>
                <Input type="number" min="0" step="any" inputMode="decimal" placeholder="0" value={draft.qty} onChange={(e) => setLine(i, { qty: e.target.value })} className="text-right" />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="Tannarx">
                {isReceipt ? (
                  <Input type="number" min="0" step="any" inputMode="decimal" placeholder="0" value={draft.unitCost} onChange={(e) => setLine(i, { unitCost: e.target.value })} className="text-right" />
                ) : (
                  <div className="tabular flex h-9 items-center justify-end rounded-xl border border-border bg-surface-2/40 px-3 text-[13px] text-fg-muted">
                    {line.product ? money(line.unitCost, false) : '—'}
                  </div>
                )}
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Joy (stellaj)">
                <Select value={draft.locationId} onChange={(e) => setLine(i, { locationId: e.target.value })}>
                  <option value="">— belgilanmagan —</option>
                  {warehouseLocations.map((l) => <option key={l.id} value={l.id}>{l.code}{l.name ? ` — ${l.name}` : ''}</option>)}
                </Select>
              </Field>
            </div>
            <div className="flex items-center justify-between gap-2 sm:col-span-1 sm:justify-end">
              <span className="text-[11px] text-fg-subtle sm:hidden">
                {line.product ? (isReceipt ? `Jami ${money(line.qty * line.unitCost)}` : `Mavjud ${num(line.available, 2)} ${line.product.unit}`) : ''}
              </span>
              <button
                type="button"
                onClick={() => setLines((prev) => prev.filter((_, j) => j !== i))}
                disabled={lines.length === 1}
                className="rounded-xl p-2 text-fg-subtle hover:bg-surface-2 hover:text-danger disabled:opacity-40"
                aria-label={`${i + 1}-qatorni o‘chirish`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            {line.product && (
              <div className="hidden text-[11px] text-fg-subtle sm:col-span-12 sm:flex sm:justify-between">
                <span>{isReceipt ? `Summa: ${money(line.qty * line.unitCost)}` : `Omborda: ${num(line.available, 2)} ${line.product.unit}, chiqimdan keyin ${num(line.available - line.qty, 2)} ${line.product.unit}`}</span>
                {draft.locationId && <span>Joy: {warehouseLocations.find((l) => l.id === draft.locationId)?.code}</span>}
              </div>
            )}
          </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Field label="Izoh">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder={isReceipt ? 'Yetkazib berish shartnomasi yoki akt raqami' : 'Jo‘natish sababi yoki hujjat raqami'} className="min-h-16" />
        </Field>
        <div>
          <span className="mb-1 block text-xs font-medium text-fg-muted">Hujjat va rasm</span>
          <FilesField files={files} onChange={setFiles} />
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {progress !== null && (
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-fg-muted"><span>Fayllar yuklanmoqda…</span><span>{progress}%</span></div>
          <Progress value={progress} />
        </div>
      )}

      {review ? (
        <div className="rounded-xl border border-warning/40 bg-warning-soft p-4">
          <div className="text-sm font-semibold text-fg">Jo‘natishni tasdiqlang</div>
          <p className="mt-1 text-xs text-fg-muted">
            {warehouses.find((w) => w.value === warehouseId)?.label} omboridan {resolved.length} ta pozitsiya, jami {money(total)} chiqim qilinadi. Amalni bekor qilib bo‘lmaydi.
          </p>
          <ul className="mt-2 space-y-1 text-xs text-fg">
            {resolved.map((l) => (
              <li key={l.productId} className="flex justify-between gap-3">
                <span className="min-w-0 truncate">{l.product?.name}</span>
                <span className="tabular shrink-0">{num(l.qty, 2)} {l.product?.unit}, qoladi {num(l.available - l.qty, 2)}</span>
              </li>
            ))}
          </ul>
          {files.length > 0 && <p className="mt-2 text-[11px] text-fg-subtle">{files.length} ta fayl biriktiriladi.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" variant="ghost" onClick={() => setReview(false)} disabled={busy}>
              Orqaga
            </Button>
            <Button type="button" onClick={() => void submit()} loading={busy} icon={<CheckCircle2 className="h-3.5 w-3.5" />}>
              Tasdiqlash va jo‘natish
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="tabular text-xs text-fg-muted">Jami: <b className="text-fg">{money(total)}</b></span>
          <Button type="submit" loading={busy}>
            {isReceipt ? 'Qabul qilishni qayd etish' : 'Jo‘natishni qayd etish'}
          </Button>
        </div>
      )}
    </form>
  );
}

/* ───────────── Transfer ───────────── */

interface TransferLineDraft {
  productId: string;
  qty: string;
  toLocationId: string;
}

export function TransferForm({ warehouses, products, locations, balances, today }: {
  warehouses: WarehouseChoice[];
  products: ProductChoice[];
  locations: LocationChoice[];
  balances: BalanceChoice[];
  today: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [fromId, setFromId] = useState(warehouses[0]?.value ?? '');
  const [toId, setToId] = useState(warehouses[1]?.value ?? '');
  const [date, setDate] = useState(today);
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<TransferLineDraft[]>([{ productId: '', qty: '', toLocationId: '' }]);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [review, setReview] = useState(false);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const toLocations = useMemo(() => locations.filter((l) => l.warehouseId === toId), [locations, toId]);
  const onHand = (productId: string) => balances.find((b) => b.warehouseId === fromId && b.productId === productId)?.qty ?? 0;
  const setLine = (i: number, patch: Partial<TransferLineDraft>) => setLines((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const resolved = lines.map((l) => {
    const product = productById.get(l.productId);
    const qty = Number(l.qty);
    return { ...l, product, qty: Number.isFinite(qty) ? qty : 0, available: product ? onHand(product.id) : 0 };
  });
  const total = resolved.reduce((a, l) => a + l.qty * (l.product?.cost ?? 0), 0);

  const validate = (): string | null => {
    if (!fromId || !toId) return 'Ikkala omborni tanlang';
    if (fromId === toId) return 'Yuboruvchi va qabul qiluvchi ombor bir xil bo‘lmasligi kerak';
    if (!date) return 'Sanani kiriting';
    const seen = new Set<string>();
    for (const [i, l] of resolved.entries()) {
      if (!l.product) return `${i + 1}-qator: mahsulotni tanlang`;
      if (seen.has(l.productId)) return `“${l.product.name}” ikki marta kiritilgan`;
      seen.add(l.productId);
      if (!(l.qty > 0)) return `${i + 1}-qator: miqdor 0 dan katta bo‘lishi kerak`;
      if (l.qty > l.available + 1e-9) return `“${l.product.name}” yuboruvchi omborda ${num(l.available, 2)} ${l.product.unit} bor`;
    }
    return null;
  };

  const submit = async () => {
    const invalid = validate();
    if (invalid) {
      setError(invalid);
      setReview(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const op = await api.post<{ id: string; number: string }>('/stock/transfers', {
        date,
        fromWarehouseId: fromId,
        toWarehouseId: toId,
        description: description || undefined,
        lines: resolved.map((l) => ({ productId: l.productId, qty: l.qty, toLocationId: l.toLocationId || null })),
      });
      let failed: string[] = [];
      if (files.length) {
        setProgress(0);
        failed = await uploadFiles(`/api/stock/operations/${op.id}/documents`, files, setProgress);
      }
      toast(`O‘tkazma ${op.number} qayd etildi`);
      if (failed.length) toast(`O‘tkazma saqlandi, lekin fayl yuklanmadi: ${failed.join(', ')}`, 'danger');
      setLines([{ productId: '', qty: '', toLocationId: '' }]);
      setFiles([]);
      setDescription('');
      setReview(false);
      router.refresh();
    } catch (err) {
      setError(errorOf(err, 'Xatolik yuz berdi'));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const invalid = validate();
        if (invalid) return setError(invalid);
        setError(null);
        setReview(true);
      }}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Qayerdan" required>
          <Select value={fromId} onChange={(e) => { setFromId(e.target.value); setReview(false); }}>
            {warehouses.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
          </Select>
        </Field>
        <Field label="Qayerga" required>
          <Select value={toId} onChange={(e) => { setToId(e.target.value); setLines((prev) => prev.map((l) => ({ ...l, toLocationId: '' }))); setReview(false); }}>
            {warehouses.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
          </Select>
        </Field>
        <Field label="Sana" required>
          <DateInput value={date} onChange={setDate} />
        </Field>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-fg-muted">Mahsulotlar</span>
          <Button type="button" size="sm" variant="ghost" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setLines((prev) => [...prev, { productId: '', qty: '', toLocationId: '' }])}>
            Qator qo‘shish
          </Button>
        </div>
        {lines.map((draft, i) => {
          const line = resolved[i];
          return (
          <div key={i} className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-surface-2/30 p-3 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-5">
              <Field label="Mahsulot">
                <Select value={draft.productId} onChange={(e) => setLine(i, { productId: e.target.value })}>
                  <option value="">— tanlang —</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
                </Select>
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label={`Miqdor${line.product ? ` (${line.product.unit})` : ''}`}>
                <Input type="number" min="0" step="any" inputMode="decimal" placeholder="0" value={draft.qty} onChange={(e) => setLine(i, { qty: e.target.value })} className="text-right" />
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Qabul qiluvchi joy">
                <Select value={draft.toLocationId} onChange={(e) => setLine(i, { toLocationId: e.target.value })}>
                  <option value="">— belgilanmagan —</option>
                  {toLocations.map((l) => <option key={l.id} value={l.id}>{l.code}{l.name ? ` — ${l.name}` : ''}</option>)}
                </Select>
              </Field>
            </div>
            <div className="flex items-center justify-between gap-2 sm:col-span-1 sm:justify-end">
              <span className="text-[11px] text-fg-subtle sm:hidden">{line.product ? `Mavjud ${num(line.available, 2)} ${line.product.unit}` : ''}</span>
              <button type="button" onClick={() => setLines((prev) => prev.filter((_, j) => j !== i))} disabled={lines.length === 1} className="rounded-xl p-2 text-fg-subtle hover:bg-surface-2 hover:text-danger disabled:opacity-40" aria-label={`${i + 1}-qatorni o‘chirish`}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            {line.product && (
              <div className="hidden text-[11px] text-fg-subtle sm:col-span-12 sm:block">
                Yuboruvchi omborda: {num(line.available, 2)} {line.product.unit}, o‘tkazmadan keyin {num(line.available - line.qty, 2)} {line.product.unit}
              </div>
            )}
          </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Field label="Izoh">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="O‘tkazma sababi" className="min-h-16" />
        </Field>
        <div>
          <span className="mb-1 block text-xs font-medium text-fg-muted">Hujjat va rasm</span>
          <FilesField files={files} onChange={setFiles} />
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {progress !== null && (
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-fg-muted"><span>Fayllar yuklanmoqda…</span><span>{progress}%</span></div>
          <Progress value={progress} />
        </div>
      )}

      {review ? (
        <div className="rounded-xl border border-warning/40 bg-warning-soft p-4">
          <div className="text-sm font-semibold text-fg">O‘tkazmani tasdiqlang</div>
          <p className="mt-1 text-xs text-fg-muted">
            <span>{warehouses.find((w) => w.value === fromId)?.label}</span>
            <ArrowRight className="inline h-3.5 w-3.5 align-text-bottom" aria-hidden />
            <span>{warehouses.find((w) => w.value === toId)?.label}</span>: {resolved.length} ta pozitsiya, {money(total)} qiymatida.
          </p>
          <ul className="mt-2 space-y-1 text-xs text-fg">
            {resolved.map((l) => (
              <li key={l.productId} className="flex justify-between gap-3">
                <span className="min-w-0 truncate">{l.product?.name}</span>
                <span className="tabular shrink-0">{num(l.qty, 2)} {l.product?.unit}, manbada qoladi {num(l.available - l.qty, 2)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" variant="ghost" onClick={() => setReview(false)} disabled={busy}>
              Orqaga
            </Button>
            <Button type="button" onClick={() => void submit()} loading={busy} icon={<CheckCircle2 className="h-3.5 w-3.5" />}>
              Tasdiqlash va o‘tkazish
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="tabular text-xs text-fg-muted">Qiymat: <b className="text-fg">{money(total)}</b></span>
          <Button type="submit">O‘tkazmani qayd etish</Button>
        </div>
      )}
    </form>
  );
}

/* ───────────── Storage locations ───────────── */

export interface LocationRow {
  id: string;
  warehouse_id: string;
  code: string;
  name: string | null;
  product_count: number;
}

export function LocationsModal({ warehouseId, warehouseName, initial, canManage, trigger, triggerTitle }: {
  warehouseId: string;
  warehouseName: string;
  initial: LocationRow[];
  canManage: boolean;
  trigger: ReactNode;
  /** Tooltip of the trigger. */
  triggerTitle?: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { formRef, validate } = useFormValidation<HTMLFormElement>();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(initial);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.post<{ id: string; code: string }>(`/warehouses/${warehouseId}/locations`, { code, name: name || null });
      setRows((prev) => [...prev, { id: created.id, warehouse_id: warehouseId, code: created.code, name: name || null, product_count: 0 }]);
      setCode('');
      setName('');
      toast(`“${created.code}” joyi qo‘shildi`);
      router.refresh();
    } catch (err) {
      setError(errorOf(err, 'Xatolik'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row: LocationRow) => {
    setBusy(true);
    setError(null);
    try {
      await api.del(`/locations/${row.id}`);
      setRows((prev) => prev.filter((r) => r.id !== row.id));
      toast(`“${row.code}” joyi o‘chirildi`);
      router.refresh();
    } catch (err) {
      setError(errorOf(err, 'Xatolik'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ModalTrigger onClick={() => { setRows(initial); setError(null); setOpen(true); }} title={triggerTitle}>{trigger}</ModalTrigger>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Joylar — ${warehouseName}`} description="Stellaj va joy kodlari. Bandlik — mahsulot turgan joylar ulushi." size="md">
        <div className="space-y-4">
          {rows.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-fg-muted">
              Bu omborda joylar belgilanmagan. Kod qo‘shing — masalan R-01, F-02.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {rows.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-mono font-medium text-fg">{row.code}</span>
                    {row.name && <span className="ml-2 text-fg-muted">{row.name}</span>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={row.product_count > 0 ? 'text-fg-muted' : 'text-success'}>{row.product_count > 0 ? `${row.product_count} ta mahsulot` : 'bo‘sh'}</span>
                    {canManage && (
                      <button type="button" onClick={() => void remove(row)} disabled={busy} className="rounded p-1 text-fg-subtle hover:bg-surface-2 hover:text-danger" aria-label={`${row.code} joyini o‘chirish`}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {canManage && (
            <form ref={formRef} noValidate onSubmit={add} className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-4">
                <Field label="Kod" required>
                  <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="R-05" required maxLength={16} />
                </Field>
              </div>
              <div className="sm:col-span-5">
                <Field label="Nomi">
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Zaxira stellaj" />
                </Field>
              </div>
              <div className="sm:col-span-3">
                <Button type="submit" loading={busy} className="w-full">Qo‘shish</Button>
              </div>
            </form>
          )}
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        </div>
      </Dialog>
    </>
  );
}

/* ───────────── Warehouse master data ───────────── */

export interface WarehouseDraft {
  id?: string;
  name: string;
  code: string;
  type: string;
  branchId: string;
  address: string;
  managerEmployeeId: string;
}

export function WarehouseModal({ initial, types, branches, managers, trigger, triggerLabel }: {
  initial?: WarehouseDraft;
  types: Array<{ value: string; label: string }>;
  branches: WarehouseChoice[];
  managers: WarehouseChoice[];
  trigger: ReactNode;
  /** Name and tooltip of the trigger when it has no text of its own (an icon). */
  triggerLabel?: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { formRef, validate, clear } = useFormValidation<HTMLFormElement>();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<WarehouseDraft>(initial ?? { name: '', code: '', type: 'main', branchId: '', address: '', managerEmployeeId: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editing = Boolean(initial?.id);

  const close = () => {
    setOpen(false);
    clear();
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setBusy(true);
    setError(null);
    try {
      const payload = {
        name: values.name,
        code: values.code || undefined,
        type: values.type,
        branchId: values.branchId || null,
        address: values.address,
        managerEmployeeId: values.managerEmployeeId || null,
      };
      if (editing) await api.patch(`/warehouses/${initial!.id}`, payload);
      else await api.post('/warehouses', payload);
      toast(editing ? 'Ombor saqlandi' : 'Ombor qo‘shildi');
      close();
      router.refresh();
    } catch (err) {
      setError(errorOf(err, 'Xatolik'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ModalTrigger
        onClick={() => {
          setValues(initial ?? { name: '', code: '', type: 'main', branchId: '', address: '', managerEmployeeId: '' });
          setError(null);
          setOpen(true);
        }}
        title={triggerLabel}
        ariaLabel={triggerLabel}
      >
        {trigger}
      </ModalTrigger>
      <Dialog open={open} onClose={close} title={editing ? 'Omborni tahrirlash' : 'Yangi ombor'} size="md">
        <form ref={formRef} noValidate onSubmit={save} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Nomi" required>
              <Input value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} required placeholder="Xom ashyo ombori" />
            </Field>
            <Field label="Kod" hint={editing ? undefined : 'Bo‘sh qoldirilsa avtomatik'}>
              <Input value={values.code} onChange={(e) => setValues({ ...values, code: e.target.value })} placeholder="WH-04" />
            </Field>
            <Field label="Tur">
              <Select value={values.type} onChange={(e) => setValues({ ...values, type: e.target.value })}>
                {types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </Field>
            <Field label="Filial">
              <Select value={values.branchId} onChange={(e) => setValues({ ...values, branchId: e.target.value })}>
                <option value="">— tanlanmagan —</option>
                {branches.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
              </Select>
            </Field>
            <Field label="Mudir">
              <Select value={values.managerEmployeeId} onChange={(e) => setValues({ ...values, managerEmployeeId: e.target.value })}>
                <option value="">— tayinlanmagan —</option>
                {managers.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </Select>
            </Field>
            <Field label="Manzil">
              <Input value={values.address} onChange={(e) => setValues({ ...values, address: e.target.value })} placeholder="Toshkent sh., ..." />
            </Field>
          </div>
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={close}>Bekor qilish</Button>
            <Button type="submit" loading={busy}>Saqlash</Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/* ───────────── Inline location assignment ───────────── */

export function BalanceLocationSelect({ warehouseId, productId, value, locations }: {
  warehouseId: string;
  productId: string;
  value: string;
  locations: LocationChoice[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [current, setCurrent] = useState(value);
  const [busy, setBusy] = useState(false);
  const lastProp = useRef(value);
  useEffect(() => {
    const previous = lastProp.current;
    lastProp.current = value;
    // The server sent a new value: take it unless the user has already picked
    // something else that this (possibly late) response does not know about.
    setCurrent((cur) => (cur === previous ? value : cur));
  }, [value]);

  const change = async (next: string) => {
    const before = current;
    setCurrent(next);
    setBusy(true);
    try {
      await api.patch('/stock/balances/location', { warehouseId, productId, locationId: next || null });
      toast('Joy saqlandi');
      router.refresh();
    } catch (err) {
      setCurrent(before);
      toast(errorOf(err, 'Joyni saqlab bo‘lmadi'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <select
      value={current}
      disabled={busy}
      onChange={(e) => void change(e.target.value)}
      aria-label="Joy"
      className="field h-8 rounded-xl px-2 pr-8 text-xs text-fg disabled:opacity-60"
    >
      <option value="">—</option>
      {locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}
    </select>
  );
}

/* ───────────── Files of a stock count ───────────── */

export function CountDocuments({ countId, documents, canManage }: {
  countId: string;
  documents: Array<{ id: string; filename: string; size: number; kind: string }>;
  canManage: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    const files = Array.from(list).slice(0, MAX_FILES);
    for (const file of files) {
      const invalid = validateFile(file);
      if (invalid) return toast(invalid, 'danger');
    }
    setBusy(true);
    setProgress(0);
    const failed = await uploadFiles(`/api/stock/counts/${countId}/documents`, files, setProgress);
    setBusy(false);
    setProgress(null);
    if (failed.length) toast(`Yuklanmadi: ${failed.join(', ')}`, 'danger');
    else toast('Fayl biriktirildi');
    router.refresh();
  };

  const remove = async (id: string) => {
    setBusy(true);
    try {
      await api.del(`/stock/documents/${id}`);
      toast('Fayl o‘chirildi');
      router.refresh();
    } catch (err) {
      toast(errorOf(err, 'Xatolik'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {documents.length > 0 && (
        <ul className="space-y-1">
          {documents.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-2 rounded-xl bg-surface-2/40 px-2.5 py-1.5 text-xs">
              <a href={`/api/stock/documents/${d.id}`} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1.5 text-brand transition hover:text-brand-hover">
                <FileText className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{d.filename}</span>
                <span className="shrink-0 text-fg-subtle">{formatSize(d.size)}</span>
              </a>
              {canManage && (
                <button type="button" onClick={() => void remove(d.id)} disabled={busy} className="rounded p-1 text-fg-subtle hover:text-danger" aria-label={`${d.filename} faylini o‘chirish`}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <label className="btn-secondary relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-fg transition">
          <Paperclip className="h-3.5 w-3.5" />
          {busy ? 'Yuklanmoqda…' : 'Fayl biriktirish'}
          <input type="file" multiple accept={FILE_ACCEPT} className="sr-only" disabled={busy} onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
        </label>
      )}
      {progress !== null && <Progress value={progress} />}
    </div>
  );
}
