/**
 * Make an address a driver's primary address, or change the primary address
 * text, without tripping the one-primary-per-driver rule
 * (driver_addresses_one_primary, a unique index on application_id WHERE
 * is_primary).
 *
 * Root cause of the silent "Make Primary" failure (Nov 30 2026, Jayson):
 * the old path wrote applications.address first, and the database trigger
 * then marked the matching address row primary BEFORE clearing the old one.
 * The unique index refused it and the whole save rolled back. This core
 * clears the old primary first, then sets the new one (restoring the old one
 * if the second step fails), and the existing triggers copy the primary
 * address onto the application. Every failure throws a real error.
 */
import { normalizeAddress, type AddressParts } from "@/lib/driver-addresses";

type Admin = any;

export type PrimaryAddressRow = {
  id: string;
  line1: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  is_primary: boolean | null;
};

export type SetPrimaryInput = { applicationId: string; addressId?: string | null; parts?: AddressParts | null };

export type SetPrimaryResult = {
  changed: boolean;
  addressId: string;
  application: { address: string | null; city: string | null; state: string | null; zip: string | null };
};

const DUPLICATE = "That address is already on this profile.";

function key(p: { line1?: string | null; city?: string | null; state?: string | null; zip?: string | null }): string {
  const n = normalizeAddress({ line1: p.line1 ?? null, city: p.city ?? null, state: p.state ?? null, zip: p.zip ?? null });
  if (!n) return "";
  const t = (v: string | null | undefined) => String(v ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return [t(n.line1), t(n.city), t(n.state), t(n.zip)].join("|");
}

function failMessage(error: { code?: string; message?: string } | null | undefined, fallback: string): string {
  if (error?.code === "23505") return DUPLICATE;
  return error?.message ? `${fallback} (${error.message})` : fallback;
}

/** Which row should become primary: the named row, else an existing row with the same address. */
export function pickPrimaryTarget(rows: PrimaryAddressRow[], input: SetPrimaryInput): PrimaryAddressRow | null {
  if (input.addressId) return rows.find((r) => r.id === input.addressId) ?? null;
  const want = input.parts ? key(input.parts) : "";
  if (!want) return null;
  return rows.find((r) => key(r) === want) ?? null;
}

export async function setPrimaryAddressCore(admin: Admin, input: SetPrimaryInput): Promise<SetPrimaryResult> {
  const appId = input.applicationId;
  const read = await admin.from("driver_addresses").select("id,line1,city,state,zip,is_primary").eq("application_id", appId);
  if (read.error) throw new Error(failMessage(read.error, "Could not read the addresses"));
  const rows = (read.data ?? []) as PrimaryAddressRow[];
  const current = rows.filter((r) => r.is_primary);
  const target = pickPrimaryTarget(rows, input);
  if (input.addressId && !target) throw new Error("That address is no longer on this profile. Refresh and try again.");

  let changed = false;
  let addressId: string;
  if (target) {
    addressId = target.id;
    if (!target.is_primary) {
      // 1. Clear the old primary first, so the unique index never sees two.
      const clear = await admin.from("driver_addresses").update({ is_primary: false, updated_at: new Date().toISOString() }).eq("application_id", appId).eq("is_primary", true);
      if (clear.error) throw new Error(failMessage(clear.error, "Could not change the primary address"));
      // 2. Set the new one. The apply-primary trigger copies it onto the application.
      const set = await admin.from("driver_addresses").update({ is_primary: true, updated_at: new Date().toISOString() }).eq("id", target.id).eq("application_id", appId).select("id");
      if (set.error || !((set.data ?? []) as any[]).length) {
        // Put the old primary back so the driver is never left without one.
        for (const old of current) {
          await admin.from("driver_addresses").update({ is_primary: true, updated_at: new Date().toISOString() }).eq("id", old.id);
        }
        throw new Error(failMessage(set.error, "Could not change the primary address"));
      }
      changed = true;
    }
  } else {
    const parts = normalizeAddress(input.parts ?? null);
    if (!parts?.line1) throw new Error("Enter an address");
    const patch = { line1: parts.line1 ?? "", city: parts.city, state: parts.state, zip: parts.zip, updated_at: new Date().toISOString() };
    if (current[0]) {
      // New text for the primary address: edit it in place (only one primary is involved).
      const upd = await admin.from("driver_addresses").update(patch).eq("id", current[0].id).select("id");
      if (upd.error || !((upd.data ?? []) as any[]).length) throw new Error(failMessage(upd.error, "Could not save the address"));
      addressId = current[0].id;
    } else {
      const ins = await admin.from("driver_addresses").insert({ application_id: appId, ...patch, label: "Application address", source: "application", is_primary: true }).select("id").single();
      if (ins.error || !ins.data) throw new Error(failMessage(ins.error, "Could not save the address"));
      addressId = ins.data.id as string;
    }
    changed = true;
  }

  // Read back what the application now says, so the screen shows the saved value.
  const app = await admin.from("applications").select("address,city,state,zip").eq("id", appId).maybeSingle();
  if (app.error || !app.data) throw new Error(failMessage(app.error, "The address was saved but could not be read back. Refresh to check"));
  return { changed, addressId, application: app.data };
}
