import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { ActivateRentalDialog } from "./ActivateRentalDialog";
import type { ReservationRow } from "@/lib/reservations";

type DialogVehicles = Parameters<typeof ActivateRentalDialog>[0]["vehicles"];

/**
 * Activate Rental opened from a Bookings > Reserved row.
 *
 * This is the profile's dialog, unchanged: the same readiness check, the same
 * overrides and the same server path. It only supplies what the dialog needs
 * (the renter, the reserved car and the fleet list). Nothing is decided here.
 */
export function ReservationActivateDialog({
  row,
  isOwner,
  onClose,
  onActivated,
}: {
  row: ReservationRow & { applicationId: string };
  isOwner: boolean;
  onClose: () => void;
  onActivated: () => void;
}) {
  const [vehicles, setVehicles] = useState<DialogVehicles>([]);

  useEffect(() => {
    let live = true;
    // The same staff read the Drivers screen uses for this dialog.
    supabase
      .from("vehicles")
      .select("*")
      .then(
        ({ data, error }) => {
          if (!live) return;
          if (error) {
            toast.error("Vehicles Could Not Load. Close And Try Again.");
            return;
          }
          setVehicles(((data as unknown) as DialogVehicles) ?? []);
        },
        () => {
          if (live) toast.error("Vehicles Could Not Load. Close And Try Again.");
        },
      );
    return () => {
      live = false;
    };
  }, []);

  return (
    <ActivateRentalDialog
      key={row.applicationId}
      driver={{ id: row.applicationId, full_name: row.driverName, vehicle_id: row.vehicleId }}
      vehicles={vehicles}
      isOwner={isOwner}
      onClose={onClose}
      onActivated={onActivated}
    />
  );
}
