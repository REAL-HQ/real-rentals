import type { LucideIcon } from "lucide-react";
import { Car, DollarSign, Inbox, LayoutDashboard, Receipt, UserRound, Wrench } from "lucide-react";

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

/**
 * Left-menu items for the owner portal: 1-2 word Title Case labels with icons,
 * and no section headings (the headings repeated the item names).
 * `add` stays a valid deep link and opens the Add Vehicle modal.
 */
export const PARTNER_PORTAL_NAV: PartnerPortalNavItem[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "vehicles", label: "Vehicles", icon: Car },
  { id: "earnings", label: "Earnings", icon: DollarSign },
  { id: "service", label: "Service", icon: Wrench },
  { id: "payouts", label: "Payments", icon: Receipt },
  { id: "inbox", label: "Inbox", icon: Inbox },
  { id: "account", label: "Account", icon: UserRound },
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

/** The left-menu item a tab belongs to (Bank, Profile and Alerts live under Account; Add opens under Vehicles). */
export function partnerNavItemFor(tab: PartnerPortalTab): PartnerPortalTab {
  if (isAccountTab(tab)) return "account";
  if (tab === "add") return "vehicles";
  return tab;
}

export function partnerPortalNavLabel(tab: PartnerPortalTab): string {
  const home = partnerNavItemFor(tab);
  return PARTNER_PORTAL_NAV.find((item) => item.id === home)?.label ?? "Overview";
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
