import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ClipboardCheck, Check } from "lucide-react";
import { SectionCard } from "./ui";
import { getVehiclePrep, setVehiclePrepItem } from "@/lib/vehicle-prep.functions";
import { prepSummary, type PrepChecklist, type PrepManualItem } from "@/lib/vehicle-prep";

const PILL = {
  done: "bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]",
  missing: "bg-[#FEF9C3] border-[#FDE047] text-[#A16207]",
};

/**
 * Prep Checklist on the vehicle profile: the turnaround check before a car goes out.
 * Warning only. It never changes the car's status, Rental Ready or its Available date.
 */
export function VehiclePrepCard({ vehicleId }: { vehicleId: string }) {
  const load = useServerFn(getVehiclePrep);
  const save = useServerFn(setVehiclePrepItem);
  const [data, setData] = useState<{ enabled: boolean; checklist: PrepChecklist } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await load({ data: { vehicleId } } as any);
      if ("error" in res) return toast.error(res.error);
      setData(res);
    } catch {
      /* the card stays empty */
    }
  }, [load, vehicleId]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function toggle(item: PrepManualItem, checked: boolean) {
    setBusy(item);
    try {
      const res = await save({ data: { vehicleId, item, checked } });
      if ("error" in res) toast.error(res.error);
      else await refresh();
    } finally {
      setBusy(null);
    }
  }

  const c = data?.checklist;
  return (
    <SectionCard
      title="Prep Checklist"
      icon={<ClipboardCheck className="w-4 h-4" strokeWidth={1.75} />}
      right={c ? <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[12px] font-medium ${c.ready ? PILL.done : PILL.missing}`} data-testid="prep-summary">{c.ready ? "Ready" : prepSummary(c)}</span> : null}
    >
      <ul className="divide-y divide-[#F4F4F5]" data-testid="prep-checklist">
        {c?.items.map((i) => (
          <li key={i.item} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" data-testid={`prep-${i.item}`}>
            {i.manual ? (
              <button
                type="button"
                role="checkbox"
                aria-checked={i.state === "done"}
                aria-label={i.label}
                disabled={busy === i.item}
                onClick={() => void toggle(i.item as PrepManualItem, i.state !== "done")}
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${i.state === "done" ? "border-[#15803D] bg-[#15803D] text-white" : "border-[#C8C8CE] bg-white"}`}
              >
                {i.state === "done" ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
              </button>
            ) : (
              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${i.state === "done" ? "bg-[#DCFCE7] text-[#15803D]" : "bg-[#FEF9C3] text-[#A16207]"}`}>
                {i.state === "done" ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : <span className="text-[12px] font-bold leading-none">!</span>}
              </span>
            )}
            <span className="min-w-[110px] flex-1 whitespace-nowrap text-[13px] text-[#111114]">{i.label}</span>
            <span className={`ml-auto shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[12px] font-medium ${PILL[i.state]}`}>{i.value}</span>
          </li>
        ))}
      </ul>
      {data && !data.enabled ? <div className="pt-1 text-[12px] text-[#9A9AA3]">Ticks Not Turned On</div> : null}
    </SectionCard>
  );
}
