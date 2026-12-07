import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { STATUS_TEXT, STATUS_TINT } from "@/lib/status-colors";
import { pastRentalLines, rentalTagLabel, swapLines, swapTagLabel, type RenterTags as Tags } from "@/lib/renter-history";

const pill = "inline-flex shrink-0 cursor-default items-center whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none";

function Pill({ label, heading, lines, testId }: { label: string; heading: string; lines: string[]; testId: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={pill}
          style={{ color: STATUS_TEXT.gray, backgroundColor: STATUS_TINT.gray }}
          data-testid={testId}
          aria-label={[label, ...lines].join(". ")}
          tabIndex={0}
        >
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-[340px] rounded-xl border border-[#D6D6DB] bg-white px-3 py-2 text-[12px] leading-[18px] text-[#111114] shadow-lg">
        <div className="font-semibold">{heading}</div>
        {lines.map((line) => (
          <div key={line} className="text-[#55555E]">{line}</div>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

/** "2nd Rental" and "Swapped" pills for a renter. Renders nothing for a first rental with no swap. */
export function RenterTags({ tags, className }: { tags: Tags | null | undefined; className?: string }) {
  if (!tags) return null;
  const rental = rentalTagLabel(tags);
  const swapped = swapTagLabel(tags);
  if (!rental && !swapped) return null;
  return (
    <TooltipProvider delayDuration={150}>
      <span className={`inline-flex shrink-0 items-center gap-1 ${className ?? ""}`} data-testid="renter-tags">
        {rental ? <Pill label={rental} heading="Past Rentals" lines={pastRentalLines(tags)} testId="returning-renter-tag" /> : null}
        {swapped ? <Pill label={swapped} heading="Car History" lines={swapLines(tags)} testId="swapped-renter-tag" /> : null}
      </span>
    </TooltipProvider>
  );
}
