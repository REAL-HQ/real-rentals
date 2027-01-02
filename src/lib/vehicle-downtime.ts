// Downtime (Dolmar t1544u, Jan 2 2027): days each car is out of service per
// month, and the rent that time would have brought in (days x weekly rate / 7).
//
// Pure helpers. Status history comes from public.vehicle_status_events (a
// trigger on vehicles.status, migration 20270102110000) plus the older
// audit_log "vehicle.status.changed" rows. Out of service = Maintenance or
// Unavailable, never while the car is on a rental, and only from the car's
// first rental on (prep before a car's first rental is onboarding, not downtime).
export const OUT_OF_SERVICE = new Set(["maintenance", "unavailable"]);
const DAY = 86_400_000;

export type StatusEvent = { at: string; to: string; from?: string | null };
export type RentalSpan = { start: string | null; end: string | null; status?: string | null };

export type DowntimeMonth = { month: string; days: number; lostRent: number | null };

export type DowntimeReport = {
  trackedFrom: string | null;
  months: DowntimeMonth[];
  totalDays: number;
  totalLostRent: number | null;
};

const t = (s: string) => Date.parse(s.length === 10 ? s + "T12:00:00-05:00" : s);

/** Merge both sources, oldest first; an audit row that matches a trigger row within 2 minutes is the same change. */
export function mergeStatusEvents(trigger: readonly StatusEvent[], audit: readonly StatusEvent[]): StatusEvent[] {
  const all = [...trigger.map((e) => ({ ...e, src: 1 })), ...audit.map((e) => ({ ...e, src: 0 }))]
    .filter((e) => e.at && e.to && Number.isFinite(t(e.at)))
    .sort((a, b) => t(a.at) - t(b.at) || b.src - a.src);
  const out: (StatusEvent & { src: number })[] = [];
  for (const e of all) {
    const dup = out.find((o) => o.to === e.to && Math.abs(t(o.at) - t(e.at)) <= 120_000);
    if (!dup) out.push(e);
  }
  return out.map(({ src: _s, ...e }) => e);
}

/** Out-of-service intervals [start, end) in ms, from status events. The last one runs to now. */
export function outOfServiceIntervals(events: readonly StatusEvent[], nowMs: number): [number, number][] {
  const out: [number, number][] = [];
  let openAt: number | null = null;
  for (const e of events) {
    const at = t(e.at);
    const down = OUT_OF_SERVICE.has(String(e.to).toLowerCase());
    if (down && openAt == null) openAt = at;
    else if (!down && openAt != null) { out.push([openAt, at]); openAt = null; }
  }
  if (openAt != null && openAt < nowMs) out.push([openAt, nowMs]);
  return out;
}

function subtract(intervals: [number, number][], holes: [number, number][]): [number, number][] {
  let cur = intervals;
  for (const [hs, he] of holes) {
    const next: [number, number][] = [];
    for (const [s, e] of cur) {
      if (he <= s || hs >= e) { next.push([s, e]); continue; }
      if (hs > s) next.push([s, hs]);
      if (he < e) next.push([he, e]);
    }
    cur = next;
  }
  return cur;
}

const monthKey = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).format(new Date(ms)).slice(0, 7);

function monthStartMs(key: string): number {
  // Midnight ET on the 1st (ET is UTC-5 or UTC-4; close enough by taking the 1st at 05:00 UTC).
  return Date.parse(`${key}-01T05:00:00Z`);
}
function nextMonth(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

export function buildDowntime(input: {
  events: readonly StatusEvent[];
  rentals: readonly RentalSpan[];
  weeklyRate: number | null;
  now: Date | number;
}): DowntimeReport {
  const nowMs = typeof input.now === "number" ? input.now : input.now.getTime();
  const rentals = input.rentals.filter((r) => r.start && r.status !== "cancelled");
  const firstRental = rentals.map((r) => t(r.start!)).sort((a, b) => a - b)[0] ?? null;
  if (firstRental == null || !input.events.length) return { trackedFrom: null, months: [], totalDays: 0, totalLostRent: input.weeklyRate == null ? null : 0 };
  const onRent: [number, number][] = rentals.map((r) => [t(r.start!), r.end ? t(r.end) + DAY / 2 : nowMs]);
  let down = outOfServiceIntervals(input.events, nowMs)
    .map(([s, e]) => [Math.max(s, firstRental), e] as [number, number])
    .filter(([s, e]) => e > s);
  down = subtract(down, onRent);
  const firstEvent = t(input.events[0].at);
  const trackedFromMs = Math.max(firstEvent, firstRental);
  const perMonth = new Map<string, number>();
  for (const [s, e] of down) {
    let k = monthKey(s);
    let cursor = s;
    while (cursor < e) {
      const end = Math.min(e, monthStartMs(nextMonth(k)));
      if (end > cursor) perMonth.set(k, (perMonth.get(k) ?? 0) + (end - cursor));
      cursor = end;
      k = nextMonth(k);
    }
  }
  // Whole days per month that add up to the rounded total (largest remainder),
  // so a stretch across a month end is never counted as an extra day.
  const keys: string[] = [];
  for (let k = monthKey(trackedFromMs), last = monthKey(nowMs); k <= last; k = nextMonth(k)) keys.push(k);
  const exact = keys.map((k) => (perMonth.get(k) ?? 0) / DAY);
  const whole = exact.map(Math.floor);
  let left = Math.round(exact.reduce((n, x) => n + x, 0)) - whole.reduce((n, x) => n + x, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) { if (left <= 0) break; whole[i] += 1; left -= 1; }
  const months: DowntimeMonth[] = keys.map((k, i) => ({ month: k, days: whole[i], lostRent: input.weeklyRate == null ? null : Math.round(((whole[i] * input.weeklyRate) / 7) * 100) / 100 }));
  months.reverse();
  const totalDays = months.reduce((n, m) => n + m.days, 0);
  return {
    trackedFrom: new Date(trackedFromMs).toISOString(),
    months,
    totalDays,
    totalLostRent: input.weeklyRate == null ? null : Math.round(((totalDays * input.weeklyRate) / 7) * 100) / 100,
  };
}

/** "Jan 2027". */
export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

/** Events from audit_log vehicle.status.changed rows (metadata.from / metadata.to). */
export function auditStatusEvents(rows: readonly { created_at: string; metadata: unknown }[]): StatusEvent[] {
  return rows
    .map((r) => ({ at: r.created_at, to: String((r.metadata as { to?: unknown } | null)?.to ?? ""), from: ((r.metadata as { from?: unknown } | null)?.from as string | null) ?? null }))
    .filter((e) => e.to);
}
