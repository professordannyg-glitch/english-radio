export default function StudioLoading() {
  return (
    <div aria-busy="true" aria-label="Loading" className="animate-pulse">
      <div className="h-7 w-40 rounded-md bg-muted" />
      <div className="mt-10 h-48 rounded-xl bg-muted" />
    </div>
  );
}
