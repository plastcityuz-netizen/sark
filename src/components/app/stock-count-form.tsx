'use client';

/** Stock count (inventarizatsiya) form with per-product counted quantities. */
import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { num } from '@/lib/format';
import { useToast } from '@/components/ui/controls';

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
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.value ?? '');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [counted, setCounted] = useState<Record<string, string>>({});

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const lines = Object.entries(counted)
      .filter(([, v]) => v !== '')
      .map(([productId, v]) => ({ productId, countedQty: Number(v) }));
    if (!lines.length) return setError('Kamida bitta mahsulot uchun haqiqiy qoldiq kiriting');
    setLoading(true);
    setError(null);
    try {
      await api.post('/stock/counts', { warehouseId, date, notes: notes || undefined, lines });
      toast('Inventarizatsiya qayd etildi');
      setOpen(false);
      setCounted({});
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Xatolik');
    } finally {
      setLoading(false);
    }
  };

  if (!open) return <span onClick={() => setOpen(true)} className="inline-flex">{trigger}</span>;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/45" onClick={() => setOpen(false)} />
      <form onSubmit={submit} className="animate-fade relative z-10 flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-semibold text-fg">Inventarizatsiya</h2>
          <p className="mt-0.5 text-xs text-fg-muted">Haqiqiy qoldiq tizim qoldig‘idan farq qilsa, farq 9040/2910 hisoblariga yoziladi.</p>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {error && <div className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger"><AlertCircle className="mt-0.5 h-4 w-4" />{error}</div>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block"><span className="mb-1 block text-xs font-medium text-fg-muted">Ombor</span><select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-[13px]">{warehouses.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}</select></label>
            <label className="block"><span className="mb-1 block text-xs font-medium text-fg-muted">Sana</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-[13px]" /></label>
            <label className="block"><span className="mb-1 block text-xs font-medium text-fg-muted">Izoh</span><input value={notes} onChange={(e) => setNotes(e.target.value)} className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-[13px]" /></label>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-surface-2 text-[11px] uppercase text-fg-subtle"><tr><th className="px-3 py-2">Mahsulot</th><th className="px-3 py-2 text-right">Tizimda</th><th className="px-3 py-2 text-right">Haqiqatda</th></tr></thead>
              <tbody className="divide-y divide-border">
                {products.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-1.5"><div className="font-medium text-fg">{p.name}</div><div className="text-[11px] text-fg-subtle">{p.sku}</div></td>
                    <td className="tabular px-3 py-1.5 text-right text-fg-muted">{num(p.qty, 2)} {p.unit}</td>
                    <td className="w-36 px-3 py-1.5"><input type="number" min="0" step="any" value={counted[p.id] ?? ''} onChange={(e) => setCounted((c) => ({ ...c, [p.id]: e.target.value }))} placeholder="—" className="h-8 w-full rounded-lg border border-border bg-surface px-2 text-right text-[13px]" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-border bg-surface-2/50 px-5 py-3">
          <button type="button" onClick={() => setOpen(false)} className="h-9 rounded-lg px-3 text-[13px] text-fg-muted">Bekor qilish</button>
          <button type="submit" disabled={loading} className="h-9 rounded-lg bg-brand px-4 text-[13px] font-medium text-on-brand disabled:opacity-60">{loading ? 'Saqlanmoqda…' : 'Yakunlash'}</button>
        </div>
      </form>
    </div>
  );
}
