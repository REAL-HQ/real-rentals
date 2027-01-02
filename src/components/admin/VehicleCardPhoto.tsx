import { useState } from "react";
import { Car } from "lucide-react";
import { resolvePhotoUrl } from "@/lib/photoUrl";

/**
 * Cards view and Fleet Calendar photo (VIB-332): the car's AI listing photo in
 * a consistent 4:3 cover crop. With no AI photo, a neutral placeholder. The
 * uploaded originals are never used here.
 */
export function VehicleCardPhoto({ path, name, className = "", compact = false }: { path: string | null | undefined; name: string; className?: string; compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  const url = resolvePhotoUrl(path ?? null);
  if (url && !failed) {
    return (
      <img
        src={url}
        alt={name}
        loading="lazy"
        data-testid="vehicle-ai-photo"
        className={`h-full w-full object-cover object-center ${className}`}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      data-testid="vehicle-photo-placeholder"
      className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[#F1F2F5] text-[#9CA3AF]"
      title="No AI Photo"
    >
      <Car className={compact ? "h-4 w-4" : "h-8 w-8"} strokeWidth={1.5} aria-hidden />
      {compact ? null : <span className="text-[11px] font-medium">No AI Photo</span>}
    </span>
  );
}
