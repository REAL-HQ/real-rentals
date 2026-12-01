import { useEffect, useState } from "react";
import { portalVehiclePhotoCandidates } from "@/lib/portal-vehicle-photo";

export const SAMPLE_CAR_SRC = "/preview/sample-car.svg";

/**
 * The renter's car photo on the Driver Portal. Tries the renter photo, then the
 * published listing photo. When neither loads it shows a compact placeholder,
 * never a big empty box.
 */
export function RentalCarPhoto({
  vehicle,
  label,
}: {
  vehicle: { photo?: string | null; photo_fallback?: string | null } | null | undefined;
  label: string;
}) {
  const candidates = portalVehiclePhotoCandidates(vehicle);
  const key = candidates.join("|");
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [key]);
  const src = candidates[index];
  if (!src) {
    return (
      <div data-testid="rental-car-placeholder" className="flex h-32 items-center justify-center bg-soft">
        <img src={SAMPLE_CAR_SRC} alt="" aria-hidden="true" className="h-24 w-auto rounded-lg object-contain" />
      </div>
    );
  }
  return (
    <div className="aspect-[16/9] bg-soft relative">
      <img
        key={src}
        src={src}
        alt={label}
        data-testid="rental-car-photo"
        onError={() => setIndex((i) => i + 1)}
        className="absolute inset-0 h-full w-full object-cover"
      />
    </div>
  );
}
