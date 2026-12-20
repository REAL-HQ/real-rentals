import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatRentalDuration } from "@/lib/rental-duration";
import { etToday } from "@/lib/money-rules";

export type VehicleRenterInfo = {
  renterId: string;
  name: string;
  duration: string | null;
};

/**
 * Current renter per vehicle, for the shared Vehicle & Renter cell.
 * Display only: does not change expense, performance, or pricing math.
 */
export function useActiveVehicleRenters(enabled = true): Map<string, VehicleRenterInfo> {
  const [map, setMap] = useState<Map<string, VehicleRenterInfo>>(new Map());
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      const { data: rentals } = await supabase
        .from("rentals")
        .select("vehicle_id,application_id,start_date,end_date,status")
        .eq("status", "active")
        .limit(2000);
      const rows = (rentals ?? []) as { vehicle_id?: string | null; application_id?: string | null; start_date?: string | null; end_date?: string | null }[];
      const ids = [...new Set(rows.map((r) => r.application_id).filter(Boolean))] as string[];
      const names = new Map<string, string>();
      if (ids.length) {
        const { data: apps } = await supabase.from("applications").select("id,full_name").in("id", ids);
        for (const app of (apps ?? []) as { id: string; full_name?: string | null }[]) {
          names.set(app.id, app.full_name?.trim() || "Renter");
        }
      }
      if (cancelled) return;
      const today = etToday();
      const next = new Map<string, VehicleRenterInfo>();
      for (const row of rows) {
        if (!row.vehicle_id || !row.application_id) continue;
        next.set(row.vehicle_id, {
          renterId: row.application_id,
          name: names.get(row.application_id) ?? "Renter",
          duration: formatRentalDuration(row.start_date, row.end_date, today),
        });
      }
      setMap(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return map;
}
