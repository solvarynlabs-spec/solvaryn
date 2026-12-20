export function Skeleton({ className = "h-8 w-full" }: { className?: string }) {
  return <div className={`animate-pulse rounded-[var(--sv-radius)] bg-raised ${className}`} />;
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="sv-panel flex flex-col gap-2 p-3">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-7 w-full" />
      ))}
    </div>
  );
}
