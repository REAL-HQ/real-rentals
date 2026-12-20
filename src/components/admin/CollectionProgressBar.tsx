/** Bright collection / utilization fill matching Dolmar's Actual Net green. */
export const COLLECTION_FILL = "#3AD35C";
export const COLLECTION_TRACK = "#F1F5F9";

export function CollectionProgressBar({
  pct,
  className = "h-2.5 w-24",
  testId,
}: {
  pct: number;
  className?: string;
  testId?: string;
}) {
  const width = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  return (
    <span
      className={`inline-block overflow-hidden rounded-full ${className}`}
      style={{ backgroundColor: COLLECTION_TRACK }}
      data-testid={testId}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(width)}
    >
      <span
        className="block h-full rounded-full"
        style={{ width: `${width}%`, backgroundColor: COLLECTION_FILL }}
        data-testid={testId ? `${testId}-fill` : undefined}
      />
    </span>
  );
}
