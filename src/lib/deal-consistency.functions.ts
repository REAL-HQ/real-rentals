import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { DealConsistency } from "@/lib/deal-consistency";

// The Overview mismatch banner (deal-consistency.ts). Manager and above, read only: the same rows the
// Payments and Overview cards read (ledger-rows.server.ts), the deal record, and the deals still kept
// outside it (scheduled_charges, credit rows). Missing tables read as empty.
export const getDealConsistency = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(() => ({}))
  .handler(async ({ context }): Promise<DealConsistency> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadLedgerRows } = await import("@/lib/ledger-rows.server");
    const { loadActiveDeals, isMissingTable } = await import("@/lib/deal-records.server");
    const { checkDealConsistency } = await import("@/lib/deal-consistency");
    const { legacyDealsFromPayments, legacyDealsFromScheduled } = await import("@/lib/deal-legacy");
    const { ledgerRentalFromRow, ledgerToday, weekStartOf } = await import("@/lib/rental-ledger");
    // Tables outside the generated types (scheduled_charges, the deal tables) are read untyped.
    const admin = supabaseAdmin as any;
    const today = ledgerToday();
    const { rentalRows, payments, plans } = await loadLedgerRows(supabaseAdmin, { paidFrom: weekStartOf(today), paidThrough: today });
    const activeIds = rentalRows.filter((r) => String(r.status) === "active").map((r) => String(r.id));
    const [deals, raw, scheduled] = await Promise.all([
      loadActiveDeals(admin, { rentalIds: activeIds }),
      activeIds.length
        ? admin.from("payments").select("id,rental_id,status,notes,payment_method,amount,due_date,paid_date").in("rental_id", activeIds).limit(5000)
        : Promise.resolve({ data: [], error: null }),
      admin.from("scheduled_charges").select("rental_id,amount,charge_on,status,payment_id").eq("status", "scheduled").limit(1000),
    ]);
    if (raw.error) throw new Error(raw.error.message);
    if (scheduled.error && !isMissingTable(scheduled.error, "scheduled_charges")) throw new Error(scheduled.error.message);
    const legacy = [
      ...legacyDealsFromPayments((raw.data ?? []) as Record<string, unknown>[]),
      ...legacyDealsFromScheduled(((scheduled.error ? [] : scheduled.data) ?? []) as Record<string, unknown>[]),
    ];
    // Stripe pauses are read only (rent-pause.server.ts); a failed read lists none.
    const { loadRentPauses } = await import("@/lib/rent-pause.server");
    const pausedRentalIds = await loadRentPauses(rentalRows, today).then((m) => [...m.keys()]).catch(() => [] as string[]);
    const result = checkDealConsistency({ today, rentals: rentalRows.map(ledgerRentalFromRow), payments, dailyPlans: plans, deals, legacy, pausedRentalIds });
    // First name and plate for the list (no contact details).
    const appIds = [...new Set(rentalRows.filter((r) => activeIds.includes(String(r.id))).map((r) => String(r.application_id ?? "")).filter(Boolean))];
    const carIds = [...new Set(rentalRows.filter((r) => activeIds.includes(String(r.id))).map((r) => String(r.vehicle_id ?? "")).filter(Boolean))];
    const [apps, cars] = await Promise.all([
      appIds.length ? admin.from("applications").select("id,full_name").in("id", appIds) : Promise.resolve({ data: [] }),
      carIds.length ? admin.from("vehicles").select("id,license_plate").in("id", carIds) : Promise.resolve({ data: [] }),
    ]);
    const first = new Map(((apps.data ?? []) as Record<string, unknown>[]).map((a) => [String(a.id), String(a.full_name ?? "").trim().split(/\s+/)[0] ?? ""]));
    const plate = new Map(((cars.data ?? []) as Record<string, unknown>[]).map((v) => [String(v.id), String(v.license_plate ?? "")]));
    const labels: Record<string, string> = {};
    for (const r of rentalRows) {
      const id = String(r.id);
      if (!activeIds.includes(id)) continue;
      labels[id] = [first.get(String(r.application_id ?? "")), plate.get(String(r.vehicle_id ?? ""))].filter(Boolean).join(" · ") || "Rental " + id.slice(0, 6);
    }
    return { ...result, labels };
  });
