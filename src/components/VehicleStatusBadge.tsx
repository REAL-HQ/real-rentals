import type { HTMLAttributes } from "react";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { displayTitleCase } from "@/lib/display-normalize";

/** Presentation only: the supplied status/label remains the authoritative value. */
export function VehicleStatusBadge({ status, label, className, variant: variantOverride, ...props }: {
  status?: string | null;
  label?: string;
  className?: string;
  /** Use a Badge variant directly. Readiness pills pass this so they share this pill. */
  variant?: BadgeProps["variant"];
  "data-testid"?: string;
} & Omit<HTMLAttributes<HTMLDivElement>, "className">) {
  const key = (status ?? "").trim().toLowerCase().replace(/ /g, "_");
  const variant = variantOverride ?? (key === "available" ? "white"
    : key === "pending_reservation" ? "pending"
    : key === "reserved" ? "warning"
    : ["rented", "on_rent"].includes(key) ? "success"
    : key === "assigned" ? "occupied"
    : key === "for_sale" ? "sale"
    : key === "retired" ? "attention"
    : ["maintenance", "unavailable", "onboarding", "needs_setup", "out_of_service"].includes(key) ? "attention" : "neutral");
  return <Badge variant={variant} data-vehicle-status={key || "unknown"} className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${className ?? ""}`} {...props}>
    {label ?? (key === "on_rent" ? "Rented" : key === "onboarding" ? "Needs Setup" : key === "for_sale" ? "For Sale" : key === "retired" ? "Retired" : displayTitleCase(status?.replace(/_/g, " ") ?? "") || "Not Set")}
  </Badge>;
}