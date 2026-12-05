import { parseLoginRole, type LoginRoleId } from "./login-roles";

// Presentation only: stored choices never establish account permissions.
export const LOGIN_ROLE_PREFERENCE_KEY = "real-rentals.login-role";

export function preferredLoginRole(saved: unknown, explicit?: LoginRoleId): LoginRoleId {
  return explicit ?? parseLoginRole(saved) ?? "driver";
}

export function readLoginRolePreference(storage: Pick<Storage, "getItem">, explicit?: LoginRoleId): LoginRoleId {
  try {
    return preferredLoginRole(storage.getItem(LOGIN_ROLE_PREFERENCE_KEY), explicit);
  } catch {
    return preferredLoginRole(null, explicit);
  }
}

export function rememberLoginRole(storage: Pick<Storage, "setItem">, role: LoginRoleId): void {
  try {
    storage.setItem(LOGIN_ROLE_PREFERENCE_KEY, role);
  } catch {
    // A blocked browser store must not prevent sign-in.
  }
}