import { useState } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { STATUS_ON_FILL } from "@/lib/status-colors";

/** "1 Car" or "N Cars". */
export const carCountLabel = (n: number) => (n === 1 ? "1 Car" : String(n) + " Cars");

/**
 * The small gray "N Cars" pill for the top right of a card's title row, the same look as the
 * Earnings cards. Tapping it shows one plain sentence. It renders as a span with role="button"
 * so it can sit inside a card that is itself a button or a link without opening the card.
 */
export function CarCountPill({ n, help, filled = false, testId = "car-count-pill" }: { n: number; help: string; filled?: boolean; testId?: string }) {
  const [open, setOpen] = useState(false);
  const label = carCountLabel(n);
  const style = filled ? { background: "rgba(17,17,20,0.12)", color: STATUS_ON_FILL } : { background: "#F4F4F6", color: "#55555E" };
  const toggle = (e: React.SyntheticEvent) => { e.stopPropagation(); e.preventDefault(); setOpen((v) => !v); };
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <span
            role="button"
            tabIndex={0}
            onClick={toggle}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") toggle(e); else e.stopPropagation(); }}
            aria-label={label}
            style={style}
            className="inline-flex h-[18px] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-full px-2 text-[11px] font-semibold leading-none tabular-nums"
            data-testid={testId}
          >
            {label}
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-[260px] rounded-xl border-[#D6D6DB] px-4 py-3 text-[12.5px] leading-[18px] text-[#111114] shadow-lg">
          <div className="font-semibold">{label}</div>
          <div className="mt-1 text-[#55555E]">{help}</div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
