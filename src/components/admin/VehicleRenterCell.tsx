import type { ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { LinkedVehicleCell, VehicleCell } from "./VehicleCell";
import type { VehicleCellInput } from "@/lib/vehicle-cell";

const RENTER_LINK = "underline decoration-[#C8C8CE] underline-offset-2 hover:text-[#111114] hover:decoration-[#111114]";

/** Clickable renter name only. The middot and duration stay plain. */
export function RenterDurationLine({
  name,
  renterId,
  duration,
  extra,
}: {
  name: string;
  renterId?: string | null;
  duration?: string | null;
  extra?: string | null;
}) {
  const navigate = useNavigate();
  const label = name || "Renter";
  return (
    <span className="mt-0.5 block truncate text-[12px] leading-tight text-[#8A8A93]" data-testid="vehicle-renter-line">
      {renterId ? (
        <button
          type="button"
          data-no-row-click
          className={RENTER_LINK}
          onClick={(event) => {
            event.stopPropagation();
            void navigate({ to: "/admin", search: { tab: "drivers", id: renterId } as never });
          }}
        >
          {label}
        </button>
      ) : (
        <span>{label}</span>
      )}
      {duration ? <span className="no-underline text-muted-foreground">{` · ${duration}`}</span> : null}
      {extra ? <span className="no-underline text-[#A3A3AB]">{` · ${extra}`}</span> : null}
    </span>
  );
}

/**
 * Bookings 1st-column (Driver) renter name. Opens the same renter profile
 * (?tab=drivers&id=<application id>) as the underlined name in the Vehicle cell.
 * Looks like the plain name until hover; badges under it stay unlinked.
 */
export function DriverProfileName({
  name,
  renterId,
  className,
}: {
  name: string;
  renterId?: string | null;
  className?: string;
}) {
  const navigate = useNavigate();
  if (!renterId) return <span className={className}>{name}</span>;
  return (
    <button
      type="button"
      data-no-row-click
      data-testid="bookings-driver-name"
      data-driver-id={renterId}
      aria-label={`Open ${name}'s Profile`}
      title={`Open ${name}'s Profile`}
      className={`max-w-full cursor-pointer truncate text-left underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none ${className ?? ""}`}
      onClick={(event) => {
        event.stopPropagation();
        void navigate({ to: "/admin", search: { tab: "drivers", id: renterId } as never });
      }}
    >
      {name}
    </button>
  );
}

/**
 * Shared 3-line Vehicle & Renter cell: photo, year/make/model, plate · VIN last 6,
 * then underlined renter name and a plain duration.
 */
export function VehicleRenterCell({
  vehicleId,
  vehicle,
  thumbnailPath,
  fallback,
  renterName,
  renterId,
  duration,
  extra,
  after,
}: {
  vehicleId?: string | null;
  vehicle?: VehicleCellInput | null;
  thumbnailPath?: string | null;
  fallback?: VehicleCellInput;
  renterName?: string | null;
  renterId?: string | null;
  duration?: string | null;
  extra?: string | null;
  after?: ReactNode;
}) {
  const renterLine = renterName ? (
    <RenterDurationLine name={renterName} renterId={renterId} duration={duration} extra={extra} />
  ) : (
    <span data-testid="vehicle-renter-line" className="mt-0.5 block truncate text-[12px] leading-tight text-[#8A8A93]">Unassigned</span>
  );
  const stack = (
    <>
      {renterLine}
      {after}
    </>
  );
  if (vehicleId) {
    return (
      <div className="min-w-0" data-testid="vehicle-renter-cell">
        <LinkedVehicleCell
          vehicleId={vehicleId}
          compactPlateVin
          thumbnailPath={thumbnailPath}
          fallback={fallback ?? vehicle ?? undefined}
          after={stack}
        />
      </div>
    );
  }
  if (vehicle) {
    return (
      <div className="min-w-0" data-testid="vehicle-renter-cell">
        <VehicleCell vehicle={vehicle} thumbnailPath={thumbnailPath} compactPlateVin after={stack} />
      </div>
    );
  }
  return <div className="min-w-0" data-testid="vehicle-renter-cell">{stack}</div>;
}
