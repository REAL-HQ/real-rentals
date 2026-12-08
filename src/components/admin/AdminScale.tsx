import { useEffect } from "react";

/** The class the back office puts on <html> while its shell is on screen. The rule is in styles.css. */
export const ADMIN_SCALE_CLASS = "admin-scale";
/** 100% browser zoom shows the back office the way Chrome's 90% zoom used to. */
export const ADMIN_SCALE = 0.9;

/**
 * Every route that turns the scale on (Dolmar, Dec 8 2026: all back-office pages for every role).
 *   /admin         the back office, every tab, plus its own sign-in and no-access screens
 *   /login         the sign-in screen (one screen for Driver, Owner and Team, so renters see it at 90% too)
 *   /set-password  set or reset a password (staff and owner invites; shared with renters)
 *   /invite        accepting a back-office invitation
 *   /auth/confirm  the email-link confirmation step before /set-password
 *   /owner         the Owner Portal, including the staff "view as" screens
 * Public marketing pages, apply, booking, signing pages and the renter portal are never scaled.
 */
export const BACK_OFFICE_SCALE_ROUTES = ["admin.tsx", "login.tsx", "set-password.tsx", "invite.tsx", "auth/confirm.tsx", "owner.tsx"] as const;

/**
 * Scales a back-office screen to 90% (Dolmar, Dec 8 2026). Mounted by the routes listed above and
 * nowhere else, so public pages and the renter portal are never scaled. The class goes on <html>
 * so menus, popovers and dialogs (which render outside the page) scale with it and stay lined up
 * with what opened them. Phones (under 768px) are left alone by the CSS rule.
 */
export function AdminScale() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add(ADMIN_SCALE_CLASS);
    return () => root.classList.remove(ADMIN_SCALE_CLASS);
  }, []);
  return null;
}
