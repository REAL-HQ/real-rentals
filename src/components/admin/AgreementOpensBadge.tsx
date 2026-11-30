/**
 * Agreement opens (t854u): "Opened 3x" with the last open in a tooltip.
 * Renders nothing when tracking is not set up (opens is null/undefined) or
 * the agreement never went out (draft, voided before sending).
 */
import { Eye } from "lucide-react";
import { opensLabel, opensTooltip, type AgreementOpens } from "@/lib/agreement-opens";

export function AgreementOpensBadge({
  opens,
  status,
  timeZone,
  className = "",
}: {
  opens: AgreementOpens | null | undefined;
  status?: string | null;
  timeZone?: string;
  className?: string;
}) {
  if (!opens) return null;
  if (status === "draft" || (status === "voided" && opens.count === 0)) return null;
  const tip = opensTooltip(opens, timeZone);
  const opened = opens.count > 0;
  return (
    <span
      data-testid="agreement-opens"
      data-count={opens.count}
      title={tip}
      aria-label={`${opensLabel(opens)}. ${tip.replace(/\n/g, ". ")}`}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold tracking-wide cursor-default ${
        opened
          ? "border-[#DAE3FA] bg-[#EEF3FF] text-[#2B4FA0]"
          : "border-[#E6E6EA] bg-[#FAFAFB] text-[#77777F]"
      } ${className}`}
    >
      <Eye className="w-3 h-3" aria-hidden="true" />
      {opensLabel(opens)}
    </span>
  );
}
