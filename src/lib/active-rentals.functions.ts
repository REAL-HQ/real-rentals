import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  buildActiveRentalRows,
  etDateISO,
  type ActiveRentalRow,
  type IncidentFact,
  type IssueFact,
  type PaymentFact,
  type ReadResult,
} from "@/lib/active-rentals";
import { vinLast6 } from "@/lib/vehicle-label";
import { chooseVehicleThumbnailPaths, vehicleListThumbnailKey, type VehicleThumbnailMedia } from "@/lib/vehicle-thumbnail";

// Manager board for rentals that are out right now.
//
// Coordinators may read a rental row (who has which car) on Bookings. This
// board also reads payments, incidents, and driver issues. Those policies are
// manager-only (payments and incidents) or admin/team (issues), so the service
// role repeats requireManager and does not use requireStaff.
//
// Due, Overdue and Owes come from the shared ledger (rental-ledger.ts), which
// reads the rent standing (rent-standing.ts): rentals.next_payment_due moved past every
// week already paid for, and daily rent plans honored. This
// does not call Stripe Collections, Unified Finance, or Reconciliation.

async function gate(userId: string) {
  const { requireManager } = await import("@/lib/roles.server");
  return requireManager(userId);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ids(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.map((value) => String(value ?? "")).filter((value) => UUID.test(value)))];
}

async function readRows<T>(query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<ReadResult<T>> {
  try {
    const { data, error } = await query;
    if (error) return { ok: false };
    return { ok: true, rows: data ?? [] };
  } catch {
    return { ok: false };
  }
}

export const listActiveRentals = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(() => ({}))
  .handler(async ({ context }): Promise<{
    rows: ActiveRentalRow[];
    today: string;
    paymentsLoaded: boolean;
    issuesLoaded: boolean;
    incidentsLoaded: boolean;
    documentsLoaded: boolean;
  }> => {
    await gate(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const today = etDateISO();

    const { data: rentals, error } = await supabaseAdmin
      .from("rentals")
      .select("id,driver_id,application_id,vehicle_id,start_date,weekly_rate,next_payment_due,status,autopay_active,stripe_subscription_id,autopay_next_charge_on,balance_due_cents")
      .eq("status", "active")
      .order("start_date", { ascending: true })
      .limit(500);
    if (error) throw new Error(error.message);
    const list = rentals ?? [];
    if (!list.length) {
      return { rows: [], today, paymentsLoaded: true, issuesLoaded: true, incidentsLoaded: true, documentsLoaded: true };
    }

    const rentalIds = ids(list.map((r) => r.id));
    const driverIds = ids(list.map((r) => r.driver_id));
    const vehicleIds = ids(list.map((r) => r.vehicle_id));
    const applicationIds = ids(list.map((r) => r.application_id));

    const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
    const dailyPlans = await loadDailyRentPlans(supabaseAdmin);
    const { loadActiveDeals } = await import("@/lib/deal-records.server");
    const deals = await loadActiveDeals(supabaseAdmin, { rentalIds: list.map((r) => String(r.id)) }).catch(() => []);
    const [payments, issues, incidentsByVehicle, incidentsByRental, applications, vehicles, media, thumbnailSettings] = await Promise.all([
      readRows<PaymentFact>(
        supabaseAdmin
          .from("payments")
          .select("id,rental_id,type,reason,notes,amount,balance_due,late_fees,status,paid_date,due_date,created_at,stripe_invoice_id,stripe_payment_intent_id")
          .in("rental_id", rentalIds)
          .order("created_at", { ascending: false })
          .limit(5000)
          .then((res) => ({
            error: res.error,
            data: (res.data ?? []).map((row) => ({
              rentalId: row.rental_id,
              status: row.status,
              paidDate: row.paid_date,
              dueDate: row.due_date,
              createdAt: row.created_at,
              stripeInvoiceId: row.stripe_invoice_id,
              stripePaymentIntentId: row.stripe_payment_intent_id,
              type: row.type,
              reason: row.reason,
              notes: row.notes,
              amount: row.amount,
              id: row.id,
              balanceDue: row.balance_due,
              lateFees: row.late_fees,
            })),
          })),
      ),
      readRows<IssueFact>(
        supabaseAdmin
          .from("issues")
          .select("rental_id,driver_id,vehicle_id,status")
          .in("driver_id", driverIds)
          .limit(2000)
          .then((res) => ({
            error: res.error,
            data: (res.data ?? []).map((row) => ({
              rentalId: row.rental_id,
              driverId: row.driver_id,
              vehicleId: row.vehicle_id,
              status: row.status,
            })),
          })),
      ),
      readRows<IncidentFact>(
        supabaseAdmin
          .from("incidents")
          .select("id,rental_id,vehicle_id,status")
          .in("vehicle_id", vehicleIds)
          .limit(2000)
          .then((res) => ({
            error: res.error,
            data: (res.data ?? []).map((row) => ({
              id: row.id,
              rentalId: row.rental_id,
              vehicleId: row.vehicle_id,
              status: row.status,
            })),
          })),
      ),
      readRows<IncidentFact>(
        supabaseAdmin
          .from("incidents")
          .select("id,rental_id,vehicle_id,status")
          .in("rental_id", rentalIds)
          .limit(2000)
          .then((res) => ({
            error: res.error,
            data: (res.data ?? []).map((row) => ({
              id: row.id,
              rentalId: row.rental_id,
              vehicleId: row.vehicle_id,
              status: row.status,
            })),
          })),
      ),
      readRows<{ id: string; full_name: string | null; license_expiration: string | null; insurance_expires_on: string | null }>(
        applicationIds.length
          ? supabaseAdmin
              .from("applications")
              .select("id,full_name,license_expiration,insurance_expires_on")
              .in("id", applicationIds)
          : Promise.resolve({ data: [], error: null }),
      ),
      readRows<{
        id: string;
        unit_number: string | null;
        year: number | null;
        make: string | null;
        model: string | null;
        license_plate: string | null;
        vin: string | null;
        plate_expires_on: string | null;
        registration_expires_on: string | null;
        insurance_expires_on: string | null;
      }>(
        supabaseAdmin
          .from("vehicles")
          .select("id,unit_number,year,make,model,license_plate,vin,plate_expires_on,registration_expires_on,insurance_expires_on")
          .in("id", vehicleIds),
      ),
      supabaseAdmin
        .from("vehicle_media")
        .select("id,vehicle_id,storage_path")
        .in("vehicle_id", vehicleIds)
        .eq("kind", "original")
        .order("is_primary", { ascending: false })
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabaseAdmin
        .from("app_settings")
        .select("key,value")
        .in("key", vehicleIds.map((id) => vehicleListThumbnailKey(id))),
    ]);

    const capped = <T,>(result: ReadResult<T>, limit: number): ReadResult<T> =>
      result.ok && result.rows.length >= limit ? { ok: false } : result;
    const paymentsRead = capped(payments, 5000);
    const issuesRead = capped(issues, 2000);
    const incidents: ReadResult<IncidentFact> = incidentsByVehicle.ok && incidentsByRental.ok
      && incidentsByVehicle.rows.length < 2000 && incidentsByRental.rows.length < 2000
      ? { ok: true, rows: [...incidentsByVehicle.rows, ...incidentsByRental.rows] }
      : { ok: false };
    const appById = new Map((applications.ok ? applications.rows : []).map((row) => [row.id, row]));
    const vehicleById = new Map((vehicles.ok ? vehicles.rows : []).map((row) => [row.id, row]));
    const documentsLoaded = applications.ok && vehicles.ok;

    const rows = buildActiveRentalRows({
      today,
      rentals: list.map((rental) => {
        const app = rental.application_id ? appById.get(rental.application_id) : undefined;
        const vehicle = rental.vehicle_id ? vehicleById.get(rental.vehicle_id) : undefined;
        const name = [vehicle?.year, vehicle?.make, vehicle?.model].filter(Boolean).join(" ");
        const vehicleLabel = [name || null, vehicle?.license_plate || null].filter(Boolean).join(" · ") || "Unknown";
        return {
          id: rental.id,
          driverId: rental.driver_id,
          driverName: app?.full_name?.trim() || "Driver",
          applicationId: rental.application_id,
          vehicleId: rental.vehicle_id,
          vehicleLabel,
          vehicleVinLast6: vinLast6(vehicle?.vin) || null,
          vehicleUnit: vehicle?.unit_number ?? null,
          startDate: rental.start_date,
          weeklyRate: rental.weekly_rate == null ? null : Number(rental.weekly_rate),
          nextPaymentDue: rental.next_payment_due,
          autopayActive: rental.autopay_active ?? null,
          stripeSubscriptionId: rental.stripe_subscription_id ?? null,
          autopayNextChargeOn: (rental as { autopay_next_charge_on?: string | null }).autopay_next_charge_on ?? null,
          balanceDueCents: rental.balance_due_cents == null ? 0 : Number(rental.balance_due_cents),
        };
      }),
      payments: paymentsRead,
      dailyPlans,
      deals,
      issues: issuesRead,
      incidents,
      documentDates: documentsLoaded
        ? {
            ok: true,
            rows: list.map((rental) => {
              const app = rental.application_id ? appById.get(rental.application_id) : undefined;
              const vehicle = rental.vehicle_id ? vehicleById.get(rental.vehicle_id) : undefined;
              return {
                rentalId: rental.id,
                dates: [
                  app?.license_expiration,
                  app?.insurance_expires_on,
                  vehicle?.plate_expires_on,
                  vehicle?.registration_expires_on,
                  vehicle?.insurance_expires_on,
                ],
              };
            }),
          }
        : { ok: false },
    });

    // Money this driver has paid us to date (driver-revenue.ts). The board is
    // manager-only already. A failed read is null, shown as a dash.
    const { loadDriverRevenue } = await import("@/lib/driver-revenue.server");
    const revenue = await loadDriverRevenue(supabaseAdmin, applicationIds);
    // Returning and swapped renters (renter-history.ts): this rental's dollars on
    // top, lifetime under it. A failed read leaves the row as it was before.
    const { loadRenterHistory } = await import("@/lib/renter-history.server");
    const { hasRenterTag } = await import("@/lib/renter-history");
    const history = await loadRenterHistory(supabaseAdmin, { today, money: revenue.ok, applicationIds, lifetime: revenue.ok ? revenue.totals : null });

    const thumbnailFor = chooseVehicleThumbnailPaths(
      (media.data ?? []) as VehicleThumbnailMedia[],
      thumbnailSettings.data ?? [],
    );
    // ID Card Pending (insurance-card-pending.ts): an updated card is still coming. A failed read shows no chip.
    const { loadCardPendings } = await import("@/lib/insurance-card-pending.server");
    const cardPendings = await loadCardPendings(supabaseAdmin, applicationIds);

    return {
      rows: rows.map((row) => ({
        ...row,
        cardPending: row.applicationId && cardPendings.has(row.applicationId) ? { note: cardPendings.get(row.applicationId)!.note } : null,
        thumbnailPath: row.vehicleId ? thumbnailFor.get(row.vehicleId) ?? null : null,
        ...(() => {
          const lifetime = revenue.ok && row.applicationId ? revenue.totals[row.applicationId] ?? 0 : null;
          const tags = history.byRental[row.id];
          return {
            driverRevenue: lifetime,
            rentalRevenue: lifetime == null ? null : typeof tags?.rentalRevenue === "number" ? tags.rentalRevenue : lifetime,
            renterTags: hasRenterTag(tags) ? tags ?? null : null,
          };
        })(),
      })),
      today,
      paymentsLoaded: paymentsRead.ok,
      issuesLoaded: issuesRead.ok,
      incidentsLoaded: incidents.ok,
      documentsLoaded,
    };
  });
