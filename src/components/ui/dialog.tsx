'use client';

/**
 * Dialog: the modal panel every form and menu in the app shares.
 *
 * Keyboard behaviour: Escape closes it, Tab stays inside it, and focus returns
 * to the control that opened it. Nested layers (date picker, dropdown) handle
 * Escape themselves and stop the event, so one Escape closes only the topmost
 * layer.
 */
import { useCallback, useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

const WIDTH = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl', '3xl': 'max-w-3xl' } as const;

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  as = 'div',
  onSubmit,
  hideClose = false,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | '3xl';
  /** `form` turns the panel itself into the form (body and footer live inside it). */
  as?: 'div' | 'form';
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  hideClose?: boolean;
  className?: string;
}) {
  const divRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = as === 'form' ? formRef.current : divRef.current;
    const first = node?.querySelector<HTMLElement>(`[data-dialog-body] ${FOCUSABLE}`) ?? node?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? node)?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close.current();
        return;
      }
      if (e.key !== 'Tab' || !node) return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === firstEl || !node.contains(active))) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && (active === lastEl || !node.contains(active))) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      previous?.focus({ preventScroll: true });
    };
  }, [open, as]);

  if (!open) return null;

  const panel = {
    role: 'dialog',
    'aria-modal': true,
    'aria-labelledby': titleId,
    className: cn('popover animate-fade relative z-10 flex max-h-[92vh] w-full flex-col overflow-hidden rounded-3xl', WIDTH[size], className),
  };
  const content = (
    <>
      <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-3.5">
        <div>
          <h2 id={titleId} className="text-sm font-semibold text-fg">
            {title}
          </h2>
          {description && <p className="mt-0.5 text-xs text-fg-muted">{description}</p>}
        </div>
        {!hideClose && (
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-fg-subtle hover:bg-surface-2 hover:text-fg" aria-label="Yopish">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <div data-dialog-body className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {children}
      </div>
      {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3">{footer}</div>}
    </>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      {as === 'form' ? (
        <form {...panel} ref={formRef} onSubmit={onSubmit}>
          {content}
        </form>
      ) : (
        <div {...panel} ref={divRef}>
          {content}
        </div>
      )}
    </div>
  );
}

/** A real button around a visual trigger, so it can be reached with Tab and focused again on close. */
export function ModalTrigger({
  onClick,
  children,
  className,
  title,
  ariaLabel,
}: {
  onClick: () => void;
  children: ReactNode;
  className?: string;
  title?: string;
  /** Name for a trigger that has no text of its own (an icon). */
  ariaLabel?: string;
}) {
  return (
    <button type="button" onClick={onClick} title={title} aria-label={ariaLabel} className={cn('inline-flex cursor-pointer rounded-full focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none', className)}>
      {children}
    </button>
  );
}

/**
 * `?name=1` support: tells whether the flag is in the address and removes it
 * again, so a dialog opened by a link does not reopen on the next render.
 */
export function useQueryFlag(name: string): [boolean, () => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const isSet = params.get(name) === '1';
  const clear = useCallback(() => {
    if (!params.has(name)) return;
    const next = new URLSearchParams(params.toString());
    next.delete(name);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [router, pathname, params, name]);
  return [isSet, clear];
}
