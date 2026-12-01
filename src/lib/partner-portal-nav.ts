import type { LucideIcon } from "lucide-react";
import { Car, DollarSign, Landmark, PlusCircle, Receipt, UserRound, Wrench } from "lucide-react";

/** Deep-link values for /partner?tab=. Existing tabs stay valid; service is new. */
export const PARTNER_PORTAL_TABS = ["vehicles", "add", "earnings", "service", "payouts", "bank", "profile"] as const;
export type PartnerPortalTab = (typeof PARTNER_PORTAL_TABS)[number];

export function isPartnerPortalTab(value: unknown): value is PartnerPortalTab {
  return typeof value === "string" && (PARTNER_PORTAL_TABS as readonly string[]).includes(value);
}

export type PartnerPortalNavItem = {
  id: PartnerPortalTab;
  label: string;
  icon: LucideIcon;
};

export type PartnerPortalNavGroup = {
  group: string;
  items: PartnerPortalNavItem[];
};

/**
 * Left-menu groups for the owner portal, matching the admin rail: a short
 * group label, then 1-2 word Title Case items with icons.
 */
export const PARTNER_PORTAL_NAV: PartnerPortalNavGroup[] = [
  {
    group: "VEHICLES",
    items: [
      { id: "vehicles", label: "My Vehicles", icon: Car },
      { id: "add", label: "Add Vehicle", icon: PlusCircle },
    ],
  },
  { group: "EARNINGS", items: [{ id: "earnings", label: "Earnings", icon: DollarSign }] },
  { group: "SERVICE", items: [{ id: "service", label: "Service", icon: Wrench }] },
  { group: "PAYOUTS", items: [{ id: "payouts", label: "Payouts", icon: Receipt }] },
  { group: "BANK", items: [{ id: "bank", label: "Bank", icon: Landmark }] },
  { group: "PROFILE", items: [{ id: "profile", label: "Profile", icon: UserRound }] },
];

export function partnerPortalNavLabel(tab: PartnerPortalTab): string {
  for (const group of PARTNER_PORTAL_NAV) {
    const item = group.items.find((entry) => entry.id === tab);
    if (item) return item.label;
  }
  return "My Vehicles";
}

/** Maintenance and related costs already exposed on the earnings expense list. */
export const SERVICE_EXPENSE_CATEGORIES = new Set([
  "maintenance",
  "repair",
  "tires",
  "cleaning",
  "towing",
  "fuel",
]);

export function isServiceExpense(category: string | null | undefined): boolean {
  return SERVICE_EXPENSE_CATEGORIES.has(String(category ?? "").toLowerCase());
}

export function partnerPortalSectionLocked(
  sections: { earnings?: boolean; service?: boolean; payouts?: boolean; bank?: boolean } | null | undefined,
  tab: PartnerPortalTab,
): boolean {
  if (!sections) return false;
  if (tab === "earnings") return !sections.earnings;
  if (tab === "service") return !sections.service;
  if (tab === "payouts") return !sections.payouts;
  if (tab === "bank") return !sections.bank;
  return false;
}
