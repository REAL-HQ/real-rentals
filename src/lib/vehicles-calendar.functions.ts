import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildFleetCalendar, buildOpsEvents, calendarWindow, daysBetweenISO, type FleetCalendar, type OpsEvent } from "@/lib/vehicles-calendar";
import { buildRentDueMarkers, buildSegmentDetails, type RentDueState, type SegmentDetail } from "@/lib/vehicles-calendar-details";
import { formatEarningsDate } from "@/lib/earnings-hub";

export type FleetCalendarDetailRow = { vehicleId: string; segments: SegmentDetail[] };
export type FleetCalendarRentDue = OpsEvent & { state: RentDueState };

// Fleet Calendar (plan step 9). Staff. Reads rental dates and statuses,
// vehicle downtime, and the Ops Calendar sources (rent schedule, registration
// expiry, available_from, service due) for the vehicles on screen. Read-only.
// VIB-332: bars carry the renter's first name and weekly rate (admin view),
// Rent Due markers carry paid / upcoming / overdue, and the window can zoom
// (2 Weeks, Month, Quarter) or jump to a date.
export const getVehiclesCalendar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    vehicleIds: z.array(z.string().min(1).max(64)).max(200),
    offsetWeeks: z.number().int().min(-520).max(520).default(0),
    span: z.enum(["2w", "month", "quarter"]).default("month"),
    anchor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<FleetCalendar & { today: string; events: OpsEvent[]; details: FleetCalendarDetailRow[]; rentDue: FleetCalendarRentDue[] }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { etToday } = await import("@/lib/money-rules");
    const today = etToday();
    const shift = data.anchor ? daysBetweenISO(today, data.anchor) : 0;
    const win = calendarWindow(today, data.offsetWeeks, data.span, shift);
    if (!data.vehicleIds.length) return { today, events: [], details: [], rentDue: [], ...buildFleetCalendar({ today, ...win, vehicleIds: [], rentals: [], downtime: [] }) };
    const [rentals, downtime, vehicles, schedules] = await Promise.all([
      supabaseAdmin.from("rentals").select("id,vehicle_id,application_id,status,start_date,end_date,next_payment_due,weekly_rate,billing_cadence,pause_started_on,pause_resume_on").in("vehicle_id", data.vehicleIds).neq("status", "cancelled").limit(5000),
      supabaseAdmin.from("vehicle_downtime").select("vehicle_id,started_at,ended_at,reason").in("vehicle_id", data.vehicleIds).limit(5000),
      supabaseAdmin.from("vehicles").select("id,registration_expires_on,available_from,status").in("id", data.vehicleIds).limit(500),
      supabaseAdmin.from("maintenance_schedules").select("vehicle_id,next_due_on,item,is_active").in("vehicle_id", data.vehicleIds).eq("is_active", true).not("next_due_on", "is", null).limit(5000),
    ]);
    if (rentals.error) throw new Error(rentals.error.message);
    const rentalRows = (rentals.data ?? []) as Array<Record<string, unknown>>;
    const appIds = [...new Set(rentalRows.map((r) => r.application_id).filter((x): x is string => typeof x === "string"))];
    const rentalIds = rentalRows.map((r) => String(r.id));
    const [apps, pays] = await Promise.all([
      appIds.length ? supabaseAdmin.from("applications").select("id,full_name").in("id", appIds).limit(5000) : Promise.resolve({ data: [], error: null }),
      rentalIds.length ? supabaseAdmin.from("payments").select("rental_id,type,status,due_date").in("rental_id", rentalIds).eq("type", "rent").limit(10000) : Promise.resolve({ data: [], error: null }),
    ]);
    const nameById = new Map(((apps.data ?? []) as Array<{ id: string; full_name: string | null }>).map((a) => [a.id, a.full_name]));
    const detailed = rentalRows.map((r) => ({ ...r, driver_name: typeof r.application_id === "string" ? nameById.get(r.application_id) ?? null : null }));
    // Downtime and the Ops sources are optional: a missing table or column
    // leaves that type empty instead of failing the calendar.
    const down = downtime.error ? [] : downtime.data ?? [];
    const cal = buildFleetCalendar({ today, ...win, vehicleIds: data.vehicleIds, rentals: rentalRows, downtime: down });
    const events = buildOpsEvents({
      today,
      days: cal.days,
      vehicleIds: data.vehicleIds,
      rentals: rentalRows,
      vehicles: vehicles.error ? [] : vehicles.data ?? [],
      schedules: schedules.error ? [] : schedules.data ?? [],
    });
    const detailMap = buildSegmentDetails({ days: cal.days, rows: cal.rows, rentals: detailed as never, downtime: down as never, vehicles: vehicles.error ? [] : (vehicles.data ?? []) as never, fmtDate: formatEarningsDate });
    const details = cal.rows.map((r) => ({ vehicleId: r.vehicleId, segments: detailMap.get(r.vehicleId) ?? [] }));
    const rentDue = buildRentDueMarkers({ today, days: cal.days, rentals: detailed as never, payments: pays.error ? [] : (pays.data ?? []) as never });
    return { today, events, details, rentDue, ...cal };
  });
