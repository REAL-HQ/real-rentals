/**
 * Returning and swapped renter tags (VIB-15).
 *
 * "2nd Rental": the renter had an earlier rental that started and ended, and
 * later started another one. A reservation that was cancelled or never started
 * is not a rental. A vehicle swap is never a new rental: it stays on the same
 * rentals row (complete_rental_vehicle_swap_tx only repoints vehicle_id), so
 * Weeks and Revenue keep running from the original start date.
 *
 * "Swapped": the car changed within one rental, counted from completed rows in
 * rental_vehicle_swaps only (requested, signed, voided and cancelled rows are
 * not a swap).
 *
 * Money follows driver-revenue.ts (payments.net_collected, deposits left out):
 * a rental's revenue is the renter's lifetime total minus what is linked to
 * their other rental rows, so a payment with no rental on it stays with the
 * rental on screen. Amounts are attached only for Manager and Owner.
 *
 * Client-safe and pure: no database.
 */

export type HistoryRental = {
  id: string;
  applicationId: string | null;
  status: string | null;
  startDate: string | null;
  endDate: string | null;
  vehicleId: string | null;
  createdAt?: string | null;
};

export type HistorySwap = {
  rentalId: string | null;
  fromVehicleId: string | null;
  toVehicleId: string | null;
  status: string | null;
  completedAt: string | null;
};

export type PastRental = {
  rentalId: string;
  number: number;
  vehicle: string;
  startDate: string | null;
  endDate: string | null;
  weeks: number | null;
  /** Dollars paid on that rental. Absent when the viewer may not see money. */
  paid?: number | null;
};

export type SwapStep = { from: string; to: string; date: string | null };

export type RenterTags = {
  rentalId: string;
  /** 1 for a first rental, 2 for "2nd Rental", and so on. */
  rentalNumber: number;
  pastRentals: PastRental[];
  swaps: SwapStep[];
  /** Whole weeks on this rental, from its original start date. */
  weeks: number | null;
  /** This rental plus the earlier ones. */
  totalWeeks: number | null;
  /** This rental's dollars. Absent when the viewer may not see money. */
  rentalRevenue?: number | null;
  /** Every rental's dollars. Absent when the viewer may not see money. */
  lifetimeRevenue?: number | null;
};

export type RenterHistory = {
  /** Every rental that started. */
  byRental: Record<string, RenterTags>;
  /** The renter's newest started rental, only when it carries a tag. */
  byApplication: Record<string, RenterTags>;
};

export const EMPTY_RENTER_HISTORY: RenterHistory = { byRental: {}, byApplication: {} };

/** Statuses of a rentals row that never became a rental. */
const NOT_A_RENTAL: ReadonlySet<string> = new Set(["cancelled", "canceled", "pending_reservation", "reserved", "on_hold", "void", "voided", "draft"]);

const lower = (v: unknown) => String(v ?? "").trim().toLowerCase();
const day = (v: unknown) => (/^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "")) ?? [])[1] ?? null;
const cents = (n: number) => Math.round(n * 100) / 100;

function daysBetween(from: string | null, to: string | null): number | null {
  const a = day(from);
  const b = day(to);
  if (!a || !b) return null;
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / 86_400_000) : null;
}

function wholeWeeks(from: string | null, to: string | null): number | null {
  const days = daysBetween(from, to);
  if (days == null) return null;
  return days < 0 ? 0 : Math.floor(days / 7);
}

/** A rentals row that actually started: not cancelled or still a reservation, with a start date that has arrived. */
export function rentalStarted(rental: Pick<HistoryRental, "status" | "startDate">, today: string): boolean {
  if (NOT_A_RENTAL.has(lower(rental.status))) return false;
  const start = day(rental.startDate);
  return !!start && start <= today;
}

export function swapCompleted(swap: Pick<HistorySwap, "status">): boolean {
  return lower(swap.status) === "completed";
}

/** The calendar day in Eastern Time for a timestamp. */
function etDay(iso: string | null): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return day(iso);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  return day(parts);
}

export function buildRenterHistory(input: {
  rentals: readonly HistoryRental[];
  swaps: readonly HistorySwap[];
  vehicleLabels: ReadonlyMap<string, string>;
  today: string;
  /** Dollars linked to each rental id, and each renter's lifetime total. Leave both out to send no money. */
  paidByRental?: ReadonlyMap<string, number> | null;
  lifetimeByApplication?: Readonly<Record<string, number>> | null;
}): RenterHistory {
  const money = !!input.paidByRental && !!input.lifetimeByApplication;
  const label = (id: string | null) => (id ? input.vehicleLabels.get(id) : undefined) ?? "Unknown Car";
  const byApp = new Map<string, HistoryRental[]>();
  for (const rental of input.rentals) {
    if (!rental.applicationId) continue;
    byApp.set(rental.applicationId, [...(byApp.get(rental.applicationId) ?? []), rental]);
  }
  const swapsByRental = new Map<string, HistorySwap[]>();
  for (const swap of input.swaps) {
    if (!swap.rentalId || !swapCompleted(swap)) continue;
    swapsByRental.set(swap.rentalId, [...(swapsByRental.get(swap.rentalId) ?? []), swap]);
  }

  const out: RenterHistory = { byRental: {}, byApplication: {} };
  for (const [applicationId, all] of byApp) {
    const started = all
      .filter((r) => rentalStarted(r, input.today))
      .sort((a, b) =>
        String(day(a.startDate)).localeCompare(String(day(b.startDate))) ||
        String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")) ||
        a.id.localeCompare(b.id),
      );
    const lifetime = money ? input.lifetimeByApplication?.[applicationId] ?? 0 : null;
    const linked = (id: string) => input.paidByRental?.get(id) ?? 0;
    const past: PastRental[] = [];
    started.forEach((rental) => {
      const ended = lower(rental.status) !== "active";
      const steps: SwapStep[] = (swapsByRental.get(rental.id) ?? [])
        .slice()
        .sort((a, b) => String(a.completedAt ?? "").localeCompare(String(b.completedAt ?? "")))
        .map((s) => ({ from: label(s.fromVehicleId), to: label(s.toVehicleId), date: etDay(s.completedAt) }));
      // A swapped rental's car is the replacement; the hover shows where it began.
      const firstCar = steps[0]?.from;
      const weeks = wholeWeeks(rental.startDate, ended ? rental.endDate : input.today);
      const pastRentals = past.slice();
      const pastWeeks = pastRentals.reduce((sum, p) => sum + (p.weeks ?? 0), 0);
      const tags: RenterTags = {
        rentalId: rental.id,
        rentalNumber: pastRentals.length + 1,
        pastRentals,
        swaps: steps,
        weeks,
        totalWeeks: weeks == null && !pastRentals.length ? null : (weeks ?? 0) + pastWeeks,
      };
      if (money && lifetime != null) {
        const others = all.filter((r) => r.id !== rental.id).reduce((sum, r) => sum + linked(r.id), 0);
        tags.rentalRevenue = cents(Math.max(0, lifetime - others));
        tags.lifetimeRevenue = cents(lifetime);
      }
      out.byRental[rental.id] = tags;
      if (ended) {
        const entry: PastRental = {
          rentalId: rental.id,
          number: pastRentals.length + 1,
          vehicle: firstCar && steps.length ? `${firstCar} → ${steps[steps.length - 1]?.to ?? label(rental.vehicleId)}` : label(rental.vehicleId),
          startDate: day(rental.startDate),
          endDate: day(rental.endDate),
          weeks,
        };
        if (money) entry.paid = cents(linked(rental.id));
        past.push(entry);
      }
    });
    const newest = started[started.length - 1];
    const tags = newest ? out.byRental[newest.id] : undefined;
    if (tags && hasRenterTag(tags)) out.byApplication[applicationId] = tags;
  }
  return out;
}

export function hasRenterTag(tags: Pick<RenterTags, "rentalNumber" | "swaps"> | null | undefined): boolean {
  return !!tags && (tags.rentalNumber >= 2 || tags.swaps.length > 0);
}

/** 2 -> "2nd", 3 -> "3rd", 11 -> "11th". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  const last = n % 10;
  return `${n}${last === 1 ? "st" : last === 2 ? "nd" : last === 3 ? "rd" : "th"}`;
}

/** "2nd Rental", or null for a first rental. */
export function rentalTagLabel(tags: Pick<RenterTags, "rentalNumber">): string | null {
  return tags.rentalNumber >= 2 ? `${ordinal(tags.rentalNumber)} Rental` : null;
}

/** "Swapped", "Swapped ×2", or null. */
export function swapTagLabel(tags: Pick<RenterTags, "swaps">): string | null {
  const n = tags.swaps.length;
  if (!n) return null;
  return n === 1 ? "Swapped" : `Swapped ×${n}`;
}

function shortDate(iso: string | null, withYear = true): string {
  const d = day(iso);
  if (!d) return "No Date";
  const [y, m, dd] = d.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, dd, 12)));
}

const dollars = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** One line per earlier rental: "1st Rental: 2013 Ford Fusion · Oct 15, 2026 to Oct 29, 2026 · $741 Paid". */
export function pastRentalLines(tags: Pick<RenterTags, "pastRentals">): string[] {
  return tags.pastRentals.map((p) => {
    const dates = `${shortDate(p.startDate)} to ${p.endDate ? shortDate(p.endDate) : "No End Date"}`;
    const paid = typeof p.paid === "number" ? ` · ${dollars(p.paid)} Paid` : "";
    return `${ordinal(p.number)} Rental: ${p.vehicle} · ${dates}${paid}`;
  });
}

/** One line per swap: "2013 Ford Fusion → 2015 Ford Fusion on Nov 22, 2026". */
export function swapLines(tags: Pick<RenterTags, "swaps">): string[] {
  return tags.swaps.map((s) => `${s.from} → ${s.to}${s.date ? ` on ${shortDate(s.date)}` : ""}`);
}

/** Gray line under Weeks for a returning renter: "2 wks total · 2 rentals". Null for a first rental. */
export function totalWeeksLine(tags: Pick<RenterTags, "rentalNumber" | "totalWeeks">): string | null {
  if (tags.rentalNumber < 2 || tags.totalWeeks == null) return null;
  return `${tags.totalWeeks} ${tags.totalWeeks === 1 ? "wk" : "wks"} total · ${tags.rentalNumber} rentals`;
}

/** Gray line under Revenue when lifetime differs from this rental: "$1,091 lifetime". */
export function lifetimeLine(rentalRevenue: number | null | undefined, lifetimeRevenue: number | null | undefined): string | null {
  if (typeof rentalRevenue !== "number" || typeof lifetimeRevenue !== "number") return null;
  if (Math.round(rentalRevenue) === Math.round(lifetimeRevenue)) return null;
  return `${dollars(lifetimeRevenue)} lifetime`;
}
