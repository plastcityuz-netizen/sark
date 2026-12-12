'use client';

/**
 * Client-side forms for documents, approvals, notifications and settings.
 * They live in a client module because they hold state or transform payloads
 * before calling the API (server components cannot pass functions across the
 * server → client boundary).
 */
import { useId, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, Pencil, Plus, Save } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';
import { dateTimeUz } from '@/lib/format';
import { ROLE_LABELS } from '@/lib/auth/permissions';
import { useFormValidation } from '@/lib/use-form-validation';
import { Button, Field, FormModal, Input, Select, Textarea, useToast, type FormFieldSpec } from '@/components/ui/controls';
import { Dialog } from '@/components/ui/dialog';
import { Badge, Card, CardHeader } from '@/components/ui/primitives';

/* ───────────── Documents ───────────── */

export interface PartyOption {
  value: string; // "customer:<id>" | "supplier:<id>"
  label: string;
}

export function DocumentEditor({
  trigger, categories, statuses, parties, today,
}: {
  trigger: ReactNode;
  categories: Array<{ value: string; label: string }>;
  statuses: Array<{ value: string; label: string }>;
  parties: PartyOption[];
  today: string;
}) {
  const fields: FormFieldSpec[] = [
    { name: 'title', label: 'Hujjat nomi', required: true, full: true },
    { name: 'category', label: 'Toifa', type: 'select', required: true, options: categories, defaultValue: 'contract' },
    { name: 'docDate', label: 'Sana', type: 'date', required: true, defaultValue: today },
    { name: 'status', label: 'Holat', type: 'select', options: statuses, defaultValue: 'draft' },
    { name: 'counterparty', label: 'Kontragent', type: 'select', options: parties },
    { name: 'tags', label: 'Teglar', placeholder: 'shartnoma, 2026' },
    { name: 'content', label: 'Mazmuni', type: 'textarea', full: true, placeholder: 'Hujjat matni yoki qisqacha mazmuni' },
  ];
  return (
    <FormModal
      trigger={trigger}
      title="Yangi hujjat"
      size="lg"
      fields={fields}
      endpoint="/documents"
      transform={(v) => {
        const [counterpartyType, counterpartyId] = String(v.counterparty ?? '').split(':');
        return {
          title: v.title,
          category: v.category,
          status: v.status,
          docDate: v.docDate,
          counterpartyType: counterpartyType || null,
          counterpartyId: counterpartyId || null,
          tags: v.tags,
          content: v.content,
        };
      }}
    />
  );
}

/* ───────────── Approvals ───────────── */

export function ApprovalRequestForm({
  trigger, types, canRequestPayment,
}: {
  trigger: ReactNode;
  types: Array<{ value: string; label: string }>;
  canRequestPayment: boolean;
}) {
  const fields: FormFieldSpec[] = [
    { name: 'type', label: 'So‘rov turi', type: 'select', required: true, options: types, defaultValue: 'other' },
    { name: 'priority', label: 'Muhimlik', type: 'select', options: [{ value: 'low', label: 'Past' }, { value: 'normal', label: 'O‘rta' }, { value: 'high', label: 'Yuqori' }], defaultValue: 'normal' },
    { name: 'title', label: 'Sarlavha', required: true, full: true },
    { name: 'amount', label: 'Summa (so‘m)', type: 'money', defaultValue: 0 },
    { name: 'description', label: 'Izoh', type: 'textarea', full: true },
  ];
  return (
    <FormModal
      trigger={trigger}
      title="Tasdiqlash so‘rovi"
      description={canRequestPayment ? 'So‘rov direktorga yuboriladi.' : 'So‘rov ko‘rib chiqilgach holati yangilanadi.'}
      fields={fields}
      endpoint="/approvals"
      transform={(v) => ({ ...v, amount: Number(v.amount) || 0 })}
    />
  );
}

/* ───────────── Notifications ───────────── */

export function NotificationToggles({ items }: { items: Array<{ type: string; label: string; description: string; enabled: boolean }> }) {
  const router = useRouter();
  const { toast } = useToast();
  const [state, setState] = useState(items);
  const [busy, setBusy] = useState<string | null>(null);

  const toggle = async (type: string, enabled: boolean) => {
    const next = state.map((s) => (s.type === type ? { ...s, enabled } : s));
    setState(next);
    setBusy(type);
    try {
      await api.put('/notifications/settings', { settings: next.map((s) => ({ type: s.type, enabled: s.enabled })) });
      toast('Sozlamalar saqlandi');
      router.refresh();
    } catch (err) {
      setState(state);
      toast(err instanceof ApiError ? err.message : 'Xatolik yuz berdi', 'danger');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="divide-y divide-border">
      {state.map((s) => (
        <label key={s.type} className="flex cursor-pointer items-center justify-between gap-3 py-2.5">
          <span className="min-w-0">
            <span className="block text-xs font-medium text-fg">{s.label}</span>
            <span className="block text-[11px] text-fg-subtle">{s.description}</span>
          </span>
          <input
            type="checkbox"
            checked={s.enabled}
            disabled={busy === s.type}
            onChange={(e) => toggle(s.type, e.target.checked)}
            className="h-4 w-4 shrink-0 rounded border-border accent-[var(--brand)]"
          />
        </label>
      ))}
    </div>
  );
}

/* ───────────── Settings: company ───────────── */

export interface CompanyFormValues {
  name: string;
  legalForm: string;
  stir: string;
  address: string;
  phone: string;
  email: string;
  director: string;
  chiefAccountant: string;
  businessType: string;
}

export interface SettingFormValues {
  approval_threshold_payment: string;
  approval_threshold_purchase: string;
  labor_hour_rate: string;
  invoice_due_days: string;
  company_prefix: string;
  default_cash_account: string;
}

export function CompanySettingsForm({
  company, settings, cashAccounts, canManage,
}: {
  company: CompanyFormValues;
  settings: SettingFormValues;
  cashAccounts: Array<{ value: string; label: string }>;
  canManage: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [c, setC] = useState(company);
  const [s, setS] = useState(settings);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { formRef, validate } = useFormValidation<HTMLFormElement>();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setLoading(true);
    setError(null);
    try {
      await api.put('/settings', { company: c, settings: s });
      toast('Sozlamalar saqlandi');
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Xatolik yuz berdi');
    } finally {
      setLoading(false);
    }
  };

  const text = (key: keyof CompanyFormValues, label: string, type = 'text') => (
    <Field label={label}>
      <Input type={type} value={c[key]} disabled={!canManage} onChange={(e) => setC((v) => ({ ...v, [key]: e.target.value }))} />
    </Field>
  );
  const number = (key: keyof SettingFormValues, label: string, help?: string) => (
    <Field label={label} hint={help}>
      <Input type="number" step="any" value={s[key]} disabled={!canManage} onChange={(e) => setS((v) => ({ ...v, [key]: e.target.value }))} />
    </Field>
  );

  return (
    <form ref={formRef} noValidate onSubmit={submit} className="space-y-5">
      {error && <div className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">{error}</div>}
      <div>
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-fg-subtle">Kompaniya</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {text('name', 'Nomi')}
          {text('legalForm', 'Yuridik shakl')}
          {text('stir', 'STIR')}
          {text('phone', 'Telefon', 'tel')}
          {text('email', 'Email', 'email')}
          {text('businessType', 'Faoliyat turi')}
          {text('director', 'Direktor')}
          {text('chiefAccountant', 'Bosh buxgalter')}
          {text('address', 'Manzil')}
        </div>
      </div>
      <div>
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-fg-subtle">Moliyaviy qoidalar</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {number('approval_threshold_payment', 'To‘lov tasdiqlash chegarasi (so‘m)', 'Ushbu summadan yuqori to‘lovlar tasdiqlanadi')}
          {number('approval_threshold_purchase', 'Xarid tasdiqlash chegarasi (so‘m)')}
          {number('labor_hour_rate', 'Mehnat soati tarifi (so‘m)')}
          {number('invoice_due_days', 'Hisob-faktura muddati (kun)')}
          <Field label="Kompaniya prefiksi">
            <Input value={s.company_prefix} disabled={!canManage} onChange={(e) => setS((v) => ({ ...v, company_prefix: e.target.value }))} />
          </Field>
          <Field label="Asosiy kassa / hisob">
            <Select value={s.default_cash_account} disabled={!canManage} onChange={(e) => setS((v) => ({ ...v, default_cash_account: e.target.value }))}>
              <option value="">— tanlanmagan —</option>
              {cashAccounts.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>
      {canManage && (
        <div className="flex justify-end">
          <Button type="submit" loading={loading} icon={<Save className="h-4 w-4" />}>
            Saqlash
          </Button>
        </div>
      )}
    </form>
  );
}

/* ───────────── Settings: users ───────────── */

/* ───────────── Branches ───────────── */

export interface BranchRow {
  id: string;
  name: string;
  code: string;
  address: string;
  phone: string;
  isActive: boolean;
  warehouseCount: number;
}

/** Branch list with create / edit. A branch with staff or warehouses cannot be deactivated. */
export function BranchesManager({ branches, canManage }: { branches: BranchRow[]; canManage: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<BranchRow | null>(null);
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState({ name: '', code: '', address: '', phone: '' });
  const [error, setError] = useState<string | null>(null);
  const formId = useId();
  const { formRef, validate, clear } = useFormValidation<HTMLFormElement>();

  const start = (row: BranchRow | null) => {
    setEditing(row);
    setValues({ name: row?.name ?? '', code: row?.code ?? '', address: row?.address ?? '', phone: row?.phone ?? '' });
    setError(null);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setEditing(null);
    clear();
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setBusy(editing?.id ?? 'new');
    setError(null);
    try {
      if (editing) {
        await api.patch(`/branches/${editing.id}`, { name: values.name, address: values.address, phone: values.phone });
        toast(`${values.name}: saqlandi`);
      } else {
        await api.post('/branches', { name: values.name, code: values.code || undefined, address: values.address, phone: values.phone });
        toast(`${values.name}: qo‘shildi`);
      }
      close();
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Xatolik yuz berdi');
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (row: BranchRow) => {
    setBusy(row.id);
    try {
      await api.patch(`/branches/${row.id}`, { isActive: !row.isActive });
      toast(`${row.name}: ${row.isActive ? 'faolsizlantirildi' : 'faollashtirildi'}`);
      router.refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Xatolik yuz berdi', 'danger');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
    <Card>
      <CardHeader
        title="Filiallar"
        subtitle={canManage ? 'Yangi filial qo‘shish, nom va manzilni tahrirlash' : 'Ro‘yxat faqat ko‘rish uchun'}
        action={
          canManage ? (
            <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => start(null)}>
              Filial qo‘shish
            </Button>
          ) : undefined
        }
      />
      <div className="p-3">
        {branches.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <Building2 className="h-8 w-8 text-fg-subtle" />
            <div className="text-sm font-medium text-fg">Filiallar yo‘q</div>
            <p className="max-w-sm text-xs text-fg-muted">Birinchi filialni qo‘shing — omborlar, xodimlar va hujjatlar shu filialga biriktiriladi.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-y border-border text-[11px] uppercase tracking-wider text-fg-subtle">
                  <th className="px-3 py-2">Kod</th>
                  <th className="px-3 py-2">Nomi</th>
                  <th className="px-3 py-2">Manzil</th>
                  <th className="px-3 py-2">Telefon</th>
                  <th className="px-3 py-2 text-right">Omborlar</th>
                  <th className="px-3 py-2">Holat</th>
                  {canManage && <th className="px-3 py-2 text-right">Amal</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {branches.map((b) => (
                  <tr key={b.id} className="align-top hover:bg-surface-2/30">
                    <td className="px-3 py-2 font-mono text-[11px] text-fg-muted">{b.code}</td>
                    <td className="px-3 py-2 font-medium text-fg">{b.name}</td>
                    <td className="px-3 py-2 text-fg-muted">{b.address || '—'}</td>
                    <td className="px-3 py-2 tabular text-fg-muted">{b.phone || '—'}</td>
                    <td className="px-3 py-2 text-right tabular text-fg">{b.warehouseCount}</td>
                    <td className="px-3 py-2">
                      <Badge tone={b.isActive ? 'success' : 'neutral'}>{b.isActive ? 'Faol' : 'Faol emas'}</Badge>
                    </td>
                    {canManage && (
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button size="sm" variant="ghost" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => start(b)}>
                            Tahrir
                          </Button>
                          <Button size="sm" variant="ghost" loading={busy === b.id} onClick={() => toggle(b)}>
                            {b.isActive ? 'Faolsizlantirish' : 'Faollashtirish'}
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Dialog
        open={open}
        onClose={close}
        title={editing ? 'Filialni tahrirlash' : 'Yangi filial'}
        footer={
          <>
            <Button type="button" variant="ghost" onClick={close}>
              Bekor qilish
            </Button>
            <Button type="submit" form={formId} loading={busy !== null}>
              Saqlash
            </Button>
          </>
        }
      >
        <form id={formId} ref={formRef} noValidate onSubmit={save} className="space-y-3">
          {error && <div className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">{error}</div>}
          <Field label="Nomi" required>
            <Input value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} required placeholder="Chilonzor filiali" />
          </Field>
          {!editing && (
            <Field label="Kod" hint="Bo‘sh qoldirilsa avtomatik beriladi">
              <Input value={values.code} onChange={(e) => setValues({ ...values, code: e.target.value })} placeholder="BR-02" />
            </Field>
          )}
          <Field label="Manzil">
            <Input value={values.address} onChange={(e) => setValues({ ...values, address: e.target.value })} placeholder="Toshkent sh., Chilonzor tumani" />
          </Field>
          <Field label="Telefon">
            <Input value={values.phone} onChange={(e) => setValues({ ...values, phone: e.target.value })} placeholder="+998 71 000 00 00" />
          </Field>
        </form>
      </Dialog>
    </Card>
    </>
  );
}

export interface UserRow {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  is_active: number;
  is_demo: number;
  last_login_at: string | null;
  email_verified_at: string | null;
  role: string;
  membership_active: number;
  branch_id: string | null;
  department_id: string | null;
  job_title: string | null;
  branch_name: string | null;
  department_name: string | null;
}

export interface OrgOption {
  id: string;
  name: string;
}

export function UsersManager({
  users,
  roles,
  branches,
  departments,
  canManage,
  currentUserId,
  canAssignSuperAdmin,
}: {
  users: UserRow[];
  roles: string[];
  branches: OrgOption[];
  departments: OrgOption[];
  canManage: boolean;
  currentUserId: string;
  /** Only a super admin may grant or change the super admin role. */
  canAssignSuperAdmin: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [rows, setRows] = useState(users);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  const set = (id: string, patch: Partial<UserRow>) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const save = async (id: string) => {
    const row = rows.find((r) => r.id === id);
    if (!row) return;
    setBusy(id);
    try {
      await api.patch(`/users/${id}`, {
        role: row.role,
        isActive: row.membership_active === 1,
        branchId: row.branch_id ?? '',
        departmentId: row.department_id ?? '',
        jobTitle: row.job_title ?? '',
      });
      toast(`${row.full_name}: saqlandi`);
      router.refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Xatolik yuz berdi', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const visible = rows.filter((u) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return u.full_name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || (ROLE_LABELS[u.role as keyof typeof ROLE_LABELS] ?? '').toLowerCase().includes(q);
  });

  return (
    <div>
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Ism, email yoki rol bo‘yicha qidirish…"
          aria-label="Foydalanuvchilarni qidirish"
          className="field h-8 w-full max-w-xs rounded-xl px-2.5 text-xs text-fg placeholder:text-fg-subtle"
        />
        <span className="text-[11px] text-fg-subtle">{visible.length} / {rows.length}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-y border-border text-[11px] uppercase tracking-wider text-fg-subtle">
              <th className="px-3 py-2">Foydalanuvchi</th>
              <th className="px-3 py-2">Rol</th>
              <th className="px-3 py-2">Filial / bo‘lim</th>
              <th className="px-3 py-2">Lavozim</th>
              <th className="px-3 py-2">Holat</th>
              <th className="px-3 py-2">Oxirgi kirish</th>
              {canManage && <th className="px-3 py-2 text-right">Amal</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {visible.map((u) => {
              const self = u.id === currentUserId;
              const roleLocked = u.role === 'super_admin' && !canAssignSuperAdmin;
              return (
                <tr key={u.id} className="align-top hover:bg-surface-2/30">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5 font-medium text-fg">
                      {u.full_name}
                      {u.is_demo === 1 && <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-fg-subtle">demo</span>}
                      {self && <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] text-brand">siz</span>}
                    </div>
                    <div className="text-[11px] text-fg-subtle">
                      {u.email}
                      {u.phone ? ` · ${u.phone}` : ''}
                    </div>
                    <div className="mt-0.5 text-[10px]">
                      {u.email_verified_at ? (
                        <span className="text-success">Email tasdiqlangan</span>
                      ) : (
                        <span className="text-warning">Email tasdiqlanmagan</span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {canManage && !roleLocked ? (
                      <Select
                        value={u.role}
                        disabled={self}
                        title={self ? 'O‘z rolingizni o‘zgartira olmaysiz' : undefined}
                        onChange={(e) => set(u.id, { role: e.target.value })}
                        className="h-8 w-44 text-xs"
                      >
                        {roles
                          .filter((r) => r !== 'super_admin' || canAssignSuperAdmin)
                          .map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r as keyof typeof ROLE_LABELS] ?? r}
                            </option>
                          ))}
                      </Select>
                    ) : (
                      ROLE_LABELS[u.role as keyof typeof ROLE_LABELS] ?? u.role
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {canManage ? (
                      <div className="flex flex-col gap-1">
                        <Select value={u.branch_id ?? ''} onChange={(e) => set(u.id, { branch_id: e.target.value || null })} className="h-8 w-40 text-xs">
                          <option value="">— Filial —</option>
                          {branches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name}
                            </option>
                          ))}
                        </Select>
                        <Select value={u.department_id ?? ''} onChange={(e) => set(u.id, { department_id: e.target.value || null })} className="h-8 w-40 text-xs">
                          <option value="">— Bo‘lim —</option>
                          {departments.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                    ) : (
                      <span className="text-fg-muted">
                        {u.branch_name ?? '—'}
                        {u.department_name ? ` / ${u.department_name}` : ''}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {canManage ? (
                      <Input value={u.job_title ?? ''} onChange={(e) => set(u.id, { job_title: e.target.value })} placeholder="Lavozim" className="h-8 w-40 text-xs" />
                    ) : (
                      <span className="text-fg-muted">{u.job_title ?? '—'}</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {canManage ? (
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={u.membership_active === 1}
                          disabled={self}
                          onChange={(e) => set(u.id, { membership_active: e.target.checked ? 1 : 0 })}
                          className="h-4 w-4 rounded border-border accent-[var(--brand)]"
                        />
                        <span className={u.membership_active === 1 ? 'text-success' : 'text-fg-subtle'}>{u.membership_active === 1 ? 'Faol' : 'Nofaol'}</span>
                      </label>
                    ) : (
                      <span className={u.membership_active === 1 ? 'text-success' : 'text-fg-subtle'}>{u.membership_active === 1 ? 'Faol' : 'Nofaol'}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-fg-muted">{u.last_login_at ? dateTimeUz(u.last_login_at) : '—'}</td>
                  {canManage && (
                    <td className="px-3 py-2 text-right">
                      <Button type="button" size="sm" variant="secondary" loading={busy === u.id} onClick={() => save(u.id)}>
                        Saqlash
                      </Button>
                    </td>
                  )}
                </tr>
              );
            })}
            {!visible.length && (
              <tr>
                <td colSpan={canManage ? 7 : 6} className="px-3 py-6 text-center text-fg-muted">
                  Foydalanuvchi topilmadi
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function NewUserForm({
  trigger,
  roles,
  branches,
  departments,
  canAssignSuperAdmin,
}: {
  trigger: ReactNode;
  roles: string[];
  branches: OrgOption[];
  departments: OrgOption[];
  canAssignSuperAdmin: boolean;
}) {
  const options = roles
    .filter((r) => r !== 'super_admin' || canAssignSuperAdmin)
    .map((r) => ({ value: r, label: ROLE_LABELS[r as keyof typeof ROLE_LABELS] ?? r }));
  const fields: FormFieldSpec[] = [
    { name: 'fullName', label: 'F.I.Sh.', required: true },
    { name: 'email', label: 'Email', type: 'email', required: true },
    { name: 'phone', label: 'Telefon', type: 'tel' },
    { name: 'role', label: 'Rol', type: 'select', required: true, options, defaultValue: 'employee', help: 'Rol foydalanuvchi ko‘ra oladigan modullarni belgilaydi' },
    { name: 'branchId', label: 'Filial', type: 'select', options: [{ value: '', label: '— tanlanmagan —' }, ...branches.map((b) => ({ value: b.id, label: b.name }))] },
    { name: 'departmentId', label: 'Bo‘lim', type: 'select', options: [{ value: '', label: '— tanlanmagan —' }, ...departments.map((d) => ({ value: d.id, label: d.name }))] },
    { name: 'jobTitle', label: 'Lavozim', placeholder: 'Masalan: Buxgalter' },
    { name: 'password', label: 'Parol', required: true, defaultValue: 'Balans2026!', help: 'Kamida 8 ta belgi, harf va raqam' },
  ];
  return <FormModal trigger={trigger} title="Yangi foydalanuvchi" description="Foydalanuvchi darhol tizimga kira oladi." fields={fields} endpoint="/users" />;
}

/* ───────────── Documents: quick content edit ───────────── */

export function DocumentContentForm({ id, content, canManage }: { id: string; content: string; canManage: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [value, setValue] = useState(content);
  const [loading, setLoading] = useState(false);
  if (!canManage) return <pre className="whitespace-pre-wrap text-xs leading-relaxed text-fg">{content || '—'}</pre>;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await api.patch(`/documents/${id}`, { content: value });
      toast('Hujjat yangilandi');
      router.refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Xatolik yuz berdi', 'danger');
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <Textarea value={value} onChange={(e) => setValue(e.target.value)} rows={12} className="w-full font-mono text-xs" />
      <div className="flex justify-end">
        <Button type="submit" size="sm" loading={loading} icon={<Save className="h-3.5 w-3.5" />}>
          Saqlash
        </Button>
      </div>
    </form>
  );
}
