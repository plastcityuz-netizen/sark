'use client';

/** Client-side forms that need a payload transform (cannot be defined in server components). */
import type { ReactNode } from 'react';
import { FormModal, type FormFieldSpec } from '@/components/ui/controls';

export function BomForm({ trigger, products, materials }: { trigger: ReactNode; products: Array<{ value: string; label: string }>; materials: Array<{ value: string; label: string }> }) {
  const fields: FormFieldSpec[] = [
    { name: 'productId', label: 'Tayyor mahsulot', type: 'select', required: true, options: products },
    { name: 'name', label: 'Retsept nomi', required: true },
    { name: 'outputQty', label: 'Chiqish miqdori', type: 'number', defaultValue: 1, required: true },
    { name: 'version', label: 'Versiya', defaultValue: '1.0' },
    { name: 'standardLaborHours', label: 'Mehnat soati (1 birlik uchun)', type: 'number', defaultValue: 0 },
    { name: 'standardOverheadPerUnit', label: 'Ustama xarajat (1 birlik)', type: 'money', defaultValue: 0 },
    { name: 'materialId', label: 'Asosiy xom ashyo', type: 'select', required: true, options: materials },
    { name: 'qty', label: 'Xom ashyo miqdori', type: 'number', required: true, min: 0.0001 },
    { name: 'scrapPct', label: 'Yo‘qotish %', type: 'number', defaultValue: 0 },
    { name: 'notes', label: 'Izoh', full: true },
  ];
  return (
    <FormModal
      trigger={trigger}
      title="Yangi retsept (BOM)"
      size="lg"
      fields={fields}
      endpoint="/boms"
      transform={(v) => ({
        productId: v.productId,
        name: v.name,
        version: v.version,
        notes: v.notes,
        outputQty: Number(v.outputQty),
        standardLaborHours: Number(v.standardLaborHours),
        standardOverheadPerUnit: Number(v.standardOverheadPerUnit),
        lines: [{ materialId: v.materialId, qty: Number(v.qty), scrapPct: Number(v.scrapPct) || 0 }],
      })}
    />
  );
}

/* ───────────── Manual journal entry ───────────── */

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { money } from '@/lib/format';
import { useFormValidation } from '@/lib/use-form-validation';
import { useToast } from '@/components/ui/controls';
import { DateInput, todayInTashkent } from '@/components/ui/date-input';
import { Dialog, ModalTrigger } from '@/components/ui/dialog';

interface JLine { key: number; accountId: string; debit: string; credit: string; memo: string }

export function JournalEntryForm({ accounts, trigger }: { accounts: Array<{ value: string; label: string }>; trigger: ReactNode }) {
  const router = useRouter();
  const { toast } = useToast();
  const formId = useId();
  const { formRef, validate, clear } = useFormValidation<HTMLFormElement>();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState(todayInTashkent);
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<JLine[]>([
    { key: 1, accountId: '', debit: '', credit: '', memo: '' },
    { key: 2, accountId: '', debit: '', credit: '', memo: '' },
  ]);
  const totalDebit = lines.reduce((a, l) => a + (Number(l.debit) || 0), 0);
  const totalCredit = lines.reduce((a, l) => a + (Number(l.credit) || 0), 0);
  const balanced = Math.abs(totalDebit - totalCredit) < 0.005 && totalDebit > 0;
  const patch = (key: number, c: Partial<JLine>) => setLines((p) => p.map((l) => (l.key === key ? { ...l, ...c } : l)));

  const close = () => {
    setOpen(false);
    clear();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setLoading(true);
    setError(null);
    try {
      await api.post('/journal', {
        date,
        description,
        lines: lines.filter((l) => l.accountId && (Number(l.debit) > 0 || Number(l.credit) > 0)).map((l) => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, memo: l.memo || undefined })),
      });
      toast('Provodka kiritildi');
      close();
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Xatolik');
    } finally {
      setLoading(false);
    }
  };

  const input = 'field h-9 w-full rounded-xl px-2 pr-7 text-[13px] text-fg';

  return (
    <>
      <ModalTrigger onClick={() => setOpen(true)}>{trigger}</ModalTrigger>
      <Dialog
        open={open}
        onClose={close}
        title="Qo‘lda provodka"
        description="Debet va kredit jami teng bo‘lishi shart. Yopiq davrga yozib bo‘lmaydi."
        size="3xl"
        footer={
          <>
            <button type="button" onClick={close} className="btn-secondary h-9 rounded-full px-4 text-[13px] font-medium transition">Bekor qilish</button>
            <button type="submit" form={formId} disabled={loading || !balanced} className="btn-primary h-9 rounded-full px-4 text-[13px] font-medium transition disabled:opacity-50">{loading ? 'Saqlanmoqda…' : 'Kiritish'}</button>
          </>
        }
      >
        <form id={formId} ref={formRef} noValidate onSubmit={submit} className="space-y-3">
          {error && <div className="flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-xs text-danger"><AlertCircle className="mt-0.5 h-4 w-4" />{error}</div>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div><span className="mb-1 block text-xs font-medium text-fg-muted">Sana</span><DateInput value={date} onChange={setDate} required ariaLabel="Sana" /></div>
            <label className="block sm:col-span-2"><span className="mb-1 block text-xs font-medium text-fg-muted">Izoh *</span><input value={description} onChange={(e) => setDescription(e.target.value)} required placeholder="Operatsiya mazmuni" className={input} /></label>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[600px] text-left text-[13px]">
              <thead className="bg-surface-2 text-[11px] uppercase text-fg-subtle"><tr><th className="px-3 py-2">Hisob</th><th className="w-32 px-2 py-2">Debet</th><th className="w-32 px-2 py-2">Kredit</th><th className="px-2 py-2">Izoh</th><th className="w-10" /></tr></thead>
              <tbody className="divide-y divide-border">
                {lines.map((l, i) => (
                  <tr key={l.key}>
                    <td className="px-3 py-1.5"><select value={l.accountId} onChange={(e) => patch(l.key, { accountId: e.target.value })} aria-label={`${i + 1}-qator hisobi`} className={input}><option value="">— tanlang —</option>{accounts.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select></td>
                    <td className="px-2 py-1.5"><input type="number" min="0" step="0.01" value={l.debit} onChange={(e) => patch(l.key, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} aria-label={`${i + 1}-qator debet`} className={input} /></td>
                    <td className="px-2 py-1.5"><input type="number" min="0" step="0.01" value={l.credit} onChange={(e) => patch(l.key, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} aria-label={`${i + 1}-qator kredit`} className={input} /></td>
                    <td className="px-2 py-1.5"><input value={l.memo} onChange={(e) => patch(l.key, { memo: e.target.value })} aria-label={`${i + 1}-qator izohi`} className={input} /></td>
                    <td className="px-1 py-1.5 text-center"><button type="button" onClick={() => setLines((p) => (p.length > 2 ? p.filter((x) => x.key !== l.key) : p))} className="rounded p-1 text-fg-subtle hover:text-danger" aria-label={`${i + 1}-qatorni o‘chirish`}><Trash2 className="h-4 w-4" /></button></td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-surface-2/60">
                <tr>
                  <td className="px-3 py-2"><button type="button" onClick={() => setLines((p) => [...p, { key: Date.now(), accountId: '', debit: '', credit: '', memo: '' }])} className="inline-flex items-center gap-1 text-xs font-medium text-brand"><Plus className="h-3.5 w-3.5" /> Qator</button></td>
                  <td className={`tabular px-2 py-2 text-right font-semibold ${balanced ? 'text-success' : 'text-danger'}`}>{money(totalDebit)}</td>
                  <td className={`tabular px-2 py-2 text-right font-semibold ${balanced ? 'text-success' : 'text-danger'}`}>{money(totalCredit)}</td>
                  <td colSpan={2} className="px-2 py-2 text-[11px] text-fg-subtle">{balanced ? 'Balanslangan' : 'Debet ≠ kredit'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/* ───────────── Expandable journal list ───────────── */

export interface JournalRow {
  id: string; number: string; date: string; description: string; source_type: string | null; status: string; total_debit: number; total_credit: number; created_by_name: string | null;
}

export function JournalList({ rows, canManage }: { rows: JournalRow[]; canManage: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, Array<{ id: string; account_code: string; account_name: string; debit: number; credit: number; memo: string | null }>>>({});
  const [busy, setBusy] = useState(false);

  const toggle = async (id: string) => {
    if (expanded === id) return setExpanded(null);
    setExpanded(id);
    if (!details[id]) {
      try {
        const res = await api.get<{ lines: Array<{ id: string; account_code: string; account_name: string; debit: number; credit: number; memo: string | null }> }>(`/journal/${id}`);
        setDetails((d) => ({ ...d, [id]: res.lines }));
      } catch {
        toast('Provodka qatorlarini yuklashda xatolik', 'danger');
      }
    }
  };

  const reverse = async (id: string, number: string) => {
    if (!window.confirm(`${number} provodkasi teskari qaytarilsinmi?`)) return;
    setBusy(true);
    try {
      await api.post(`/journal/${id}/reverse`, { reason: 'Teskari provodka' });
      toast('Teskari provodka kiritildi');
      router.refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Xatolik', 'danger');
    } finally {
      setBusy(false);
    }
  };

  if (!rows.length) return <p className="py-10 text-center text-sm text-fg-muted">Provodkalar topilmadi</p>;

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border bg-surface-2/80 text-[11px] uppercase tracking-wide text-fg-subtle">
            <th className="px-3 py-2">Raqam</th><th className="px-3 py-2">Sana</th><th className="px-3 py-2">Izoh</th><th className="px-3 py-2">Manba</th><th className="px-3 py-2">Holat</th><th className="px-3 py-2 text-right">Summa</th><th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <FragmentRow key={r.id} row={r} open={expanded === r.id} lines={details[r.id]} onToggle={() => void toggle(r.id)} onReverse={canManage && r.status === 'posted' ? () => void reverse(r.id, r.number) : undefined} busy={busy} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FragmentRow({ row, open, lines, onToggle, onReverse, busy }: { row: JournalRow; open: boolean; lines?: Array<{ id: string; account_code: string; account_name: string; debit: number; credit: number; memo: string | null }>; onToggle: () => void; onReverse?: () => void; busy: boolean }) {
  return (
    <>
      <tr onClick={onToggle} className="cursor-pointer border-b border-border/70 transition hover:bg-surface-2/60">
        <td className="px-3 py-2 text-[13px] font-medium text-brand">{row.number}</td>
        <td className="px-3 py-2 text-[13px]">{row.date}</td>
        <td className="max-w-md px-3 py-2 text-[13px]"><span className="line-clamp-1">{row.description}</span></td>
        <td className="px-3 py-2 text-[13px] text-fg-muted">{row.source_type ?? '—'}</td>
        <td className="px-3 py-2 text-[13px]">{row.status === 'posted' ? <span className="rounded-full bg-info-soft px-2 py-0.5 text-[11px] text-info">Kiritilgan</span> : <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11px] text-danger">Bekor</span>}</td>
        <td className="tabular px-3 py-2 text-right text-[13px] font-medium">{money(row.total_debit)}</td>
        <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>{onReverse && <button disabled={busy} onClick={onReverse} className="rounded-xl px-2 py-1 text-xs text-danger hover:bg-danger-soft">Teskari</button>}</td>
      </tr>
      {open && (
        <tr className="bg-surface-2/40">
          <td colSpan={7} className="px-6 py-3">
            {!lines ? <p className="text-xs text-fg-muted">Yuklanmoqda…</p> : (
              <table className="w-full text-[12px]">
                <thead><tr className="text-fg-subtle"><th className="py-1 text-left">Hisob</th><th className="py-1 text-left">Izoh</th><th className="py-1 text-right">Debet</th><th className="py-1 text-right">Kredit</th></tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.id} className="border-t border-border/60">
                      <td className="py-1"><span className="font-medium text-fg">{l.account_code}</span> — {l.account_name}</td>
                      <td className="py-1 text-fg-muted">{l.memo ?? ''}</td>
                      <td className="tabular py-1 text-right">{l.debit ? money(l.debit) : ''}</td>
                      <td className="tabular py-1 text-right">{l.credit ? money(l.credit) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="mt-2 text-[11px] text-fg-subtle">Kiritgan: {row.created_by_name ?? '—'}</p>
          </td>
        </tr>
      )}
    </>
  );
}

/* ───────────── Tax setting editor ───────────── */

export function TaxSettingEditor({ id, rate, deadlineDay, isVerified, sourceNote }: { id: string; rate: number; deadlineDay: number; isVerified: boolean; sourceNote: string }) {
  return (
    <FormModal
      trigger={<span className="cursor-pointer text-xs font-medium text-brand transition hover:text-brand-hover">Tahrirlash</span>}
      title="Soliq sozlamasi"
      size="sm"
      fields={[
        { name: 'rate', label: 'Stavka %', type: 'number', required: true, defaultValue: rate, min: 0, max: 100, step: 0.01 },
        { name: 'deadlineDay', label: 'Muddat kuni', type: 'number', defaultValue: deadlineDay, min: 1, max: 31 },
        { name: 'isVerified', label: 'Tasdiqlangan', type: 'checkbox', defaultValue: isVerified },
        { name: 'sourceNote', label: 'Manba izohi', defaultValue: sourceNote, full: true },
      ]}
      transform={(v) => ({ id, rate: Number(v.rate), deadlineDay: Number(v.deadlineDay), isVerified: Boolean(v.isVerified), sourceNote: v.sourceNote })}
      endpoint="/taxes/settings"
      method="PUT"
    />
  );
}
