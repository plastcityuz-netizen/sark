/**
 * Generic table. Works in both server and client components.
 */
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { EmptyState, TableWrap, Td, Th, Tr } from './primitives';

export interface Column<T> {
  key: string;
  header: ReactNode;
  align?: 'left' | 'right' | 'center';
  render?: (row: T, index: number) => ReactNode;
  className?: string;
  /** Hide on small screens. */
  hideOnMobile?: boolean;
}

export function DataTable<T>({
  columns, rows, rowKey, empty = 'Ma’lumot topilmadi', emptyDescription, footer, maxHeight, onRowHref,
}: {
  columns: Array<Column<T>>;
  rows: T[];
  rowKey: (row: T, index: number) => string;
  empty?: string;
  emptyDescription?: string;
  footer?: ReactNode;
  maxHeight?: string;
  /** When given, rows navigate to this href on click (plain <a> for progressive enhancement). */
  onRowHref?: (row: T) => string | undefined;
}) {
  if (!rows.length) return <EmptyState title={empty} description={emptyDescription} />;
  return (
    <div className={cn('overflow-x-auto', maxHeight && 'overflow-y-auto')} style={maxHeight ? { maxHeight } : undefined}>
      <TableWrap>
        <thead>
          <tr>
            {columns.map((c) => (
              <Th key={c.key} align={c.align} className={cn(c.hideOnMobile && 'hidden md:table-cell', c.className)}>
                {c.header}
              </Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const href = onRowHref?.(row);
            return (
              <Tr key={rowKey(row, i)} className={cn(href && 'cursor-pointer')}>
                {columns.map((c) => (
                  <Td key={c.key} align={c.align} className={cn(c.hideOnMobile && 'hidden md:table-cell', c.className)}>
                    {c.render ? c.render(row, i) : String((row as Record<string, unknown>)[c.key] ?? '—')}
                  </Td>
                ))}
              </Tr>
            );
          })}
        </tbody>
        {footer && <tfoot className="bg-surface-2/60 font-semibold">{footer}</tfoot>}
      </TableWrap>
    </div>
  );
}

/** Simple labelled value grid used inside cards. */
export function DetailGrid({ items }: { items: Array<{ label: string; value: ReactNode }> }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {items.map((it) => (
        <div key={it.label} className="rounded-lg bg-surface-2/60 px-3 py-2">
          <div className="text-[11px] text-fg-subtle">{it.label}</div>
          <div className="mt-0.5 text-sm font-medium text-fg">{it.value}</div>
        </div>
      ))}
    </div>
  );
}
