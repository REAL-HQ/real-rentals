import { useEffect, useRef, useState } from "react";
import { portalVehiclePhotoCandidates } from "@/lib/portal-vehicle-photo";
import { THUMBNAIL_IMAGE_CLASS, THUMBNAIL_TILE_CLASS } from "@/components/Thumbnail";

/**
 * Compact car placeholder, drawn inline. No network request, so it can never
 * fail to load and leave an empty box (the old external sample-car.svg could).
 */
export function CarPlaceholder() {
  return (
    <div data-testid="rental-car-placeholder" className={`${THUMBNAIL_TILE_CLASS} flex items-center justify-center`}>
      <svg
        data-testid="rental-car-placeholder-art"
        role="img"
        aria-label="No Car Photo"
        viewBox="0 0 640 360"
        className="h-24 w-auto rounded-lg"
      >
        <rect width="640" height="360" fill="#E4E4E8" />
        <rect x="70" y="150" width="500" height="90" rx="16" fill="#C8C8CE" />
        <circle cx="190" cy="250" r="28" fill="#111114" />
        <circle cx="450" cy="250" r="28" fill="#111114" />
      </svg>
    </div>
  );
}

/**
 * The renter's car photo on the Driver Portal: the renter photo, then the
 * published listing photo, then the compact placeholder. An image that errors
 * or loads empty moves on to the next one.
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
  const img = useRef<HTMLImageElement | null>(null);
  const next = () => setIndex((i) => i + 1);
  // An image that failed before React attached onError (server-rendered page) is
  // already complete with no pixels: move on instead of leaving a blank box.
  useEffect(() => {
    const el = img.current;
    if (el && el.complete && !el.naturalWidth) next();
  }, [src]);
  if (!src) return <CarPlaceholder />;
  return (
    <div className={THUMBNAIL_TILE_CLASS}>
      <img
        key={src}
        ref={img}
        src={src}
        alt={label}
        data-testid="rental-car-photo"
        onError={next}
        onLoad={(e) => { if (!e.currentTarget.naturalWidth) next(); }}
        className={`absolute inset-0 ${THUMBNAIL_IMAGE_CLASS}`}
      />
    </div>
  );
}
