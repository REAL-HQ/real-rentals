import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getVehicleCards, type VehicleCardData } from "@/lib/vehicle-cards.functions";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { isVehicleUuid, linkedVehicleDisplay, vehicleCardsFromResponse, vehicleCellParts, type VehicleCellInput } from "@/lib/vehicle-cell";
import { VehicleStaffPhoto } from "./VehicleStaffPhoto";

const vehicleLink =
  "appearance-none border-0 bg-transparent p-0 shadow-none outline-none ring-0 underline decoration-[#A3A3AB] underline-offset-4 hover:decoration-[#111114] focus:outline-none focus-visible:outline-none";

/**
 * The one way a vehicle appears in a list: thumbnail (click to enlarge),
 * year make model, plate and last 6 of the VIN (no unit number). The enlarged
 * title and plate open that vehicle when the cell has an id. Missing
 * pieces are skipped, never shown as "undefined" or hanging separators.
 */
export function VehicleCell({
  vehicle,
  vehicleId = null,
  thumbnailPath = null,
  size = "md",
  photoUrl = null,
  photo,
  thumbOnly = false,
  className = "",
  onThumbClick,
  thumbBusy = false,
  titleExtra,
  after,
  trailing,
  detailsAfterPlate,
  compactPlateVin = false,
}: {
  vehicle: VehicleCellInput | null | undefined;
  vehicleId?: string | null;
  thumbnailPath?: string | null;
  /** Accepted so existing callers compile. Every Vehicle column uses the same 64×40 pill. */
  size?: "sm" | "md" | "lg";
  /** Already-resolved image. Used when the caller cannot download the staff bucket (the owner portal). */
  photoUrl?: string | null;
  /** Already-built photo node from a list that resolved its own image (owner performance). */
  photo?: ReactNode;
  /** The shared photo box only, so a list can keep its own name beside it. */
  thumbOnly?: boolean;
  className?: string;
  /** Replaces the enlarge-photo dialog, e.g. the Vehicles list opens the gallery. */
  onThumbClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  thumbBusy?: boolean;
  /** Mark shown after the year/make/model line. Table columns leave this empty. */
  titleExtra?: ReactNode;
  /** Content under the two text lines, such as a swap notice. */
  after?: ReactNode;
  /** Content after the plate / VIN line, such as a copy-VIN button. */
  trailing?: ReactNode;
  /** Replaces the VIN on the gray line: "PLATE · <this>", such as the current renter. The photo dialog keeps the VIN. */
  detailsAfterPlate?: ReactNode;
  /** Second line is "PLATE · last 6" with no VIN prefix. Missing pieces are skipped. */
  compactPlateVin?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const navigate = useNavigate();
  const p = vehicleCellParts(vehicle);
  useEffect(() => setPhotoFailed(false), [photoUrl]);
  const openVehicle = () => {
    if (!vehicleId) return;
    setOpen(false);
    void navigate({ to: "/admin", search: { tab: "vehicles", id: vehicleId } as never });
  };
  // Reference cell: 64×40 pill, fully rounded ends. `size` does not change the look.
  const frame = "h-10 w-16 shrink-0 overflow-hidden rounded-full bg-[#F1F1F4]";
  const showUrl = Boolean(photoUrl) && !photoFailed;
  const thumb = showUrl ? (
    <img src={photoUrl!} alt="" className="h-full w-full object-cover" onError={() => setPhotoFailed(true)} />
  ) : photo ? (
    photo
  ) : (
    <VehicleStaffPhoto path={thumbnailPath} name={p.title} className="h-full w-full object-cover" />
  );
  const canOpen = Boolean((showUrl || thumbnailPath) && !photo);
  return (
    <div className={`flex min-w-0 items-center gap-3 ${className}`} data-testid="vehicle-cell" data-vehicle-size={size}>
      {canOpen ? (
        <button
          type="button"
          aria-label={onThumbClick ? `View Photos: ${p.title}` : `Enlarge Photo Of ${p.title}`}
          title={thumbBusy ? "Loading Photos…" : onThumbClick ? `View ${p.title} Photos` : undefined}
          disabled={thumbBusy}
          data-vehicle-photo
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (onThumbClick) {
              onThumbClick(e);
              return;
            }
            setOpen(true);
          }}
          className={`${frame} ${onThumbClick ? "disabled:cursor-wait" : "cursor-zoom-in"}`}
        >
          {thumb}
        </button>
      ) : (
        <span className={frame} data-vehicle-photo>
          {thumb}
        </span>
      )}
      {thumbOnly ? null : (
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-1.5" data-vehicle-title>
            <span className="truncate text-[16px] font-normal leading-tight text-[#111114]">{p.title}</span>
            {titleExtra}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
            <span className="block truncate text-[13px] leading-tight text-[#8A8A93]" data-vehicle-details>{detailsAfterPlate ? <>{p.plate ? `${p.plate} · ` : ""}{detailsAfterPlate}</> : compactPlateVin ? ([p.plate, p.vinLast6].filter(Boolean).join(" · ") || null) : p.detailLine}</span>
            {trailing}
          </span>
          {after}
        </span>
      )}
      {(thumbnailPath || photoUrl) && !onThumbClick ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="max-w-3xl" onClick={(e) => e.stopPropagation()}>
            <DialogHeader>
              <DialogTitle>
                {vehicleId ? (
                  <button type="button" className={`font-[inherit] text-inherit ${vehicleLink}`} data-testid="vehicle-photo-title" onClick={openVehicle}>
                    {p.title}
                  </button>
                ) : p.title}
              </DialogTitle>
            </DialogHeader>
            <div className="overflow-hidden rounded-lg bg-soft">
              {photoUrl ? (
                <LightboxPhoto url={photoUrl} title={p.title} thumbnailPath={thumbnailPath} />
              ) : (
                <VehicleStaffPhoto path={thumbnailPath} name={p.title} className="max-h-[70vh] w-full object-contain" />
              )}
            </div>
            {vehicleId ? (
              <button type="button" className={`text-left text-sm text-muted-foreground ${vehicleLink}`} data-testid="vehicle-photo-plate" onClick={openVehicle}>
                {p.detailLine}
              </button>
            ) : (
              <p className="text-sm text-muted-foreground">{p.detailLine}</p>
            )}
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

type Pending = { resolve: (c: VehicleCardData | null) => void };
let queue = new Map<string, Pending[]>();
let timer: ReturnType<typeof setTimeout> | null = null;

/** One server read for every row that asked within the same 25 ms, not one per row. */
function batchedVehicleCard(id: string, load: (ids: string[]) => Promise<VehicleCardData[]>): Promise<VehicleCardData | null> {
  return new Promise((resolve) => {
    queue.set(id, [...(queue.get(id) ?? []), { resolve }]);
    if (timer) return;
    timer = setTimeout(async () => {
      const batch = queue;
      queue = new Map();
      timer = null;
      const ids = [...batch.keys()];
      const valid = ids.filter(isVehicleUuid);
      for (const pid of ids) {
        if (!isVehicleUuid(pid)) for (const w of batch.get(pid) ?? []) w.resolve(null);
      }
      try {
        for (let i = 0; i < valid.length; i += 200) {
          const part = valid.slice(i, i + 200);
          const cards = new Map(vehicleCardsFromResponse<VehicleCardData>(await load(part)).map((c) => [c.id, c]));
          for (const pid of part) for (const w of batch.get(pid) ?? []) w.resolve(cards.get(pid) ?? null);
        }
      } catch {
        // A failed batch must not blank every row: each cell keeps its fallback photo, plate and VIN.
        for (const waiters of batch.values()) for (const w of waiters) w.resolve(null);
      }
    }, 25);
  });
}

/**
 * For cards and lists that only hold a vehicle id: fetches photo, plate,
 * VIN last 6 and year make model once per id (cached), then renders VehicleCell.
 * `fallback` fields show while loading or if the read fails.
 */
export function LinkedVehicleCell({
  vehicleId,
  fallback,
  thumbnailPath = null,
  ...rest
}: {
  vehicleId: string | null | undefined;
  fallback?: VehicleCellInput;
  thumbnailPath?: string | null;
} & Omit<React.ComponentProps<typeof VehicleCell>, "vehicle" | "thumbnailPath">) {
  const fetchCards = useServerFn(getVehicleCards);
  const q = useQuery({
    queryKey: ["vehicle-card", vehicleId],
    enabled: isVehicleUuid(vehicleId),
    staleTime: 5 * 60_000,
    queryFn: () => batchedVehicleCard(vehicleId as string, (ids) => fetchCards({ data: { vehicleIds: ids } })),
  });
  if (!vehicleId || vehicleId === "none") return <span className="text-sm text-muted-foreground">No Vehicle Assigned</span>;
  const shown = linkedVehicleDisplay(fallback, q.data, thumbnailPath);
  return <VehicleCell {...rest} vehicleId={vehicleId} vehicle={shown.vehicle} thumbnailPath={shown.thumbnailPath} />;
}

/** LinkedVehicleCell when the row has a vehicle id; otherwise the plain label it already had. */
export function VehicleOrLabel({ vehicleId, label, ...rest }: { vehicleId?: string | null; label?: string | null } & Omit<React.ComponentProps<typeof LinkedVehicleCell>, "vehicleId" | "fallback">) {
  if (!vehicleId) return <span>{label || "—"}</span>;
  return <LinkedVehicleCell vehicleId={vehicleId} fallback={{ label }} {...rest} />;
}

function LightboxPhoto({ url, title, thumbnailPath }: { url: string; title: string; thumbnailPath?: string | null }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <VehicleStaffPhoto path={thumbnailPath ?? null} name={title} className="max-h-[70vh] w-full object-contain" />;
  return <img src={url} alt={title} className="max-h-[70vh] w-full object-contain" onError={() => setFailed(true)} />;
}
