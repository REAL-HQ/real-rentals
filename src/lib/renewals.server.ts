// Renewals reads and the team reminder digest. Server only.
//
// loadRenewals reads existing columns only (see renewals.ts) and writes
// nothing. runRenewalReminders emails one digest to the team inbox for items
// that reached 60, 30 or 7 days, or their expiry day. It is behind the
// Automations switch "Renewal Reminders" (renewal_reminders, default Off),
// never messages a renter, and claims each item + due date + threshold once in
// public.team_alert_sends (kind renewal_reminder) so nothing repeats.
import {
  buildRenewals,
  formatCents,
  formatDueDate,
  formatMiles,
  readRenewalSettings,
  reminderBucket,
  reminderBucketLabel,
  reminderKey,
  RENEWAL_REMINDER_KIND,
  RENEWAL_SETTINGS_KEY,
  renewalsToday,
  daysLeftText,
  type RenewalItem,
  type RenewalsReport,
  type ReminderBucket,
} from "@/lib/renewals";

type Admin = any;
const PAGE = 1000;

async function eachPage(load: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: { message: string } | null }>): Promise<any[]> {
  const rows: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await load(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

/** Optional reads (a missing table or column) come back empty instead of failing the page. */
async function optional(load: () => Promise<any[]>): Promise<any[]> {
  try {
    return await load();
  } catch {
    return [];
  }
}

export async function loadRenewals(admin: Admin, today = renewalsToday()): Promise<RenewalsReport> {
  const [vehicles, rentals, schedules, expenses, services, settingsRow] = await Promise.all([
    eachPage((from, to) =>
      admin
        .from("vehicles")
        .select("id,year,make,model,license_plate,vin,unit_number,status,registration_expires_on,insurance_expires_on,current_odometer,last_oil_change_miles,oil_interval_miles")
        .is("archived_at", null)
        .order("id", { ascending: true })
        .range(from, to),
    ),
    eachPage((from, to) =>
      admin.from("rentals").select("id,vehicle_id,application_id").eq("status", "active").order("id", { ascending: true }).range(from, to),
    ),
    optional(() =>
      eachPage((from, to) =>
        admin
          .from("maintenance_schedules")
          .select("id,vehicle_id,item,category,next_due_on,next_due_miles,is_active")
          .eq("is_active", true)
          .order("id", { ascending: true })
          .range(from, to),
      ),
    ),
    optional(() =>
      eachPage((from, to) =>
        admin.from("vehicle_expenses").select("vehicle_id,category,amount,incurred_on").eq("category", "registration").order("id", { ascending: true }).range(from, to),
      ),
    ),
    optional(() =>
      eachPage((from, to) =>
        admin
          .from("maintenance_records")
          .select("vehicle_id,category,total_cost,performed_on,completed_at,status")
          .eq("status", "completed")
          .order("id", { ascending: true })
          .range(from, to),
      ),
    ),
    admin.from("app_settings").select("value").eq("key", RENEWAL_SETTINGS_KEY).maybeSingle(),
  ]);

  const appIds = [...new Set(rentals.map((r) => r.application_id).filter((id): id is string => typeof id === "string" && id.length > 0))];
  const [apps, docs] = appIds.length
    ? await Promise.all([
        eachPage((from, to) => admin.from("applications").select("id,full_name,license_expiration,insurance_expires_on").in("id", appIds).order("id", { ascending: true }).range(from, to)),
        optional(() =>
          eachPage((from, to) =>
            admin
              .from("documents")
              .select("driver_id,category,expires_at")
              .eq("is_current", true)
              .in("category", ["license_front", "insurance"])
              .in("driver_id", appIds)
              .not("expires_at", "is", null)
              .order("id", { ascending: true })
              .range(from, to),
          ),
        ),
      ])
    : [[], []];
  const appById = new Map(apps.map((a: any) => [String(a.id), a]));
  const docDate = (appId: string, category: string): string | null => {
    const dates = docs.filter((d: any) => String(d.driver_id) === appId && d.category === category).map((d: any) => String(d.expires_at).slice(0, 10)).sort();
    return dates[0] ?? null;
  };

  return buildRenewals({
    today,
    vehicles: vehicles.map((v: any) => ({
      id: String(v.id),
      year: typeof v.year === "number" ? v.year : null,
      make: v.make ?? null,
      model: v.model ?? null,
      plate: v.license_plate ?? null,
      vin: v.vin ?? null,
      unitNumber: v.unit_number ?? null,
      status: v.status ?? null,
      registrationExpiresOn: v.registration_expires_on ?? null,
      insuranceExpiresOn: v.insurance_expires_on ?? null,
      currentOdometer: v.current_odometer ?? null,
      lastOilChangeMiles: v.last_oil_change_miles ?? null,
      oilIntervalMiles: v.oil_interval_miles ?? null,
    })),
    renters: rentals
      .filter((r: any) => r.application_id && appById.has(String(r.application_id)))
      .map((r: any) => {
        const app = appById.get(String(r.application_id));
        const id = String(r.application_id);
        return {
          applicationId: id,
          vehicleId: r.vehicle_id ? String(r.vehicle_id) : null,
          name: app?.full_name ?? null,
          licenseExpiration: app?.license_expiration ?? null,
          insuranceExpiresOn: app?.insurance_expires_on ?? null,
          licenseDocExpiresAt: docDate(id, "license_front"),
          insuranceDocExpiresAt: docDate(id, "insurance"),
        };
      }),
    schedules: schedules.map((s: any) => ({
      id: String(s.id),
      vehicleId: String(s.vehicle_id),
      item: s.item ?? null,
      category: s.category ?? null,
      nextDueOn: s.next_due_on ?? null,
      nextDueMiles: s.next_due_miles ?? null,
    })),
    registrationExpenses: expenses.map((e: any) => ({ vehicleId: String(e.vehicle_id), category: String(e.category ?? ""), amount: e.amount, incurredOn: e.incurred_on })),
    services: services.map((m: any) => ({ vehicleId: String(m.vehicle_id), category: m.category ?? null, totalCost: m.total_cost, doneOn: m.performed_on ?? (m.completed_at ? String(m.completed_at).slice(0, 10) : null) })),
    settings: readRenewalSettings(settingsRow?.error ? null : settingsRow?.data?.value),
  });
}

// ---------------------------------------------------------------- reminders

export const RENEWAL_REMINDER_WORKFLOW = "renewal_reminders";

export type RenewalReminderDeps = {
  sendEmail?: (a: { to: string; subject: string; html: string; track: { workflow: string }; idempotencyKey: string }) => Promise<any>;
  to?: string;
  today?: string;
  report?: RenewalsReport;
};

export type RenewalReminderOutcome = { status: "sent" | "nothing_due" | "failed" | "no_table"; items: number; keys: string[] };

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function vehicleLine(report: RenewalsReport, item: RenewalItem): string {
  const v = report.vehicles.find((x) => x.id === item.vehicleId);
  const car = v ? [v.year, v.make, v.model].filter(Boolean).join(" ") + (v.plate ? " · " + v.plate : "") : "";
  return [car, item.renterName].filter(Boolean).join(" · ");
}

export function renewalDigestHtml(report: RenewalsReport, picks: { item: RenewalItem; bucket: ReminderBucket }[]): string {
  const rows = picks
    .map(({ item, bucket }) => {
      const due = item.dueOn ? formatDueDate(item.dueOn) : item.dueMiles != null ? formatMiles(item.dueMiles) : "";
      const cost = item.estCostCents != null ? formatCents(item.estCostCents) : "–";
      return '<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">' + esc(item.label) + '</td><td style="padding:6px 8px;border-bottom:1px solid #eee">' + esc(vehicleLine(report, item)) + '</td><td style="padding:6px 8px;border-bottom:1px solid #eee;white-space:nowrap">' + esc(due) + '</td><td style="padding:6px 8px;border-bottom:1px solid #eee;white-space:nowrap">' + esc(daysLeftText(item)) + '</td><td style="padding:6px 8px;border-bottom:1px solid #eee;white-space:nowrap">' + esc(cost) + '</td><td style="padding:6px 8px;border-bottom:1px solid #eee;white-space:nowrap">' + esc(reminderBucketLabel(bucket)) + "</td></tr>";
    })
    .join("");
  return '<div style="font-family:Arial,Helvetica,sans-serif;padding:24px;max-width:760px;color:#111"><h1 style="font-size:18px;margin:0 0 12px">Renewals Due</h1><table style="border-collapse:collapse;font-size:13px;width:100%"><thead><tr style="text-align:left;color:#6B6B75"><th style="padding:6px 8px">Item</th><th style="padding:6px 8px">Vehicle</th><th style="padding:6px 8px">Due</th><th style="padding:6px 8px">Days Left</th><th style="padding:6px 8px">Est. Cost</th><th style="padding:6px 8px">Reminder</th></tr></thead><tbody>' + rows + '</tbody></table><p style="margin-top:16px"><a href="https://drivereal.com/admin?tab=renewals" style="display:inline-block;background:#D03020;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:600">Open Renewals</a></p></div>';
}

/**
 * Caller has already checked the Renewal Reminders switch. Team inbox only.
 * Each pick is claimed before the send; a failed send releases this run's
 * claims so the next day's run tries again.
 */
export async function runRenewalReminders(admin: Admin, deps: RenewalReminderDeps = {}): Promise<RenewalReminderOutcome> {
  const report = deps.report ?? (await loadRenewals(admin, deps.today));
  const candidates = report.items
    .map((item) => ({ item, bucket: reminderBucket(item) }))
    .filter((p): p is { item: RenewalItem; bucket: ReminderBucket } => p.bucket !== null);
  if (!candidates.length) return { status: "nothing_due", items: 0, keys: [] };

  const claimed: { item: RenewalItem; bucket: ReminderBucket; key: string }[] = [];
  for (const c of candidates) {
    const key = reminderKey(c.item, c.bucket);
    const res = await admin.from("team_alert_sends").insert({ key, kind: RENEWAL_REMINDER_KIND, status: "claimed", vehicle_id: c.item.vehicleId ?? null, rental_id: null });
    if (res?.error) {
      const msg = String(res.error.message ?? "");
      if (String(res.error.code) === "42P01" || /does not exist|schema cache/i.test(msg)) return { status: "no_table", items: 0, keys: [] };
      continue; // duplicate (already sent) or a row we cannot claim: skip it.
    }
    claimed.push({ ...c, key });
  }
  if (!claimed.length) return { status: "nothing_due", items: 0, keys: [] };

  const { TEAM_ALERT_EMAIL } = await import("@/lib/team-alerts");
  const to = deps.to ?? TEAM_ALERT_EMAIL;
  const sendEmail = deps.sendEmail ?? (async (a) => (await import("@/lib/email.server")).sendEmail(a));
  const keys = claimed.map((c) => c.key);
  const subject = "Renewals Due: " + claimed.length + (claimed.length === 1 ? " Item" : " Items");
  let ok = false;
  try {
    const res = await sendEmail({ to, subject, html: renewalDigestHtml(report, claimed), track: { workflow: RENEWAL_REMINDER_WORKFLOW }, idempotencyKey: "renewal-digest:" + report.today + ":" + keys.length });
    ok = Boolean(res?.ok);
  } catch {
    ok = false;
  }
  if (!ok) {
    await admin.from("team_alert_sends").delete().in("key", keys).eq("status", "claimed");
    return { status: "failed", items: 0, keys: [] };
  }
  await admin.from("team_alert_sends").update({ status: "sent", detail: "email:sent" }).in("key", keys);
  return { status: "sent", items: claimed.length, keys };
}
