import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatRentalDurationForVehicle, type DurationSwap } from "@/lib/rental-duration";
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
  swaps: DurationSwap[];
  names: Map<string, string>;
  forRow: (query: RentalLookupQuery) => VehicleRenterInfo | null;
};

const EMPTY_LOOKUP: VehicleRenterLookup = {
  byVehicle: new Map(),
  rentals: [],
  swaps: [],
  names: new Map(),
  forRow: () => null,
};

const DURATION_STATUSES = ["active", "ended", "completed", "closed", "returned", "finished", "terminated"];

function infoForRental(
  rental: DurationRental | null,
  names: Map<string, string>,
  today: string,
  vehicleId: string | null | undefined,
  swaps: readonly DurationSwap[],
): VehicleRenterInfo | null {
  const renterId = rental?.application_id ?? rental?.applicationId ?? rental?.driver_id ?? rental?.driverId ?? null;
  if (!rental || !renterId) return null;
  return {
    renterId,
    name: names.get(renterId) ?? names.get(rental.driver_id ?? "") ?? "Renter",
    duration: formatRentalDurationForVehicle(rental, vehicleId ?? rental.vehicle_id ?? rental.vehicleId, swaps, today),
  };
}

async function loadCompletedSwaps(): Promise<DurationSwap[]> {
  try {
    const { data, error } = await supabase
      .from("rental_vehicle_swaps")
      .select("rental_id,from_vehicle_id,to_vehicle_id,completed_at,status")
      .eq("status", "completed")
      .limit(5000);
    if (error || !data) return [];
    return data as DurationSwap[];
  } catch {
    return [];
  }
}

/** Completed swaps for duration cells that do not use the shared renter lookup. */
export function useDurationSwaps(enabled = true): DurationSwap[] {
  const [swaps, setSwaps] = useState<DurationSwap[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void loadCompletedSwaps().then((rows) => {
      if (!cancelled) setSwaps(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return swaps;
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
      const swaps = await loadCompletedSwaps();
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
      const vehicleIds = [...new Set([
        ...rows.map((r) => r.vehicle_id).filter(Boolean),
        ...swaps.flatMap((swap) => [swap.from_vehicle_id, swap.to_vehicle_id, swap.fromVehicleId, swap.toVehicleId]),
      ].filter(Boolean))] as string[];
      for (const vehicleId of vehicleIds) {
        const info = infoForRental(renterRentalForVehicle(rows, vehicleId, today, swaps), names, today, vehicleId, swaps);
        if (info) byVehicle.set(vehicleId, info);
      }
      setLookup({
        byVehicle,
        rentals: rows,
        swaps,
        names,
        forRow: (query) => infoForRental(findRentalForRow(rows, { ...query, today }, swaps), names, today, query.vehicleId, swaps),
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
 * Idle cars keep the most recent past renter and that stay's frozen duration.
 */
export function useActiveVehicleRenters(enabled = true): Map<string, VehicleRenterInfo> {
  return useVehicleRenterLookup(enabled).byVehicle;
}
