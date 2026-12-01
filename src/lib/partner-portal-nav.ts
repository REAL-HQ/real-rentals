import type { LucideIcon } from "lucide-react";
import { Car, DollarSign, Inbox, LayoutDashboard, PlusCircle, Receipt, UserRound, Wrench } from "lucide-react";

/**
 * Deep-link values for /partner?tab=. Every earlier value stays valid. Overview
 * (the default), Inbox and Account are new; bank, profile and alerts are the
 * sub-sections of Account, so old ?tab=bank and ?tab=profile links still land
 * on the same form.
 */
export const PARTNER_PORTAL_TABS = ["overview", "vehicles", "add", "earnings", "service", "payouts", "inbox", "account", "bank", "profile", "alerts"] as const;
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
  { group: "OVERVIEW", items: [{ id: "overview", label: "Overview", icon: LayoutDashboard }] },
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
  { group: "INBOX", items: [{ id: "inbox", label: "Inbox", icon: Inbox }] },
  { group: "ACCOUNT", items: [{ id: "account", label: "Account", icon: UserRound }] },
];

/** Account sub-sections: Profile, Bank and Alerts. The first two keep their old deep links. */
export const PARTNER_ACCOUNT_SECTIONS = [
  { id: "profile", label: "Profile" },
  { id: "bank", label: "Bank" },
  { id: "alerts", label: "Alerts" },
] as const;
export type PartnerAccountSection = (typeof PARTNER_ACCOUNT_SECTIONS)[number]["id"];

export function isAccountTab(tab: PartnerPortalTab): boolean {
  return tab === "account" || tab === "profile" || tab === "bank" || tab === "alerts";
}

/** The sub-section an Account tab value opens. ?tab=account opens Profile. */
export function accountSectionFor(tab: PartnerPortalTab): PartnerAccountSection {
  return tab === "bank" ? "bank" : tab === "alerts" ? "alerts" : "profile";
}

/** The left-menu item a tab belongs to (Bank, Profile and Alerts live under Account). */
export function partnerNavItemFor(tab: PartnerPortalTab): PartnerPortalTab {
  return isAccountTab(tab) ? "account" : tab;
}

export function partnerPortalNavLabel(tab: PartnerPortalTab): string {
  const home = partnerNavItemFor(tab);
  for (const group of PARTNER_PORTAL_NAV) {
    const item = group.items.find((entry) => entry.id === home);
    if (item) return item.label;
  }
  return "Overview";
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
