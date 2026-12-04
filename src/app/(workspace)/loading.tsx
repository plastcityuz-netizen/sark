/**
 * Shown the instant a workspace page is opened, while the server renders it —
 * so every tap answers immediately instead of waiting for the data.
 */
export default function Loading() {
  return (
    <div className="space-y-4" role="status" aria-label="Yuklanmoqda">
      <div className="h-7 w-52 animate-pulse rounded-full bg-surface-2" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-[1.25rem] border border-border bg-surface-2/50" />
        ))}
      </div>
      <div className="h-72 animate-pulse rounded-[1.25rem] border border-border bg-surface-2/40" />
      <span className="sr-only">Yuklanmoqda…</span>
    </div>
  );
}
