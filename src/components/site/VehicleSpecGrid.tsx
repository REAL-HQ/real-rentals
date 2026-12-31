import { Car, DoorOpen, Fuel, Leaf, Users, Zap, type LucideIcon } from "lucide-react";
import { normalizeDisplayText } from "@/lib/display-normalize";

export type VehicleFuelKind = "gas" | "hybrid" | "ev";

export function fuelDisplay(fuel: VehicleFuelKind): { label: string; Icon: LucideIcon } {
  if (fuel === "ev") return { label: "Electric", Icon: Zap };
  if (fuel === "hybrid") return { label: "Hybrid", Icon: Leaf };
  return { label: "Gas", Icon: Fuel };
}

export function fuelKind(value: string | null | undefined): VehicleFuelKind {
  return value === "ev" || value === "hybrid" ? value : "gas";
}

export function displayBodyType(value: string | null | undefined): string {
  const raw = (value ?? "").trim();
  if (!raw || raw === "—") return "—";
  // Body type is a stored code ("suv", "sedan"), not typed text: keep its previous display casing.
  const v = raw === raw.toLowerCase() && /[a-z]/.test(raw) ? raw.toUpperCase() : raw;
  return normalizeDisplayText(v);
}

export function VehicleSpecGrid({
  bodyTypeLabel,
  seatsLabel,
  doorsLabel,
  fuel,
  variant = "plain",
  className = "",
}: {
  bodyTypeLabel: string;
  seatsLabel: string;
  doorsLabel: string;
  fuel: VehicleFuelKind;
  variant?: "plain" | "boxed";
  className?: string;
}) {
  const fuelMeta = fuelDisplay(fuel);
  const items = [
    { Icon: Car, label: "Type", value: displayBodyType(bodyTypeLabel) },
    { Icon: Users, label: "Seats", value: seatsLabel || "—" },
    { Icon: DoorOpen, label: "Doors", value: doorsLabel || "—" },
    { Icon: fuelMeta.Icon, label: "Fuel", value: fuelMeta.label },
  ];

  if (variant === "boxed") {
    return (
      <div className={`grid grid-cols-2 gap-4 text-sm ${className}`.trim()}>
        {items.map((item) => (
          <div key={item.label} className="flex min-w-0 items-center gap-3 rounded-xl bg-soft p-4">
            <item.Icon className="h-5 w-5 shrink-0 text-real-red" strokeWidth={1.75} />
            <div className="min-w-0">
              <div className="text-[10px] tracking-wider text-muted-foreground">{item.label}</div>
              <div className="truncate font-medium">{item.value}</div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={`grid grid-cols-2 gap-x-3 gap-y-2 ${className}`.trim()}>
      {items.map((item) => (
        <div key={item.label} className="flex min-w-0 items-center gap-1.5">
          <item.Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span className="truncate">
            {item.label}: {item.value}
          </span>
        </div>
      ))}
    </div>
  );
}
