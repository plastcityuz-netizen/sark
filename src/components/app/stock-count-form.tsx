'use client';

/** Stock count (inventarizatsiya) form with per-product counted quantities. */
import { useId, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { num } from '@/lib/format';
import { useFormValidation } from '@/lib/use-form-validation';
import { useToast } from '@/components/ui/controls';
import { DateInput, todayInTashkent } from '@/components/ui/date-input';
import { Dialog, ModalTrigger } from '@/components/ui/dialog';

export interface CountProduct {
  id: string;
  name: string;
  sku: string;
  unit: string;
  qty: number;
}

export function StockCountForm({ warehouses, products, trigger }: { warehouses: Array<{ value: string; label: string }>; products: CountProduct[]; trigger: ReactNode }) {
  const router = useRouter();
  const { toast } = useToast();
  const formId = useId();
  const { formRef, validate, clear } = useFormValidation<HTMLFormElement>();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.value ?? '');
  const [date, setDate] = useState(todayInTashkent);
  const [notes, setNotes] = useState('');
  const [counted, setCounted] = useState<Record<string, string>>({});

  const close = () => {
    setOpen(false);
    clear();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    const lines = Object.entries(counted)
      .filter(([, v]) => v !== '')
      .map(([productId, v]) => ({ productId, countedQty: Number(v) }));
    if (!lines.length) return setError('Kamida bitta mahsulot uchun haqiqiy qoldiq kiriting');
    setLoading(true);
    setError(null);
    try {
      await api.post('/stock/counts', { warehouseId, date, notes: notes || undefined, lines });
      toast('Inventarizatsiya qayd etildi');
      close();
      setCounted({});
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Xatolik');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <ModalTrigger onClick={() => setOpen(true)}>{trigger}</ModalTrigger>
      <Dialog
        open={open}
        onClose={close}
        title="Inventarizatsiya"
        description="Haqiqiy qoldiq tizim qoldig‘idan farq qilsa, farq 9040/2910 hisoblariga yoziladi."
        size="3xl"
        footer={
          <>
            <button type="button" onClick={close} className="btn-secondary h-9 rounded-full px-4 text-[13px] font-medium transition">Bekor qilish</button>
            <button type="submit" form={formId} disabled={loading} className="btn-primary h-9 rounded-full px-4 text-[13px] font-medium transition disabled:opacity-60">{loading ? 'Saqlanmoqda…' : 'Yakunlash'}</button>
          </>
        }
      >
        <form id={formId} ref={formRef} noValidate onSubmit={submit} className="space-y-3">
          {error && <div className="flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-xs text-danger"><AlertCircle className="mt-0.5 h-4 w-4" />{error}</div>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block"><span className="mb-1 block text-xs font-medium text-fg-muted">Ombor</span><select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className="field h-9 w-full rounded-xl px-2 pr-8 text-[13px]">{warehouses.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}</select></label>
            <div><span className="mb-1 block text-xs font-medium text-fg-muted">Sana</span><DateInput value={date} onChange={setDate} ariaLabel="Sana" /></div>
            <label className="block"><span className="mb-1 block text-xs font-medium text-fg-muted">Izoh</span><input value={notes} onChange={(e) => setNotes(e.target.value)} className="field h-9 w-full rounded-xl px-2 text-[13px]" /></label>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-surface-2 text-[11px] uppercase text-fg-subtle"><tr><th className="px-3 py-2">Mahsulot</th><th className="px-3 py-2 text-right">Tizimda</th><th className="px-3 py-2 text-right">Haqiqatda</th></tr></thead>
              <tbody className="divide-y divide-border">
                {products.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-1.5"><div className="font-medium text-fg">{p.name}</div><div className="text-[11px] text-fg-subtle">{p.sku}</div></td>
                    <td className="tabular px-3 py-1.5 text-right text-fg-muted">{num(p.qty, 2)} {p.unit}</td>
                    <td className="w-36 px-3 py-1.5"><input type="number" min="0" step="any" value={counted[p.id] ?? ''} onChange={(e) => setCounted((c) => ({ ...c, [p.id]: e.target.value }))} placeholder="—" aria-label={`${p.name} haqiqiy qoldiq`} className="field h-8 w-full rounded-xl px-2 text-right text-[13px]" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </form>
      </Dialog>
    </>
  );
}
