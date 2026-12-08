import { useState } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

/** Short ? help next to a label. Click toggles it, so it works without a hover. */
export function HelpTip({ label, help, color }: { label: string; help: string; /** Icon color on a filled card. The popup is unchanged. */ color?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`What Is ${label}`}
            onClick={() => setOpen((v) => !v)}
            style={color ? { color, borderColor: color } : undefined}
            className="grid h-[15px] w-[15px] shrink-0 place-items-center rounded-full border border-[#B4B4BC] text-[10px] font-bold leading-none text-[#9A9AA3]"
          >
            ?
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-[260px] rounded-xl border-[#D6D6DB] px-4 py-3 text-[12.5px] leading-[18px] text-[#111114] shadow-lg">
          <div className="font-semibold">{label}</div>
          <div className="mt-1 text-[#55555E]">{help}</div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
