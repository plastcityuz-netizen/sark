'use client';

/**
 * Interactive controls of the design system (client components):
 * buttons, inputs, modals, tabs, toasts and the schema-driven form dialog.
 */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { api, ApiError } from '@/lib/api-client';

/* ───────────── Toast ───────────── */

type ToastTone = 'success' | 'danger' | 'info';
interface Toast {
  id: number;
  message: string;
  tone: ToastTone;
}
interface ToastApi {
  toast: (message: string, tone?: ToastTone) => void;
}
const ToastContext = createContext<ToastApi>({ toast: () => undefined });
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const toast = useCallback((message: string, tone: ToastTone = 'success') => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev, { id, message, tone }]);
    setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 4500);
  }, []);
  const value = useMemo(() => ({ toast }), [toast]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="no-print pointer-events-none fixed right-4 bottom-4 z-[100] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            role="status"
            className={cn(
              'animate-fade pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs shadow-lg',
              t.tone === 'success' && 'border-success/30 bg-success-soft text-success',
              t.tone === 'danger' && 'border-danger/30 bg-danger-soft text-danger',
              t.tone === 'info' && 'border-border bg-surface text-fg',
            )}
          >
            {t.tone === 'success' && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
            {t.tone === 'danger' && <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
            {t.tone === 'info' && <Info className="mt-0.5 h-4 w-4 shrink-0" />}
            <span className="min-w-0 flex-1 leading-5">{t.message}</span>
            <button onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))} className="opacity-60 hover:opacity-100" aria-label="Yopish">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/* ───────────── Button ───────────── */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-on-brand hover:bg-brand-hover shadow-[0_0_20px_-6px_rgb(255_121_0/0.7)]',
  secondary: 'bg-surface-2/70 text-fg border border-border hover:bg-surface-3 hover:border-border-strong',
  ghost: 'bg-transparent text-fg-muted hover:bg-surface-2 hover:text-fg',
  danger: 'bg-danger text-on-danger hover:opacity-90 shadow-sm',
  success: 'bg-success text-on-success hover:opacity-90 shadow-sm',
};
const SIZE: Record<ButtonSize, string> = {
  sm: 'h-8 px-2.5 text-xs gap-1.5',
  md: 'h-9 px-3.5 text-[13px] gap-2',
  lg: 'h-10 px-4 text-sm gap-2',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

export function Button({ variant = 'primary', size = 'md', loading, icon, children, className, disabled, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center rounded-full font-medium transition focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60',
        VARIANT[variant],
        SIZE[size],
        className,
      )}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function LinkButton({ href, children, variant = 'secondary', size = 'md', icon, className }: { href: string; children: ReactNode; variant?: ButtonVariant; size?: ButtonSize; icon?: ReactNode; className?: string }) {
  return (
    <a
      href={href}
      className={cn('inline-flex items-center justify-center rounded-full font-medium transition focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none', VARIANT[variant], SIZE[size], className)}
    >
      {icon}
      {children}
    </a>
  );
}

/* ───────────── Inputs ───────────── */

const FIELD = 'w-full rounded-xl border border-border bg-surface-2/60 px-3 text-[13px] text-fg placeholder:text-fg-subtle transition focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none disabled:bg-surface-2 disabled:text-fg-muted';

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(FIELD, 'h-9', className)} />;
}

export function Textarea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(FIELD, 'min-h-20 py-2', className)} />;
}

export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...props} className={cn(FIELD, 'h-9 pr-8', className)}>
      {children}
    </select>
  );
}

export function Field({ label, hint, required, children, className }: { label: string; hint?: string; required?: boolean; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block', className)}>
      <span className="mb-1 block text-xs font-medium text-fg-muted">
        {label}
        {required && <span className="text-danger"> *</span>}
      </span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-fg-subtle">{hint}</span>}
    </label>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Qidirish…', className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <div className={cn('relative', className)}>
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="pl-8" />
      <svg className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-fg-subtle" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
    </div>
  );
}

/* ───────────── Modal ───────────── */

export function Modal({
  open, onClose, title, description, children, footer, size = 'md',
}: { open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  const width = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' }[size];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" onClick={onClose} />
      <div role="dialog" aria-modal="true" className={cn('popover animate-fade relative z-10 flex max-h-[90vh] w-full flex-col overflow-hidden rounded-3xl shadow-2xl', width)}>
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-fg">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-fg-muted">{description}</p>}
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-fg-subtle hover:bg-surface-2 hover:text-fg" aria-label="Yopish">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-border bg-surface-2/50 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/* ───────────── Tabs (URL-driven) ───────────── */

export interface TabItem {
  id: string;
  label: string;
  icon?: ReactNode;
  badge?: ReactNode;
}

export function Tabs({ items, active, param = 'tab' }: { items: TabItem[]; active: string; param?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const go = (id: string) => {
    const next = new URLSearchParams(params.toString());
    next.set(param, id);
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  };
  return (
    <div className="no-scrollbar mb-4 flex gap-1 overflow-x-auto border-b border-border">
      {items.map((t) => {
        const on = t.id === active;
        return (
          <button
            key={t.id}
            onClick={() => go(t.id)}
            className={cn(
              'relative flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-[13px] font-medium transition',
              on ? 'border-brand text-brand' : 'border-transparent text-fg-muted hover:text-fg',
            )}
          >
            {t.icon}
            {t.label}
            {t.badge !== undefined && t.badge !== null && (
              <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] leading-none', on ? 'bg-brand-soft text-brand' : 'bg-surface-2 text-fg-subtle')}>{t.badge}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ───────────── Action button: fire an API call, toast, refresh ───────────── */

export function ActionButton({
  endpoint, method = 'POST', body, label, confirm, variant = 'secondary', size = 'sm', icon, successMessage, onDone,
}: {
  endpoint: string;
  method?: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  label: string;
  confirm?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  successMessage?: string;
  onDone?: () => void;
}) {
  const { toast } = useToast();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const run = async () => {
    if (confirm && !window.confirm(confirm)) return;
    setLoading(true);
    try {
      await api.request(method, endpoint, body);
      toast(successMessage ?? 'Bajarildi');
      onDone?.();
      router.refresh();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Xatolik yuz berdi', 'danger');
    } finally {
      setLoading(false);
    }
  };
  return (
    <Button type="button" variant={variant} size={size} loading={loading} icon={icon} onClick={run}>
      {label}
    </Button>
  );
}

/* ───────────── Schema-driven form dialog ───────────── */

export interface FormFieldSpec {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'money' | 'date' | 'month' | 'select' | 'textarea' | 'checkbox' | 'email' | 'tel';
  required?: boolean;
  placeholder?: string;
  defaultValue?: string | number | boolean;
  options?: Array<{ value: string; label: string }>;
  help?: string;
  full?: boolean;
  min?: number;
  max?: number;
  step?: number;
}

export function FormModal({
  trigger, title, description, fields, endpoint, method = 'POST', submitLabel = 'Saqlash', size = 'md', transform, onSuccess, children,
}: {
  trigger: ReactNode;
  title: string;
  description?: string;
  fields: FormFieldSpec[];
  endpoint: string;
  method?: 'POST' | 'PATCH' | 'PUT';
  submitLabel?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Maps the flat form values to the request body. */
  transform?: (values: Record<string, unknown>) => unknown;
  onSuccess?: (data: unknown) => void;
  /** Extra content rendered above the fields (e.g. line items). */
  children?: ReactNode;
}) {
  const { toast } = useToast();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>(() => initialValues(fields));
  const formId = useId();

  const openModal = () => {
    setValues(initialValues(fields));
    setError(null);
    setOpen(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const payload = transform ? transform(values) : values;
      const data = await api.request(method, endpoint, payload);
      toast(`${title}: saqlandi`);
      setOpen(false);
      onSuccess?.(data);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Xatolik yuz berdi');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <span onClick={openModal} className="inline-flex">
        {trigger}
      </span>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        description={description}
        size={size}
        footer={
          <>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Bekor qilish
            </Button>
            <Button type="submit" form={formId} loading={loading}>
              {submitLabel}
            </Button>
          </>
        }
      >
        <form id={formId} onSubmit={submit} className="space-y-4">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {children}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {fields.map((f) => (
              <Field key={f.name} label={f.label} hint={f.help} required={f.required} className={cn(f.full && 'sm:col-span-2')}>
                {f.type === 'select' ? (
                  <Select
                    value={String(values[f.name] ?? '')}
                    required={f.required}
                    onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                  >
                    <option value="">— tanlang —</option>
                    {f.options?.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                ) : f.type === 'textarea' ? (
                  <Textarea
                    value={String(values[f.name] ?? '')}
                    required={f.required}
                    placeholder={f.placeholder}
                    onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                  />
                ) : f.type === 'checkbox' ? (
                  <label className="flex h-9 items-center gap-2 text-[13px] text-fg">
                    <input
                      type="checkbox"
                      checked={Boolean(values[f.name])}
                      onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.checked }))}
                      className="h-4 w-4 rounded border-border accent-[var(--brand)]"
                    />
                    Ha
                  </label>
                ) : (
                  <Input
                    type={f.type === 'money' || f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'month' ? 'month' : f.type === 'email' ? 'email' : f.type === 'tel' ? 'tel' : 'text'}
                    value={String(values[f.name] ?? '')}
                    required={f.required}
                    placeholder={f.placeholder}
                    min={f.min}
                    max={f.max}
                    step={f.step ?? (f.type === 'money' ? '0.01' : undefined)}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, [f.name]: f.type === 'money' || f.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value }))
                    }
                  />
                )}
              </Field>
            ))}
          </div>
        </form>
      </Modal>
    </>
  );
}

function initialValues(fields: FormFieldSpec[]): Record<string, unknown> {
  const v: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.defaultValue !== undefined) v[f.name] = f.defaultValue;
    else if (f.type === 'checkbox') v[f.name] = false;
    else v[f.name] = '';
  }
  return v;
}
