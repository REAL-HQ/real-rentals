import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getDealConsistency } from "@/lib/deal-consistency.functions";
import { mismatchChipLabel, type DealConsistency } from "@/lib/deal-consistency";

/**
 * Overview: a small chip when any money view disagrees with the deal record (deal-consistency.ts), with the
 * list on click. Hidden when everything matches and there is nothing to move onto the record.
 */
export function DealMismatchBanner() {
  const load = useServerFn(getDealConsistency);
  const q = useQuery<DealConsistency>({ queryKey: ["deal-consistency"], queryFn: () => load({ data: {} } as any), staleTime: 60_000 });
  const data = q.data;
  if (!data || (data.mismatches.length === 0 && data.notes.length === 0)) return null;
  const who = (id: string) => data.labels?.[id] ?? "Rental " + id.slice(0, 6);
  const bad = data.mismatches.length > 0;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-deal-mismatch-chip
          className={
            "inline-flex items-center gap-2 rounded-full border bg-white px-3 py-1.5 text-[12px] font-semibold " +
            (bad ? "border-[#D03020]/40 text-[#D03020]" : "border-[#EDEDF0] text-[#111114]")
          }
        >
          {mismatchChipLabel(data)}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[420px] max-w-[92vw] bg-white p-3 text-[12px]">
        {data.mismatches.length > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold text-[#55555E]">Mismatches</div>
            {data.mismatches.map((m, i) => (
              <div key={"m" + i} className="rounded-md border border-[#EDEDF0] p-2">
                <div className="font-semibold text-[#111114]">
                  {who(m.rentalId)} · {m.view} {m.field}
                </div>
                <div className="text-[#55555E]">
                  Shows {m.shown}. Deal Record: {m.expected}.
                </div>
                <div className="text-[#55555E]">{m.fix}</div>
              </div>
            ))}
          </div>
        )}
        {data.notes.length > 0 && (
          <div className={"space-y-1 " + (data.mismatches.length ? "mt-3" : "")}>
            <div className="text-[11px] font-semibold text-[#55555E]">To Record</div>
            {data.notes.map((n, i) => (
              <div key={"n" + i} className="text-[#55555E]">
                <span className="font-semibold text-[#111114]">{who(n.rentalId)}</span> · {n.label}: {n.detail}
              </div>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
