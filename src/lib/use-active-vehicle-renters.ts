import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatRentalDurationForRental } from "@/lib/rental-duration";
import { etToday } from "@/lib/money-rules";
import {
  durationRentalsFromRows,
  findRentalForRow,
  renterRentalForVehicle,
  type DurationRental,
  type RentalLookupQuery,
} from "@/lib/rental-renter-lookup";

export type VehicleRenterInfo = {
  renterId: string;
  name: string;
  duration: string | null;
};

export type VehicleRenterLookup = {
  byVehicle: Map<string, VehicleRenterInfo>;
  rentals: DurationRental[];
  names: Map<string, string>;
  forRow: (query: RentalLookupQuery) => VehicleRenterInfo | null;
};

const EMPTY_LOOKUP: VehicleRenterLookup = {
  byVehicle: new Map(),
  rentals: [],
  names: new Map(),
  forRow: () => null,
};

const DURATION_STATUSES = ["active", "ended", "completed", "closed", "returned", "finished", "terminated"];

function infoForRental(rental: DurationRental | null, names: Map<string, string>, today: string): VehicleRenterInfo | null {
  const renterId = rental?.application_id ?? rental?.applicationId ?? rental?.driver_id ?? rental?.driverId ?? null;
  if (!rental || !renterId) return null;
  return {
    renterId,
    name: names.get(renterId) ?? names.get(rental.driver_id ?? "") ?? "Renter",
    duration: formatRentalDurationForRental(rental, today),
  };
}

/**
 * Current or most recent renter per vehicle, plus a row lookup for Payments
 * and Expenses. Display only: does not change expense, performance, or pricing math.
 */
export function useVehicleRenterLookup(enabled = true): VehicleRenterLookup {
  const [lookup, setLookup] = useState<VehicleRenterLookup>(EMPTY_LOOKUP);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      const { data: rentals } = await supabase
        .from("rentals")
        .select("id,vehicle_id,application_id,driver_id,start_date,end_date,repossessed_on,status")
        .in("status", DURATION_STATUSES)
        .limit(5000);
      const rows = durationRentalsFromRows((rentals ?? []) as Record<string, unknown>[]);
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
      const byVehicle = new Map<string, VehicleRenterInfo>();
      const vehicleIds = [...new Set(rows.map((r) => r.vehicle_id).filter(Boolean))] as string[];
      for (const vehicleId of vehicleIds) {
        const info = infoForRental(renterRentalForVehicle(rows, vehicleId, today), names, today);
        if (info) byVehicle.set(vehicleId, info);
      }
      setLookup({
        byVehicle,
        rentals: rows,
        names,
        forRow: (query) => infoForRental(findRentalForRow(rows, { ...query, today }), names, today),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return lookup;
}

/**
 * Current renter per vehicle, for the shared Vehicle & Renter cell.
 * Idle cars keep the most recent past renter and that rental's frozen duration.
 */
export function useActiveVehicleRenters(enabled = true): Map<string, VehicleRenterInfo> {
  return useVehicleRenterLookup(enabled).byVehicle;
}
