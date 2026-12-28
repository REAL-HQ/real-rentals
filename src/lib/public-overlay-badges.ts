/**
 * Overlay pills drawn on top of public vehicle photos (/fleet cards, homepage
 * cards, and the public vehicle detail gallery).
 *
 * These sit over bright skies, palm trees and dark scenes, so every fill is a
 * flat, fully opaque pastel with a crisp border, dark readable text and a
 * light shadow. Never use translucent rgba() or /NN opacity fills here: they
 * wash out over the photo (Dolmar, Dec 28 2026).
 */

const BASE = "font-semibold shadow-sm";

/** Top-left status pill: Available. Flat pastel green KPI palette. */
export const PUBLIC_OVERLAY_AVAILABLE = "border-[#86EFAC] bg-[#DCFCE7] text-[#15803D] " + BASE;

/** Reserved / pending / coming soon: flat pastel yellow. */
export const PUBLIC_OVERLAY_PENDING = "border-[#FDE047] bg-[#FEF9C3] text-[#A16207] " + BASE;

/** Rented / on rent / assigned: flat pastel blue. */
export const PUBLIC_OVERLAY_RENTED = "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] " + BASE;

/** Maintenance / unavailable / out of service: flat pastel red. */
export const PUBLIC_OVERLAY_UNAVAILABLE = "border-[#FCA5A5] bg-[#FEE2E2] text-[#DC2626] " + BASE;

/** Anything else: solid white with dark slate text. */
export const PUBLIC_OVERLAY_NEUTRAL = "border-slate-200 bg-white text-slate-900 " + BASE;

/** Top-right fuel pill (Gas / Hybrid / Electric): solid white, dark slate text. */
export const PUBLIC_OVERLAY_FUEL = "border-slate-200 bg-white text-slate-900 " + BASE;

function statusKey(status: string | null | undefined): string {
  return String(status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

export function publicOverlayStatusClass(status: string | null | undefined): string {
  const key = statusKey(status);
  if (key === "available") return PUBLIC_OVERLAY_AVAILABLE;
  if (["reserved", "pending_reservation", "coming_soon", "available_soon"].includes(key)) return PUBLIC_OVERLAY_PENDING;
  if (["rented", "on_rent", "assigned"].includes(key)) return PUBLIC_OVERLAY_RENTED;
  if (["maintenance", "unavailable", "onboarding", "needs_setup", "out_of_service"].includes(key)) return PUBLIC_OVERLAY_UNAVAILABLE;
  return PUBLIC_OVERLAY_NEUTRAL;
}

/** Same wording VehicleStatusBadge used on the public detail gallery. */
export function publicOverlayStatusLabel(status: string | null | undefined): string {
  const key = statusKey(status);
  if (key === "on_rent") return "Rented";
  if (key === "onboarding") return "Needs Setup";
  if (!key) return "Not Set";
  return key.split("_").filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
