// Mileage Log (Dolmar t1546u, Jan 2 2027): "log mileage at purchase so we can
// track how many miles a renter added to each vehicle at the end of each year".
//
// Pure helpers. One ledger: odometer_readings (valid rows only). A rental's
// pickup and return readings are rentals.pickup_reading_id / return_reading_id;
// a vehicle swap ends one car's stint at rental_vehicle_swaps.return_reading_id
// and starts the next at pickup_reading_id. The purchase reading is
// vehicles.purchase_odometer on the purchase date.
export const FUEL_LEVELS = ["E", "1/8", "1/4", "3/8", "1/2", "5/8", "3/4", "7/8", "F"] as const;

export type OdometerReading = {
  id: string;
  mileage: number;
  observed_on: string;
  source_type?: string | null;
  status?: string | null;
  rental_id?: string | null;
  fuel_level?: string | null;
};

export type MileageRental = {
  id: string;
  vehicle_id: string | null;
  start_date: string | null;
  end_date: string | null;
  status: string | null;
  renter: string | null;
  weekly_rate?: number | null;
  pickup_reading_id?: string | null;
  return_reading_id?: string | null;
};

export type MileageSwap = {
  rental_id: string;
  from_vehicle_id: string | null;
  to_vehicle_id: string | null;
  status: string | null;
  completed_at: string | null;
  return_reading_id?: string | null;
  pickup_reading_id?: string | null;
  return_mileage?: number | null;
  pickup_mileage?: number | null;
  return_fuel?: string | null;
  pickup_fuel?: string | null;
};

/** One renter's time on one car. */
export type MileageStint = {
  rentalId: string;
  vehicleId: string;
  renter: string | null;
  start: string | null;
  /** Null while the renter still has the car. */
  end: string | null;
  startOdometer: number | null;
  endOdometer: number | null;
  startFuel: string | null;
  endFuel: string | null;
  /** True when the end is today's latest reading, not a return. */
  soFar: boolean;
  miles: number | null;
};

const ymd = (s: string | null | undefined): string | null => (s ? String(s).slice(0, 10) : null);
const dayNum = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 86_400_000;
const ENDED = new Set(["closed", "ended", "completed", "returned", "cancelled"]);

function validById(readings: readonly OdometerReading[]): Map<string, OdometerReading> {
  return new Map(readings.filter((r) => (r.status ?? "valid") === "valid").map((r) => [r.id, r]));
}

/** Split a rental into its per-car stints at each completed swap (oldest first). */
export function rentalStints(rental: MileageRental, swaps: readonly MileageSwap[], readings: readonly OdometerReading[]): MileageStint[] {
  const byId = validById(readings);
  const done = swaps
    .filter((s) => s.rental_id === rental.id && s.status === "completed" && s.completed_at)
    .sort((a, b) => String(a.completed_at).localeCompare(String(b.completed_at)));
  const out: MileageStint[] = [];
  const firstCar = done.length ? done[0].from_vehicle_id : rental.vehicle_id;
  let car = firstCar;
  let start = ymd(rental.start_date);
  let startReading = rental.pickup_reading_id ? byId.get(rental.pickup_reading_id) ?? null : null;
  let startOdo: number | null = startReading?.mileage ?? null;
  let startFuel: string | null = startReading?.fuel_level ?? null;
  for (const s of done) {
    const endReading = s.return_reading_id ? byId.get(s.return_reading_id) ?? null : null;
    const endOdo = endReading?.mileage ?? (s.return_mileage ?? null);
    if (car) out.push(stint(rental, car, start, ymd(s.completed_at), startOdo, endOdo, startFuel, endReading?.fuel_level ?? s.return_fuel ?? null, false));
    car = s.to_vehicle_id;
    start = ymd(s.completed_at);
    const pr = s.pickup_reading_id ? byId.get(s.pickup_reading_id) ?? null : null;
    startOdo = pr?.mileage ?? (s.pickup_mileage ?? null);
    startFuel = pr?.fuel_level ?? s.pickup_fuel ?? null;
  }
  if (car) {
    const ended = ENDED.has(String(rental.status ?? ""));
    const rr = rental.return_reading_id ? byId.get(rental.return_reading_id) ?? null : null;
    out.push(stint(rental, car, start, ended ? ymd(rental.end_date) : null, startOdo, rr?.mileage ?? null, startFuel, rr?.fuel_level ?? null, false));
  }
  return out;
}

function stint(r: MileageRental, vehicleId: string, start: string | null, end: string | null, a: number | null, b: number | null, fa: string | null, fb: string | null, soFar: boolean): MileageStint {
  const miles = a != null && b != null && b >= a ? b - a : null;
  return { rentalId: r.id, vehicleId, renter: r.renter, start, end, startOdometer: a, endOdometer: b, startFuel: fa, endFuel: fb, soFar, miles };
}

/**
 * A car still out with no return reading gets "so far" miles: the highest
 * valid reading on or after the stint's start, or the car's current odometer.
 */
export function withSoFar(s: MileageStint, readings: readonly OdometerReading[], currentOdometer: number | null): MileageStint {
  if (s.end != null || s.endOdometer != null || s.startOdometer == null) return s;
  const after = readings.filter((r) => (r.status ?? "valid") === "valid" && (!s.start || r.observed_on >= s.start)).map((r) => Number(r.mileage));
  const top = Math.max(currentOdometer ?? -1, ...after, -1);
  if (top < s.startOdometer) return s;
  return { ...s, endOdometer: top, soFar: true, miles: top - s.startOdometer };
}

export type OdometerPoint = { on: string; miles: number };

/**
 * The car's odometer over time: the purchase reading plus every valid reading,
 * sorted by date. A reading below an earlier one is dropped (typo or wrong
 * car), so miles never go negative.
 */
export function odometerTimeline(input: { purchaseOdometer: number | null; purchaseDate: string | null; readings: readonly OdometerReading[]; currentOdometer?: number | null; currentOn?: string | null }): OdometerPoint[] {
  const pts: OdometerPoint[] = [];
  if (input.purchaseOdometer != null && input.purchaseDate) pts.push({ on: input.purchaseDate, miles: input.purchaseOdometer });
  for (const r of input.readings) if ((r.status ?? "valid") === "valid" && r.observed_on) pts.push({ on: ymd(r.observed_on)!, miles: Number(r.mileage) });
  if (input.currentOdometer != null && input.currentOn) pts.push({ on: input.currentOn, miles: input.currentOdometer });
  pts.sort((a, b) => a.on.localeCompare(b.on) || a.miles - b.miles);
  const out: OdometerPoint[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && p.miles < last.miles) continue;
    if (input.purchaseDate && p.on < input.purchaseDate) continue;
    out.push(p);
  }
  return out;
}

/** Odometer on a date, straight-line between the readings either side. Null outside the readings. */
export function odometerOn(points: readonly OdometerPoint[], on: string): number | null {
  if (!points.length || on < points[0].on || on > points[points.length - 1].on) return null;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.on === on) return p.miles;
    const n = points[i + 1];
    if (n && p.on < on && on < n.on) {
      const f = (dayNum(on) - dayNum(p.on)) / (dayNum(n.on) - dayNum(p.on));
      return Math.round(p.miles + f * (n.miles - p.miles));
    }
  }
  return null;
}

export type YearMiles = { year: number; startOdometer: number | null; endOdometer: number | null; miles: number | null; estimated: boolean };

/**
 * Miles per calendar year from the timeline. A year that starts or ends
 * between readings is estimated on a straight line and flagged.
 */
export function milesByYear(points: readonly OdometerPoint[]): YearMiles[] {
  if (points.length < 2) return [];
  const first = Number(points[0].on.slice(0, 4));
  const last = Number(points[points.length - 1].on.slice(0, 4));
  const out: YearMiles[] = [];
  for (let y = first; y <= last; y++) {
    const from = `${y}-01-01` < points[0].on ? points[0].on : `${y}-01-01`;
    const lastOn = points[points.length - 1].on;
    const to = `${y}-12-31` > lastOn ? lastOn : `${y}-12-31`;
    const a = odometerOn(points, from);
    const b = odometerOn(points, to);
    const exact = (d: string) => points.some((p) => p.on === d);
    out.push({ year: y, startOdometer: a, endOdometer: b, miles: a != null && b != null ? b - a : null, estimated: !(exact(from) && exact(to)) });
  }
  return out;
}

/** Miles of one stint that fall in a calendar year, shared out by days. */
export function stintMilesInYear(s: MileageStint, year: number, today: string): number | null {
  if (s.miles == null || !s.start) return null;
  const end = s.end ?? today;
  const a = dayNum(s.start);
  const b = Math.max(a, dayNum(end));
  const ya = dayNum(`${year}-01-01`);
  const yb = dayNum(`${year}-12-31`);
  const total = b - a + 1;
  const overlap = Math.min(b, yb) - Math.max(a, ya) + 1;
  if (overlap <= 0) return 0;
  return Math.round((s.miles * overlap) / total);
}

export type MileageReport = {
  purchaseOdometer: number | null;
  purchaseDate: string | null;
  latestOdometer: number | null;
  sinceDate: string | null;
  /** Latest reading minus the purchase reading. Null without both. */
  sincePurchase: number | null;
  stints: MileageStint[];
  years: YearMiles[];
  /** Renter miles by year: year -> renter -> miles. */
  renterYears: { year: number; renter: string; miles: number }[];
};

export function buildMileageReport(input: {
  vehicleId: string;
  purchaseOdometer: number | null;
  purchaseDate: string | null;
  currentOdometer: number | null;
  currentOn: string | null;
  readings: readonly OdometerReading[];
  rentals: readonly MileageRental[];
  swaps: readonly MileageSwap[];
  today: string;
}): MileageReport {
  const stints = input.rentals
    .flatMap((r) => rentalStints(r, input.swaps, input.readings))
    .filter((s) => s.vehicleId === input.vehicleId)
    .map((s) => withSoFar(s, input.readings, input.currentOdometer))
    .sort((a, b) => String(b.start ?? "").localeCompare(String(a.start ?? "")));
  const points = odometerTimeline(input);
  const years = milesByYear(points);
  const last = points[points.length - 1] ?? null;
  const renterYears: MileageReport["renterYears"] = [];
  const yearSet = new Set<number>(years.map((y) => y.year));
  for (const s of stints) {
    if (!s.start) continue;
    for (let y = Number(s.start.slice(0, 4)); y <= Number((s.end ?? input.today).slice(0, 4)); y++) yearSet.add(y);
  }
  for (const y of [...yearSet].sort()) {
    const byRenter = new Map<string, number>();
    for (const s of stints) {
      const m = stintMilesInYear(s, y, input.today);
      if (!m) continue;
      const k = s.renter ?? "Unknown";
      byRenter.set(k, (byRenter.get(k) ?? 0) + m);
    }
    for (const [renter, miles] of byRenter) renterYears.push({ year: y, renter, miles });
  }
  return {
    purchaseOdometer: input.purchaseOdometer,
    purchaseDate: input.purchaseDate,
    latestOdometer: last?.miles ?? input.currentOdometer,
    sinceDate: last?.on ?? null,
    sincePurchase: input.purchaseOdometer != null && last ? last.miles - input.purchaseOdometer : null,
    stints,
    years,
    renterYears,
  };
}

/** "12,345 mi" or "-" when unknown. */
export function milesLabel(n: number | null | undefined): string {
  return n == null ? "-" : `${Math.round(n).toLocaleString("en-US")} mi`;
}

export type MilesByYearCar = { label: string; plate: string | null; vin: string | null; report: MileageReport };

/** Year-end "Miles By Year" export rows: a Total row per car, then each renter's share. */
export function milesByYearRows(cars: readonly MilesByYearCar[], year: number): string[][] {
  const rows: string[][] = [["Year", "Vehicle", "Plate", "VIN", "Renter", "Miles", "Start Odometer", "End Odometer", "Estimated", "Purchase Odometer", "Miles Since Purchase"]];
  for (const c of cars) {
    const y = c.report.years.find((x) => x.year === year) ?? null;
    const renters = c.report.renterYears.filter((r) => r.year === year);
    if (!y && !renters.length) continue;
    const n = (v: number | null | undefined) => (v == null ? "" : String(Math.round(v)));
    rows.push([String(year), c.label, c.plate ?? "", c.vin ?? "", "All", n(y?.miles), n(y?.startOdometer), n(y?.endOdometer), y?.estimated ? "Yes" : "No", n(c.report.purchaseOdometer), n(c.report.sincePurchase)]);
    for (const r of renters) rows.push([String(year), c.label, c.plate ?? "", c.vin ?? "", r.renter, n(r.miles), "", "", "Yes", "", ""]);
  }
  return rows;
}

/** The year-end export covers last year through January, then this year. */
export function milesByYearDefaultYear(today: string): number {
  const y = Number(today.slice(0, 4));
  return today.slice(5, 7) === "01" ? y - 1 : y;
}
