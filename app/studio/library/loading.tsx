export default function LibraryLoading() {
  return (
    <div aria-busy="true" aria-label="Loading library" className="animate-pulse">
      <div className="h-7 w-32 rounded-md bg-muted" />
      <div className="mt-3 h-4 w-72 max-w-full rounded bg-muted" />
      <div className="mt-8 h-36 rounded-xl bg-muted" />
      <div className="mt-10 divide-y divide-border rounded-xl border border-border">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-4 p-4">
            <div className="h-4 flex-1 rounded bg-muted" />
            <div className="h-4 w-12 rounded bg-muted" />
          </div>
        ))}
      </div>
    </div>
  );
}
