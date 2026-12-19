// The mismatch check (DESIGN.md section 7): every money view's figure for each active rental, worked out
// the way that view works it out, compared with the deal record's figure (deal-resolver.ts). A difference
// is a mismatch for the Overview banner and the twice-daily sweep. Deals still kept outside the record
// (notes tags, scheduled charges, credit rows) are listed as notes so they get moved onto it.
//
// Pure: no database, no Stripe. Amounts are dollars.
import { bookingBalance, type LedgerPayment, type LedgerRental } from "@/lib/rental-ledger";
import { buildRangeCalendar } from "@/lib/week-calendar";
import { resolveRentalSchedule, snapshotWithDeals } from "@/lib/deal-resolver";
import { addDays } from "@/lib/money-rules";
import { activeDeals, type DealRecord } from "@/lib/deal-schedule";
import type { LegacyDeal } from "@/lib/deal-legacy";
import type { DailyRentPlan } from "@/lib/rent-standing";

export type MismatchView = "Bookings" | "Payments" | "Calendar";

export type DealMismatch = {
  rentalId: string;
  view: MismatchView;
  /** Title Case, two words max. */
  field: "Owes" | "Overdue" | "Next Due";
  /** What the deal record says. */
  expected: string;
  /** What the view shows. */
  shown: string;
  /** One plain sentence. */
  fix: string;
};

export type DealNote = { rentalId: string; label: string; detail: string };

export type DealConsistency = {
  today: string;
  /** Rental id -> "Adam · CZO7DA", filled by the server function for the list. */
  labels?: Record<string, string>;
  checked: number;
  mismatches: DealMismatch[];
  notes: DealNote[];
};

const money = (v: number) => Math.round(v * 100) / 100;
const usd = (v: number) => "$" + money(v).toFixed(2).replace(/\.00$/, "");
const close = (a: number, b: number) => Math.abs(a - b) <= 0.01;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dateLabel = (d: string) => { const [y, m, dd] = d.split("-").map(Number); return MONTHS[(m ?? 1) - 1] + " " + dd + ", " + y; };
const dueLabel = (n: { date: string; amount: number } | null | undefined) => (n ? usd(n.amount) + " on " + dateLabel(n.date) : "Nothing");

/** How far back and ahead the calendar is read for Overdue and Next Due. */
const LOOK_BACK_DAYS = 90;
const LOOK_AHEAD_DAYS = 35;

export function checkDealConsistency(input: {
  today: string;
  rentals: readonly LedgerRental[];
  payments: readonly LedgerPayment[];
  dailyPlans?: ReadonlyMap<string, DailyRentPlan> | null;
  deals?: readonly DealRecord[] | null;
  /** The deals the views read. Defaults to the deals above (the views read the record since phase 3); tests pass [] to see a view that does not. */
  viewDeals?: readonly DealRecord[] | null;
  legacy?: readonly LegacyDeal[];
  /** Active rentals whose Stripe subscription is paused (rent-pause.server.ts). A pause with no deal is flagged. */
  pausedRentalIds?: readonly string[];
}): DealConsistency {
  const { today } = input;
  const plans = input.dailyPlans ?? new Map<string, DailyRentPlan>();
  const active = input.rentals.filter((r) => String(r.status ?? "").trim().toLowerCase() === "active");
  const mismatches: DealMismatch[] = [];
  // The views as they read: Payments (snapshotWithDeals), Bookings (bookingBalance) and the calendar, each with the deals.
  const viewDeals = input.viewDeals === undefined ? input.deals ?? null : input.viewDeals;
  const snapshot = snapshotWithDeals({ today, rentals: input.rentals, payments: input.payments, dailyPlans: plans, deals: viewDeals });
  const from = addDays(today, -LOOK_BACK_DAYS);
  const through = addDays(today, LOOK_AHEAD_DAYS);
  const calendar = buildRangeCalendar({ today, from, through, rentals: input.rentals, payments: input.payments, dailyPlans: plans, deals: viewDeals });
  const calItems = calendar.days.flatMap((d) => d.scheduled);

  for (const rental of active) {
    const rows = input.payments.filter((p) => p.rentalId === rental.id);
    const plan = plans.get(rental.id) ?? null;
    const record = resolveRentalSchedule({ today, rental, payments: rows, dailyPlan: plan, deals: input.deals, from, through });
    const L = record.ledger;
    const add = (view: MismatchView, field: DealMismatch["field"], expected: string, shown: string, fix: string) =>
      mismatches.push({ rentalId: rental.id, view, field, expected, shown, fix });

    const booking = bookingBalance({ today, rental, payments: rows, dailyPlan: plan, deals: viewDeals });
    if (!close(booking, L.owedNow)) add("Bookings", "Owes", usd(L.owedNow), usd(booking), "Bookings is not reading the deal record for this rental.");
    const pay = snapshot.rentals.find((r) => r.rentalId === rental.id);
    if (pay && !close(pay.owedNow, L.owedNow)) add("Payments", "Owes", usd(L.owedNow), usd(pay.owedNow), "Payments is not reading the deal record for this rental.");

    const mine = calItems.filter((i) => i.rentalId === rental.id);
    const open = (i: (typeof mine)[number]) => money(i.amount - i.applied.reduce((t, a) => t + a.amount, 0));
    const calOverdue = money(mine.filter((i) => i.status === "overdue").reduce((t, i) => t + Math.max(0, open(i)), 0));
    // The calendar shows rent and charges on their days; fees inside an overdue rent row live on the ledger only.
    const recordOverdue = money(L.overdueNow - L.overdueLateFees);
    if (!close(calOverdue, recordOverdue) && !close(calOverdue, L.overdueNow)) {
      add("Calendar", "Overdue", usd(L.overdueNow), usd(calOverdue), "The calendar and the ledger disagree on what is past due.");
    }
    const ahead = mine.filter((i) => i.status !== "paid" && i.date >= today);
    const futureDate = ahead.map((i) => i.date).sort()[0] ?? null;
    const overdueOpen = mine.some((i) => i.status === "overdue" && open(i) > 0.004);
    // Ledger nextDue clamps overdue to today. When the rental is overdue, the calendar's
    // Next Due for this check is today too, so a later scheduled week is not a false mismatch.
    const calDate = overdueOpen && (!futureDate || futureDate > today) ? today : futureDate;
    const calNext = calDate ? { date: calDate, amount: money((calDate === today && overdueOpen ? mine.filter((i) => i.status === "overdue" || i.date === today) : ahead.filter((i) => i.date === calDate)).reduce((t, i) => t + Math.max(0, open(i)), 0)) } : null;
    const recNext = L.nextDue && L.nextDue.date <= through ? L.nextDue : null;
    if ((recNext?.date ?? null) !== (calNext?.date ?? null)) {
      add("Calendar", "Next Due", dueLabel(recNext), dueLabel(calNext), "The calendar shows the next payment on a different day than the ledger.");
    }
  }

  const activeIds = new Set(active.map((r) => r.id));
  const recorded = new Set(activeDeals(input.deals).map((d) => d.rentalId));
  const notes: DealNote[] = [];
  for (const d of input.legacy ?? []) {
    if (!activeIds.has(d.rentalId) || !d.open) continue;
    const amount = d.amountCents == null ? "" : " " + usd(d.amountCents / 100);
    const when = d.date ? " on " + dateLabel(d.date) : "";
    if (d.source === "credit_row") {
      notes.push({ rentalId: d.rentalId, label: "Credit Row", detail: "A credit" + amount + " is saved as a paid row, so it counts as money collected." });
    } else if (d.source !== "text_pause") {
      notes.push({ rentalId: d.rentalId, label: "Not Recorded", detail: d.label + amount + when + " lives outside the deal record" + (recorded.has(d.rentalId) ? "." : ", so a new view may miss it.") });
    }
  }
  for (const r of active) {
    const schedule = resolveRentalSchedule({ today, rental: r, payments: input.payments.filter((p) => p.rentalId === r.id), dailyPlan: plans.get(r.id) ?? null, deals: input.deals, from: today, through: addDays(today, LOOK_AHEAD_DAYS) });
    for (const w of schedule.warnings) notes.push({ rentalId: r.id, label: "Deal Warning", detail: w.message });
  }
  // A Stripe pause alone never removes rent: with no deal on record, rent still counts and the pause is flagged.
  const withDeal = new Set(activeDeals(input.deals).map((d) => d.rentalId));
  for (const id of input.pausedRentalIds ?? []) {
    if (activeIds.has(id) && !withDeal.has(id)) notes.push({ rentalId: id, label: "Stripe Pause", detail: "Paused in Stripe with no deal on record, so rent still counts." });
  }
  return { today, checked: active.length, mismatches, notes };
}

/** The Overview chip: "2 Mismatches", "1 Mismatch", or "3 To Record" when only notes remain. */
export function mismatchChipLabel(c: Pick<DealConsistency, "mismatches" | "notes">): string {
  const m = c.mismatches.length;
  if (m > 0) return m + (m === 1 ? " Mismatch" : " Mismatches");
  return c.notes.length + " To Record";
}
