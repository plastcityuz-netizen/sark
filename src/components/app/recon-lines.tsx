'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { dateUz, money } from '@/lib/format';
import { useToast } from '@/components/ui/controls';

export interface ReconLine {
  id: string;
  date: string;
  number: string;
  description: string;
  amount: number;
  is_cleared: number;
}

export function ReconLines({ reconciliationId, lines, editable }: { reconciliationId: string; lines: ReconLine[]; editable: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const toggle = async (line: ReconLine) => {
    setBusy(line.id);
    try {
      await api.post(`/reconciliations/${reconciliationId}/lines`, { lineId: line.id, cleared: !line.is_cleared });
      router.refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Xatolik', 'danger');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px]">
        <thead className="bg-surface-2 text-[11px] uppercase text-fg-subtle">
          <tr><th className="px-3 py-2">Sana</th><th className="px-3 py-2">Provodka</th><th className="px-3 py-2">Izoh</th><th className="px-3 py-2 text-right">Summa</th><th className="px-3 py-2 text-center">Mos</th></tr>
        </thead>
        <tbody className="divide-y divide-border">
          {lines.map((l) => (
            <tr key={l.id} className="hover:bg-surface-2/60">
              <td className="px-3 py-2">{dateUz(l.date)}</td>
              <td className="px-3 py-2 font-medium text-fg">{l.number}</td>
              <td className="px-3 py-2 text-fg-muted">{l.description}</td>
              <td className="tabular px-3 py-2 text-right font-medium">{money(l.amount)}</td>
              <td className="px-3 py-2 text-center">
                <button
                  disabled={!editable || busy === l.id}
                  onClick={() => void toggle(l)}
                  className={`inline-flex h-6 w-6 items-center justify-center rounded-md border transition ${l.is_cleared ? 'border-success bg-success text-on-success' : 'border-border bg-surface text-transparent'} ${editable ? 'hover:border-brand' : 'opacity-60'}`}
                  aria-label="Moslashtirish"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
              </td>
            </tr>
          ))}
          {!lines.length && <tr><td colSpan={5} className="px-3 py-8 text-center text-xs text-fg-muted">Davrda operatsiyalar yo‘q</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
