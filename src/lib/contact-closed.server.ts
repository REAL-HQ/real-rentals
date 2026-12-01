/**
 * Server lookups behind the send backstops (sendSms, sendEmail). Reads only.
 * A failed read answers "not closed": the senders' own checks already ran, and
 * a read hiccup must not stop a transactional message. See contact-closed.ts.
 */
import { isContactClosed } from "@/lib/contact-closed";

type Admin = any;

/** True when this application's Contact Status is Declined or Unqualified. */
export async function isApplicationContactClosed(admin: Admin, applicationId: string | null | undefined): Promise<boolean> {
  if (!applicationId) return false;
  try {
    const { data, error } = await admin.from("applications").select("contact_status").eq("id", applicationId).maybeSingle();
    if (error) return false;
    return isContactClosed(data);
  } catch {
    return false;
  }
}

/** True when the newest live application for this email is Declined or Unqualified. */
export async function isEmailContactClosed(admin: Admin, email: string | null | undefined): Promise<boolean> {
  const e = String(email ?? "").trim().toLowerCase();
  if (!e.includes("@")) return false;
  try {
    const { data, error } = await admin
      .from("applications")
      .select("contact_status,created_at")
      .ilike("email", e.replace(/[\\%_]/g, (c) => `\\${c}`))
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !Array.isArray(data) || !data[0]) return false;
    return isContactClosed(data[0]);
  } catch {
    return false;
  }
}
