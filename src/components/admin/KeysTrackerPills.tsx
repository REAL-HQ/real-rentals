import { VehicleStatusBadge } from "@/components/VehicleStatusBadge";
import { keysTrackerCheck, type KeysTrackerFacts } from "@/lib/vehicle-keys-tracker";
import { trackerHealth } from "@/lib/tracker-health";

/**
 * Tracker and Keys at a glance (Dolmar t1540u). Green when OK, red when
 * missing, in the same pastel pill as Readiness and Availability. Display only.
 * A tracker that has not reported in 24 hours adds a red Offline pill
 * (Tracker Health); a tracker that never reported adds nothing.
 */
export function KeysTrackerPills({ v, className, now }: { v: KeysTrackerFacts & { gps_last_ping_at?: string | null }; className?: string; now?: Date }) {
  const c = keysTrackerCheck(v);
  const offline = trackerHealth(v, now ?? Date.now()).state === "offline";
  return (
    <span data-testid="keys-tracker" data-ready={c.ready ? "yes" : "no"} className={`inline-flex items-center gap-1.5 whitespace-nowrap ${className ?? ""}`}>
      <VehicleStatusBadge data-testid="tracker-pill" data-ok={c.tracker ? "yes" : "no"} variant={c.tracker ? "success" : "attention"} label={c.trackerLabel} />
      {offline ? <VehicleStatusBadge data-testid="tracker-offline-pill" variant="attention" label="Offline" /> : null}
      <VehicleStatusBadge data-testid="keys-pill" data-ok={c.keysOk ? "yes" : "no"} variant={c.keysOk ? "success" : "attention"} label={c.keysLabel} />
    </span>
  );
}
