'use client';

/**
 * Payment form: incoming / outgoing / transfer with automatic allocation to
 * the counterparty's open invoices (oldest due date first).
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { dateUz, money } from '@/lib/format';
import { PAYMENT_KIND_LABELS, PAYMENT_METHOD_LABELS } from '@/lib/labels';
import { useToast } from '@/components/ui/controls';

export interface PayOption {
  value: string;
  label: string;
}

export interface OpenInvoice {
  id: string;
  number: string;
  dueDate: string;
  outstanding: number;
  counterpartyId: string;
}

export function PaymentForm({
  cashAccounts, customers, suppliers, openInvoices, trigger, defaultDirection = 'in', taxPeriods = [], expenseAccounts = [],
}: {
  cashAccounts: PayOption[];
  customers: PayOption[];
  suppliers: PayOption[];
  openInvoices: OpenInvoice[];
  trigger: ReactNode;
  defaultDirection?: 'in' | 'out';
  taxPeriods?: Array<{ id: string; label: string; outstanding: number }>;
  expenseAccounts?: PayOption[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [direction, setDirection] = useState<'in' | 'out'>(defaultDirection);
  const [kind, setKind] = useState(defaultDirection === 'in' ? 'customer_payment' : 'supplier_payment');
  const [counterpartyId, setCounterpartyId] = useState('');
  const [cashAccountId, setCashAccountId] = useState(cashAccounts[0]?.value ?? '');
  const [toCashAccountId, setToCashAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState('bank_transfer');
  const [reference, setReference] = useState('');
  const [description, setDescription] = useState('');
  const [taxPeriodId, setTaxPeriodId] = useState('');
  const [expenseAccountId, setExpenseAccountId] = useState('');

  const isTransfer = kind === 'transfer';
  const isTax = kind === 'tax';
  const needsCounterparty = kind === 'customer_payment' || kind === 'supplier_payment' || kind === 'advance';
  const counterparties = direction === 'in' ? customers : suppliers;

  const candidateInvoices = useMemo(
    () => openInvoices.filter((i) => (needsCounterparty && counterpartyId ? i.counterpartyId === counterpartyId : false)).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [openInvoices, counterpartyId, needsCounterparty],
  );

  const allocations = useMemo(() => {
    let remaining = Number(amount) || 0;
    const out: Array<{ invoiceId: string; amount: number }> = [];
    for (const inv of candidateInvoices) {
      if (remaining <= 0.01) break;
      const a = Math.min(remaining, inv.outstanding);
      out.push({ invoiceId: inv.id, amount: Math.round(a * 100) / 100 });
      remaining -= a;
    }
    return out;
  }, [amount, candidateInvoices]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await api.post<{ pendingApproval?: boolean; payment?: { id: string } }>('/payments', {
        date,
        direction,
        kind,
        counterpartyType: needsCounterparty ? (direction === 'in' ? 'customer' : 'supplier') : null,
        counterpartyId: needsCounterparty ? counterpartyId || null : null,
        cashAccountId,
        toCashAccountId: isTransfer ? toCashAccountId : null,
        amount: Number(amount),
        method,
        reference: reference || undefined,
        description: description || undefined,
        taxPeriodId: isTax ? taxPeriodId || null : null,
        expenseAccountId: expenseAccountId || null,
        allocations,
      });
      toast(res.pendingApproval ? 'To‘lov tasdiqlashga yuborildi' : 'To‘lov qayd etildi');
      setOpen(false);
      router.refresh();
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
  const label = 'mb-1 block text-xs font-medium text-fg-muted';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/45" onClick={() => setOpen(false)} />
      <form onSubmit={submit} className="animate-fade relative z-10 flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-semibold text-fg">Yangi to‘lov</h2>
          <p className="mt-0.5 text-xs text-fg-muted">Kirim, chiqim yoki hisoblar o‘rtasida o‘tkazma.</p>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-surface-2 p-1">
            {(['in', 'out'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => {
                  setDirection(d);
                  setKind(d === 'in' ? 'customer_payment' : 'supplier_payment');
                  setCounterpartyId('');
                }}
                className={`h-8 rounded-lg text-xs font-medium transition ${direction === d ? 'bg-surface text-fg shadow-sm' : 'text-fg-muted'}`}
              >
                {d === 'in' ? 'Kirim' : 'Chiqim'}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className={label}>To‘lov turi</span>
              <select value={kind} onChange={(e) => setKind(e.target.value)} className={input}>
                {Object.entries(PAYMENT_KIND_LABELS)
                  .filter(([k]) => (direction === 'in' ? ['customer_payment', 'advance', 'transfer', 'other'].includes(k) : ['supplier_payment', 'expense', 'tax', 'payroll', 'transfer', 'other'].includes(k)))
                  .map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block">
              <span className={label}>{isTransfer ? 'Qaysi hisobdan' : 'Hisob'}</span>
              <select value={cashAccountId} onChange={(e) => setCashAccountId(e.target.value)} required className={input}>
                {cashAccounts.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            {isTransfer && (
              <label className="block">
                <span className={label}>Qaysi hisobga</span>
                <select value={toCashAccountId} onChange={(e) => setToCashAccountId(e.target.value)} required className={input}>
                  <option value="">— tanlang —</option>
                  {cashAccounts.filter((c) => c.value !== cashAccountId).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {needsCounterparty && (
              <label className="block">
                <span className={label}>{direction === 'in' ? 'Mijoz' : 'Ta’minotchi'}</span>
                <select value={counterpartyId} onChange={(e) => setCounterpartyId(e.target.value)} required className={input}>
                  <option value="">— tanlang —</option>
                  {counterparties.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {isTax && (
              <label className="block">
                <span className={label}>Soliq davri</span>
                <select value={taxPeriodId} onChange={(e) => setTaxPeriodId(e.target.value)} className={input}>
                  <option value="">— tanlang —</option>
                  {taxPeriods.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} — {money(t.outstanding)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(kind === 'expense' || kind === 'other') && expenseAccounts.length > 0 && (
              <label className="block">
                <span className={label}>Xarajat hisobi</span>
                <select value={expenseAccountId} onChange={(e) => setExpenseAccountId(e.target.value)} className={input}>
                  <option value="">— avtomatik —</option>
                  {expenseAccounts.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block">
              <span className={label}>Summa *</span>
              <input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required className={input} />
            </label>
            <label className="block">
              <span className={label}>Sana *</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className={input} />
            </label>
            <label className="block">
              <span className={label}>To‘lov usuli</span>
              <select value={method} onChange={(e) => setMethod(e.target.value)} className={input}>
                {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className={label}>Hujjat raqami</span>
              <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="To‘lov topshiriqnomasi" className={input} />
            </label>
            <label className="block sm:col-span-2">
              <span className={label}>Izoh</span>
              <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="To‘lov maqsadi" className={input} />
            </label>
          </div>

          {allocations.length > 0 && (
            <div className="rounded-xl border border-border">
              <div className="border-b border-border px-3 py-2 text-xs font-semibold text-fg">Avtomatik taqsimot (eng eski qarzdan boshlab)</div>
              <div className="divide-y divide-border">
                {allocations.map((a) => {
                  const inv = candidateInvoices.find((i) => i.id === a.invoiceId);
                  return (
                    <div key={a.invoiceId} className="flex items-center justify-between px-3 py-1.5 text-xs">
                      <span className="text-fg-muted">
                        {inv?.number} · {inv ? dateUz(inv.dueDate) : ''}
                      </span>
                      <span className="tabular font-medium text-fg">{money(a.amount)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-border bg-surface-2/50 px-5 py-3">
          <button type="button" onClick={() => setOpen(false)} className="h-9 rounded-lg px-3 text-[13px] text-fg-muted hover:bg-surface-2">
            Bekor qilish
          </button>
          <button type="submit" disabled={loading} className="h-9 rounded-lg bg-brand px-4 text-[13px] font-medium text-on-brand hover:bg-brand-hover disabled:opacity-60">
            {loading ? 'Saqlanmoqda…' : 'Saqlash'}
          </button>
        </div>
      </form>
    </div>
  );
}
