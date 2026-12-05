/**
 * Keep an applicant in their own draft on the device they are using.
 *
 * Why this exists (Dolmar, Dec 5): the resume token lived only in
 * sessionStorage, which is per tab. On a phone, leaving the browser to grab a
 * screenshot from the Uber app, opening the secure link in the mail app's
 * in-app browser, or the OS discarding a backgrounded tab all start a fresh
 * tab with an empty sessionStorage. /thank-you then had no token, the
 * applicant went back to /apply, typed their email, matched their own draft,
 * and was told to use a secure link. They were knocked out mid-application.
 *
 * So the same session token is also kept in localStorage, with the time of
 * the last save, for this origin on this device only. It is refreshed on
 * every successful save and cleared when the applicant finishes, when the
 * link stops working, or when the draft is decided.
 *
 * What it does and does not unlock:
 *
 *  - /thank-you with no token in the URL or tab reopens the draft silently
 *    while it was saved within ACTIVE_WINDOW_MS. That is the "tab got
 *    discarded" case.
 *  - /apply offers a one-tap Continue for the same window, and sends the
 *    stored token with the Step 1 form. The server resumes only when it is a
 *    live session token for exactly the application that email matched. A
 *    different device or browser has no token, so typing someone else's email
 *    still only sends the secure link to the address on file.
 *
 * Nothing here is a new credential: it is the session token the browser
 * already held, kept a little longer on the same device.
 */
const KEY = "rr.device-draft";

/** How long after the last save a draft reopens without the applicant typing anything. */
export const ACTIVE_WINDOW_MS = 24 * 60 * 60 * 1000;

export type DeviceDraft = { token: string; savedAt: number };

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function store(): Store | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function parseDeviceDraft(raw: string | null): DeviceDraft | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<DeviceDraft>;
    if (typeof v.token !== "string" || v.token.length < 20 || v.token.length > 200) return null;
    if (typeof v.savedAt !== "number" || !Number.isFinite(v.savedAt)) return null;
    return { token: v.token, savedAt: v.savedAt };
  } catch {
    return null;
  }
}

/** The stored draft regardless of age (for the Step 1 form's proof of possession). */
export function readDeviceDraft(s: Store | null = store()): DeviceDraft | null {
  if (!s) return null;
  try {
    return parseDeviceDraft(s.getItem(KEY));
  } catch {
    return null;
  }
}

/** The stored token only if it was saved within the active window. */
export function activeDeviceDraftToken(nowMs: number, s: Store | null = store()): string | null {
  const d = readDeviceDraft(s);
  if (!d) return null;
  // A clock that went backwards still counts as recent; one far ahead does not.
  if (d.savedAt - nowMs > 5 * 60_000) return null;
  return nowMs - d.savedAt <= ACTIVE_WINDOW_MS ? d.token : null;
}

/** Remember (or refresh) this device's draft. Call on open and on every successful save. */
export function rememberDeviceDraft(token: string, nowMs = Date.now(), s: Store | null = store()) {
  if (!s || !token || token.length < 20 || token.length > 200) return;
  // Card links never resume an application.
  if (token.startsWith("card.")) return;
  try {
    s.setItem(KEY, JSON.stringify({ token, savedAt: nowMs }));
  } catch {
    /* private mode or full storage: the tab token still works */
  }
}

/** Forget the draft, optionally only when it is this token. */
export function forgetDeviceDraft(token?: string, s: Store | null = store()) {
  if (!s) return;
  try {
    if (token) {
      const d = readDeviceDraft(s);
      if (d && d.token !== token) return;
    }
    s.removeItem(KEY);
  } catch {
    /* nothing to clean up */
  }
}
