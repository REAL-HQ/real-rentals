import { VehicleStatusBadge } from "@/components/VehicleStatusBadge";
import { keysTrackerCheck, type KeysTrackerFacts } from "@/lib/vehicle-keys-tracker";

/**
 * Tracker and Keys at a glance (Dolmar t1540u). Green when OK, red when
 * missing, in the same pastel pill as Readiness and Availability. Display only.
 */
export function KeysTrackerPills({ v, className }: { v: KeysTrackerFacts; className?: string }) {
  const c = keysTrackerCheck(v);
  return (
    <span data-testid="keys-tracker" data-ready={c.ready ? "yes" : "no"} className={`inline-flex items-center gap-1.5 whitespace-nowrap ${className ?? ""}`}>
      <VehicleStatusBadge data-testid="tracker-pill" data-ok={c.tracker ? "yes" : "no"} variant={c.tracker ? "success" : "attention"} label={c.trackerLabel} />
      <VehicleStatusBadge data-testid="keys-pill" data-ok={c.keysOk ? "yes" : "no"} variant={c.keysOk ? "success" : "attention"} label={c.keysLabel} />
    </span>
  );
}
