/**
 * Shown the instant a workspace page is opened, while the server renders it —
 * so every tap answers immediately instead of waiting for the data.
 */
export default function Loading() {
  return (
    <div className="space-y-4" role="status" aria-label="Yuklanmoqda">
      <div className="skeleton h-7 w-52 rounded-full" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card h-28 p-4">
            <div className="skeleton h-3 w-24 rounded-full" />
            <div className="skeleton mt-4 h-6 w-32 rounded-full" />
          </div>
        ))}
      </div>
      <div className="card h-72 p-5">
        <div className="skeleton h-3 w-40 rounded-full" />
        <div className="skeleton mt-6 h-52 w-full rounded-2xl" />
      </div>
      <span className="sr-only">Yuklanmoqda…</span>
    </div>
  );
}
