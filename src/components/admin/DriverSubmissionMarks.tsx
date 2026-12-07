import { Copy, RotateCcw } from "lucide-react";
import { driverSubmissionMarks } from "@/lib/driver-submission-marks";

/** The existing yellow copy badge. Icon, colors and shape stay as they were. */
export const DUPLICATE_BADGE_CLASS =
  "inline-flex shrink-0 items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-[rgba(255,204,51,0.20)] text-[#946800] hover:bg-[#FFCC33]";

/**
 * Neutral flat chip, the same size as the yellow copy badge: icon, gap, type
 * and padding match. No gradient and no border, so a form return never reads
 * as a linked duplicate.
 */
export const RETURNED_LABEL_CLASS =
  "inline-flex shrink-0 items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#F4F4F6] text-[#55555E]";

export function DriverSubmissionMarks({
  linkedDuplicateCount,
  resubmissionCount,
  onToggleDuplicates,
}: {
  linkedDuplicateCount: number;
  resubmissionCount?: number | null;
  onToggleDuplicates: () => void;
}) {
  const marks = driverSubmissionMarks({ linkedDuplicateCount, resubmissionCount });
  return (
    <>
      {marks.duplicate ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onToggleDuplicates();
          }}
          className={DUPLICATE_BADGE_CLASS}
          title={marks.duplicate.tooltip}
          data-testid="driver-duplicate-badge"
        >
          <Copy className="w-3 h-3" />×{marks.duplicate.count}
        </button>
      ) : null}
      {marks.returned ? (
        <span
          className={RETURNED_LABEL_CLASS}
          title={marks.returned.tooltip}
          aria-label={marks.returned.ariaLabel}
          data-testid="driver-returned-label"
        >
          <RotateCcw className="w-3 h-3" aria-hidden="true" />×{marks.returned.count}
        </span>
      ) : null}
    </>
  );
}
