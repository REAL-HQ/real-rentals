/**
 * First To Pay (docs/first-to-pay.md): on a vehicle or a rental, show that
 * several agreements are out on the same car, who won (paid the Reservation
 * Fee first and holds the car) and who is Car Taken. Read-only; staff RLS.
 * Renders nothing unless more than one agreement went out on the car.
 */
import { useEffect, useState } from "react";
import { Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { HOLDING_RENTAL_STATUSES, OPEN_AGREEMENT_STATUSES, summarizeSameCar, type SameCarState, type SameCarSummary } from "@/lib/first-to-pay";
import { SectionCard, StatusPill } from "./ui";
import { AgreementOpensBadge } from "./AgreementOpensBadge";
import { opensByAgreement, opensFor, type AgreementOpens } from "@/lib/agreement-opens";

const TONE: Record<SameCarState, "green" | "amber" | "red" | "neutral"> = {
  Won: "green",
  "Car Taken": "red",
  Signed: "amber",
  Viewed: "neutral",
  Sent: "neutral",
};

export function SameCarAgreementsView({ summary, onOpenDriver, opens = null }: { summary: SameCarSummary; onOpenDriver?: (applicationId: string) => void; opens?: Map<string, AgreementOpens> | null }) {
  if (!summary.show) return null;
  const winner = summary.rows.find((r) => r.state === "Won");
  return (
    <SectionCard
      title="Same Car"
      subtitle={`${summary.count} Agreements Out`}
      icon={<Users className="w-4 h-4" strokeWidth={1.75} />}
    >
      <div data-testid="same-car-agreements" className="space-y-2">
        <p className="text-[13px] text-[#55555E]">
          {winner ? `${winner.name} paid the Reservation Fee first and has this car.` : "First to pay the Reservation Fee gets this car."}
        </p>
        <ul className="divide-y divide-[#EDEDF0]">
          {summary.rows.map((r) => (
            <li key={r.agreementId} className="flex items-center gap-3 py-2" data-state={r.state}>
              <div className="min-w-0 flex-1">
                {onOpenDriver ? (
                  <button type="button" onClick={() => onOpenDriver(r.applicationId)} className="truncate text-left text-[13px] font-medium text-[#111114] underline-offset-2 hover:underline">
                    {r.name}
                  </button>
                ) : (
                  <span className="truncate text-[13px] font-medium text-[#111114]">{r.name}</span>
                )}
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#8A8A93]">
                  <span>{r.sentLabel ? `Sent ${r.sentLabel}` : "Sent"}</span>
                  <AgreementOpensBadge opens={opensFor(opens, r.agreementId)} />
                </div>
              </div>
              <StatusPill tone={TONE[r.state]}>{r.state}</StatusPill>
            </li>
          ))}
        </ul>
      </div>
    </SectionCard>
  );
}

export function SameCarAgreements({ vehicleId, onOpenDriver, wrapperClassName, testId }: { vehicleId: string | null | undefined; onOpenDriver?: (applicationId: string) => void; wrapperClassName?: string; testId?: string }) {
  const [summary, setSummary] = useState<SameCarSummary | null>(null);
  const [opens, setOpens] = useState<Map<string, AgreementOpens> | null>(null);
  useEffect(() => {
    let live = true;
    setSummary(null);
    setOpens(null);
    if (!vehicleId) return;
    void (async () => {
      try {
        const [ags, held] = await Promise.all([
          supabase
            .from("agreements")
            .select("id,application_id,vehicle_id,rental_id,status,sent_at,created_at,metadata")
            .eq("vehicle_id", vehicleId)
            .in("status", [...OPEN_AGREEMENT_STATUSES])
            .order("created_at", { ascending: false })
            .limit(50),
          supabase.from("rentals").select("id,application_id,status").eq("vehicle_id", vehicleId).in("status", [...HOLDING_RENTAL_STATUSES]).limit(1),
        ]);
        if (!live || ags.error) return;
        const rows = (ags.data ?? []) as any[];
        const ids = [...new Set(rows.map((r) => r.application_id).filter(Boolean))] as string[];
        const names: Record<string, string | null> = {};
        if (ids.length) {
          const apps = await supabase.from("applications").select("id,full_name").in("id", ids);
          for (const a of (apps.data ?? []) as any[]) names[a.id] = a.full_name ?? null;
        }
        const winner = ((held.data ?? []) as any[])[0]?.application_id ?? null;
        if (live) setSummary(summarizeSameCar({ agreements: rows, names, winnerApplicationId: winner }));
        // Agreement opens (t854u): staff RLS; nothing shown until the
        // migration is applied.
        const agIds = rows.map((r) => r.id).filter(Boolean) as string[];
        if (agIds.length) {
          const stats = await (supabase as any).rpc("agreement_open_stats", { _agreement_ids: agIds });
          if (live && !stats?.error) setOpens(opensByAgreement(stats?.data));
        }
      } catch {
        /* the panel is informational; nothing to show on a read failure */
      }
    })();
    return () => { live = false; };
  }, [vehicleId]);
  if (!summary || !summary.show) return null;
  const view = <SameCarAgreementsView summary={summary} onOpenDriver={onOpenDriver} opens={opens} />;
  return wrapperClassName ? <div className={wrapperClassName} data-testid={testId}>{view}</div> : view;
}
