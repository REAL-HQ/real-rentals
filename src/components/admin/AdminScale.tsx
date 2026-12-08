import { useEffect } from "react";

/** The class the back office puts on <html> while its shell is on screen. The rule is in styles.css. */
export const ADMIN_SCALE_CLASS = "admin-scale";
/** 100% browser zoom shows the back office the way Chrome's 90% zoom used to. */
export const ADMIN_SCALE = 0.9;

/**
 * Scales the back office to 90% (Dolmar, Dec 8 2026). Mounted only inside the signed-in admin
 * shell, so public pages, the renter portal and the owner portal are never scaled. The class goes
 * on <html> so menus, popovers and dialogs (which render outside the shell) scale with the page
 * and stay lined up with what opened them. Phones (under 768px) are left alone by the CSS rule.
 */
export function AdminScale() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add(ADMIN_SCALE_CLASS);
    return () => root.classList.remove(ADMIN_SCALE_CLASS);
  }, []);
  return null;
}
