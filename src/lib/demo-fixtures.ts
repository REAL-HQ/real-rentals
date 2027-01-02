/**
 * Demo Workspace fixtures (VIB-326, Jan 2 2027). Made-up renters, cars,
 * plates and VINs only: nothing here comes from the database or Stripe, and
 * nothing is saved. Dates are built from the viewer's current Eastern month so
 * the demo never looks stale. Every total on /demo is derived from these rows
 * by the helpers below, so Overview, Payments and Earnings always agree.
 */
export const DEMO_PHOTO = "/preview/sample-car.svg";

export type DemoVehicle = {
  id: string; year: number; make: string; model: string; color: string; type: "Sedan" | "SUV";
  plate: string; vin: string; weeklyRate: number; status: "rented" | "available" | "maintenance" | "reserved";
};
export type DemoRental = {
  id: string; renter: string; vehicleId: string; weeklyRate: number;
  /** Days before demo today that the rental started. */
  startedDaysAgo: number;
  /** When true, the most recent past rent date is unpaid. */
  overdue?: boolean;
};
export type DemoPaymentStatus = "paid" | "overdue" | "due" | "upcoming";
export type DemoPayment = { id: string; rentalId: string; renter: string; vehicleId: string; date: string; amount: number; status: DemoPaymentStatus };
export type DemoExpense = { id: string; label: string; category: string; day: number; amount: number };
export type DemoMonth = { key: string; label: string; revenue: number; expenses: number };

export const DEMO_VEHICLES: readonly DemoVehicle[] = [
  { id: "dv1", year: 2022, make: "Toyota", model: "Camry SE", color: "Silver", type: "Sedan", plate: "DMO 101", vin: "DEMO0VIN000000101", weeklyRate: 375, status: "rented" },
  { id: "dv2", year: 2020, make: "Honda", model: "Accord", color: "White", type: "Sedan", plate: "DMO 102", vin: "DEMO0VIN000000102", weeklyRate: 350, status: "rented" },
  { id: "dv3", year: 2021, make: "Hyundai", model: "Sonata", color: "Blue", type: "Sedan", plate: "DMO 103", vin: "DEMO0VIN000000103", weeklyRate: 350, status: "rented" },
  { id: "dv4", year: 2019, make: "Lincoln", model: "MKX", color: "Black", type: "SUV", plate: "DMO 104", vin: "DEMO0VIN000000104", weeklyRate: 400, status: "rented" },
  { id: "dv5", year: 2018, make: "Ford", model: "Fusion Hybrid", color: "Gray", type: "Sedan", plate: "DMO 105", vin: "DEMO0VIN000000105", weeklyRate: 350, status: "rented" },
  { id: "dv6", year: 2017, make: "Ford", model: "Edge", color: "Red", type: "SUV", plate: "DMO 106", vin: "DEMO0VIN000000106", weeklyRate: 400, status: "rented" },
  { id: "dv7", year: 2020, make: "Kia", model: "K5", color: "White", type: "Sedan", plate: "DMO 107", vin: "DEMO0VIN000000107", weeklyRate: 350, status: "available" },
  { id: "dv8", year: 2016, make: "Nissan", model: "Altima", color: "Black", type: "Sedan", plate: "DMO 108", vin: "DEMO0VIN000000108", weeklyRate: 325, status: "maintenance" },
  { id: "dv9", year: 2021, make: "Mazda", model: "CX-5", color: "Gray", type: "SUV", plate: "DMO 109", vin: "DEMO0VIN000000109", weeklyRate: 400, status: "reserved" },
];

export const DEMO_RENTALS: readonly DemoRental[] = [
  { id: "dr1", renter: "Jordan Avery", vehicleId: "dv1", weeklyRate: 375, startedDaysAgo: 96 },
  { id: "dr2", renter: "Maya Brooks", vehicleId: "dv2", weeklyRate: 350, startedDaysAgo: 41 },
  { id: "dr3", renter: "Chris Delgado", vehicleId: "dv3", weeklyRate: 350, startedDaysAgo: 19, overdue: true },
  { id: "dr4", renter: "Tasha Nguyen", vehicleId: "dv4", weeklyRate: 400, startedDaysAgo: 210 },
  { id: "dr5", renter: "Leo Martin", vehicleId: "dv5", weeklyRate: 350, startedDaysAgo: 5 },
  { id: "dr6", renter: "Priya Shah", vehicleId: "dv6", weeklyRate: 400, startedDaysAgo: 63 },
];

/** Expenses by day of the month. Only days up to demo today are spent. */
export const DEMO_EXPENSES: readonly DemoExpense[] = [
  { id: "de1", label: "Fleet Insurance", category: "Insurance", day: 1, amount: 1240 },
  { id: "de2", label: "GPS Trackers", category: "Software", day: 2, amount: 90 },
  { id: "de3", label: "Oil Change", category: "Maintenance", day: 6, amount: 68.5 },
  { id: "de4", label: "Car Wash", category: "Maintenance", day: 11, amount: 45 },
  { id: "de5", label: "Brake Pads", category: "Maintenance", day: 17, amount: 236.4 },
  { id: "de6", label: "Registration", category: "Fees", day: 24, amount: 112.6 },
];

/** Earlier months, newest last: fixed made-up figures. */
const PAST_MONTHS: readonly { revenue: number; expenses: number }[] = [
  { revenue: 6940, expenses: 2110.35 },
  { revenue: 7480, expenses: 1985.2 },
  { revenue: 8125, expenses: 2344.9 },
  { revenue: 8610, expenses: 2051.75 },
  { revenue: 9050, expenses: 2298.4 },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const round2 = (n: number) => Math.round(n * 100) / 100;

export type DemoClock = { today: string; year: number; month: number; day: number; daysInMonth: number };

/** The viewer's Eastern calendar day. */
export function demoClock(now: Date = new Date()): DemoClock {
  const today = now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  return { today, year: y, month: m, day: d, daysInMonth: new Date(Date.UTC(y, m, 0)).getUTCDate() };
}

export function addDays(iso: string, days: number): string {
  const t = new Date(iso + "T12:00:00Z");
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

export function rentalStart(r: DemoRental, clock: DemoClock): string {
  return addDays(clock.today, -r.startedDaysAgo);
}

/** Weekly rent dates in the demo month, on the rental's start weekday. */
export function demoPayments(clock: DemoClock): DemoPayment[] {
  const first = clock.year + "-" + pad(clock.month) + "-01";
  const last = clock.year + "-" + pad(clock.month) + "-" + pad(clock.daysInMonth);
  const out: DemoPayment[] = [];
  for (const r of DEMO_RENTALS) {
    const start = rentalStart(r, clock);
    let d = start;
    while (d < first) d = addDays(d, 7);
    const dates: string[] = [];
    for (; d <= last; d = addDays(d, 7)) dates.push(d);
    const lastPast = [...dates].reverse().find((x) => x < clock.today) ?? null;
    for (const date of dates) {
      const status: DemoPaymentStatus = date === clock.today ? "due" : date > clock.today ? "upcoming" : r.overdue && date === lastPast ? "overdue" : "paid";
      out.push({ id: r.id + ":" + date, rentalId: r.id, renter: r.renter, vehicleId: r.vehicleId, date, amount: r.weeklyRate, status });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.renter.localeCompare(b.renter));
}

export type DemoTotals = {
  collected: number; dueToday: number; upcoming: number; overdue: number;
  expensesSoFar: number; expensesMonth: number; actualNet: number; projectedNet: number;
  activeRenters: number; available: number; utilizationPct: number;
};

export function demoTotals(clock: DemoClock): DemoTotals {
  const pays = demoPayments(clock);
  const sum = (s: DemoPaymentStatus) => round2(pays.filter((p) => p.status === s).reduce((t, p) => t + p.amount, 0));
  const collected = sum("paid");
  const dueToday = sum("due");
  const upcoming = sum("upcoming");
  const overdue = sum("overdue");
  const expensesSoFar = round2(DEMO_EXPENSES.filter((e) => e.day <= clock.day).reduce((t, e) => t + e.amount, 0));
  const expensesMonth = round2(DEMO_EXPENSES.filter((e) => e.day <= clock.daysInMonth).reduce((t, e) => t + e.amount, 0));
  const actualNet = round2(collected - expensesSoFar);
  const projectedNet = round2(collected + dueToday + upcoming + overdue - expensesMonth);
  const working = DEMO_VEHICLES.length;
  const rented = DEMO_VEHICLES.filter((v) => v.status === "rented").length;
  return {
    collected, dueToday, upcoming, overdue, expensesSoFar, expensesMonth, actualNet, projectedNet,
    activeRenters: DEMO_RENTALS.length,
    available: DEMO_VEHICLES.filter((v) => v.status === "available").length,
    utilizationPct: Math.round((rented / working) * 100),
  };
}

/** The last six months, oldest first; the current month is collected so far. */
export function demoMonths(clock: DemoClock): DemoMonth[] {
  const t = demoTotals(clock);
  const out: DemoMonth[] = [];
  for (let i = 5; i >= 0; i--) {
    const idx = (clock.month - 1 - i + 120) % 12;
    const year = clock.year - (clock.month - 1 - i < 0 ? 1 : 0);
    const past = PAST_MONTHS[5 - i];
    out.push({
      key: year + "-" + pad(idx + 1),
      label: MONTHS[idx]!,
      revenue: i === 0 ? t.collected : past!.revenue,
      expenses: i === 0 ? t.expensesSoFar : past!.expenses,
    });
  }
  return out;
}

export type DemoRenterStatus = "Current" | "Due Today" | "Overdue";

/** Rent only, like the real app. */
export function demoRenterStatus(rentalId: string, clock: DemoClock): DemoRenterStatus {
  const pays = demoPayments(clock).filter((p) => p.rentalId === rentalId);
  if (pays.some((p) => p.status === "overdue")) return "Overdue";
  if (pays.some((p) => p.status === "due")) return "Due Today";
  return "Current";
}

export function demoNextDue(rentalId: string, clock: DemoClock): string | null {
  const r = DEMO_RENTALS.find((x) => x.id === rentalId);
  if (!r) return null;
  let d = rentalStart(r, clock);
  while (d < clock.today) d = addDays(d, 7);
  return d;
}

/** Per-vehicle earnings this month: collected rent for each rented car. */
export function demoByVehicle(clock: DemoClock): { vehicleId: string; renter: string | null; collected: number; expected: number }[] {
  const pays = demoPayments(clock);
  return DEMO_VEHICLES.map((v) => {
    const mine = pays.filter((p) => p.vehicleId === v.id);
    return {
      vehicleId: v.id,
      renter: DEMO_RENTALS.find((r) => r.vehicleId === v.id)?.renter ?? null,
      collected: round2(mine.filter((p) => p.status === "paid").reduce((t, p) => t + p.amount, 0)),
      expected: round2(mine.reduce((t, p) => t + p.amount, 0)),
    };
  });
}
