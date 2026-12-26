import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireStaff } from "@/lib/roles.server";
import { tierAllows } from "@/lib/roles";
import { driverProfileId, projectDriverRow, type DriverListRow } from "@/lib/drivers-list";

/**
 * The Drivers list read, moved to the server.
 *
 * It used to be `supabase.from("applications").select("*")` in the browser,
 * which worked only because RLS let every staff tier read the whole row.
 * Security migration 0031 ends a Coordinator's direct read of that table, so
 * the list would go empty for them — and "give the Coordinator the table
 * back" is the wrong repair, because the row carries licence numbers, dates
 * of birth, addresses and card digits.
 *
 * So the read happens here, through the service role, and the tier decides
 * what comes back: an Owner or Manager gets the row as before, a Coordinator
 * gets the operational fields and nothing else. The sensitive fields are
 * ABSENT from their answer, so no browser, devtools session or forged
 * request can recover them.
 *
 * It is the same applications row, read once. No second table, no copy, no
 * parallel contact-status store.
 */

export type DriverListResult = {
  rows: DriverListRow[];
  /** False for a Coordinator: the rows carry operational fields only. */
  canSeeSensitive: boolean;
};

export const listDriverRows = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<DriverListResult> => {
    // Owner, Manager or Coordinator. Everyone below is refused here, before
    // a single row is read.
    const actor = await requireStaff(context.userId);
    const canSeeSensitive = tierAllows(actor.tier, "manager");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data, error } = await supabaseAdmin
      .from("applications")
      .select("*")
      .neq("status", "duplicate")
      .is("deleted_at", null)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);

    return {
      rows: ((data ?? []) as DriverListRow[]).map((r) => projectDriverRow(r, canSeeSensitive)),
      canSeeSensitive,
    };
  });

/**
 * One application for a deep link, with the same tier projection as the list.
 *
 * The list query does not page, and PostgREST stops at its max-rows (1000 on
 * Supabase), newest first. An older applicant is in the database but not in
 * that page, so ?tab=drivers&id= used to land on the list. This is that same
 * read for the one id the address bar named, including a merged duplicate's
 * surviving profile.
 */
export const getDriverListRow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<DriverListRow | null> => {
    const actor = await requireStaff(context.userId);
    const canSeeSensitive = tierAllows(actor.tier, "manager");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const load = async (id: string) => {
      const { data: row, error } = await supabaseAdmin.from("applications").select("*").eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      return (row ?? null) as DriverListRow | null;
    };
    let row = await load(data.id);
    let target = driverProfileId(row as { id: string; status?: string | null; deleted_at?: string | null; primary_application_id?: string | null } | null);
    if (target && row && target !== row.id) {
      row = await load(target);
      target = driverProfileId(row as { id: string; status?: string | null; deleted_at?: string | null; primary_application_id?: string | null } | null);
    }
    if (!row || target !== row.id) return null;
    const projected = projectDriverRow(row, canSeeSensitive);
    // The profile reads applications.card_last4 and weekly_rent. The live card
    // and the daily plan often sit on the rental instead.
    const { data: rental } = target ? await supabaseAdmin.from("rentals").select("id,weekly_rate,billing_cadence,daily_rate,card_last4,card_brand,stripe_payment_method_id,status").eq("application_id", target).in("status", ["active", "reserved"]).order("start_date", { ascending: false }).limit(1).maybeSingle() : { data: null };
    if (rental) {
      if (!projected.card_last4 && rental.card_last4) projected.card_last4 = rental.card_last4;
      if (!projected.card_brand && rental.card_brand) projected.card_brand = rental.card_brand;
      if (!projected.stripe_payment_method_id && rental.stripe_payment_method_id) projected.stripe_payment_method_id = rental.stripe_payment_method_id;
      const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
      const plan = (await loadDailyRentPlans(supabaseAdmin)).get(String(rental.id));
      if (plan?.dailyRate) {
        projected.daily_rate = plan.dailyRate;
        projected.billing_cadence = "daily";
      } else if (rental.daily_rate) {
        projected.daily_rate = rental.daily_rate;
        projected.billing_cadence = rental.billing_cadence;
      }
    }
    if (!projected.card_last4 && projected.stripe_payment_method_id) projected.card_last4 = "Card";
    return projected;
  });
