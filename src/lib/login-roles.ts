/**
 * Unified public sign-in roles (Driver, Owner, Team / Admin). The selected role is
 * checked against the account's grants before the visitor is sent into that
 * area. Accounts are created by approval, invite or Reserved, never from this
 * page.
 */
import { tierFromRoles } from "@/lib/roles";

export const LOGIN_ROLES = [
  { id: "driver", label: "Driver", href: "/portal" },
  { id: "partner", label: "Owner", href: "/owner" },
  { id: "team", label: "Team / Admin", href: "/admin" },
] as const;

export type LoginRoleId = (typeof LOGIN_ROLES)[number]["id"];

export const LOGIN_ROLE_IDS = LOGIN_ROLES.map((r) => r.id) as [LoginRoleId, ...LoginRoleId[]];

export function parseLoginRole(value: unknown): LoginRoleId | undefined {
  return LOGIN_ROLE_IDS.includes(value as LoginRoleId) ? (value as LoginRoleId) : undefined;
}

export const LOGIN_ROLE_MISSING: Record<LoginRoleId, string> = {
  driver: "This Login Isn't Set Up As A Driver",
  partner: "This Login Isn't Set Up As An Owner",
  team: "This Login Isn't Set Up For Admin Access",
};

export function loginDestination(role: LoginRoleId): string {
  return LOGIN_ROLES.find((r) => r.id === role)!.href;
}

export function loginRoleAllowed(
  role: LoginRoleId,
  access: { roles: readonly string[]; partnerStatus?: string | null; hasDriverAccount?: boolean },
): boolean {
  if (role === "team") return tierFromRoles([...access.roles]) != null;
  if (role === "partner") {
    return access.roles.includes("partner") && access.partnerStatus === "active";
  }
  return access.roles.includes("driver") || access.hasDriverAccount === true;
}
