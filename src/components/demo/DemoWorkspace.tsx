import { useMemo, useState, type ReactNode } from "react";
import { BarChart3, CalendarDays, Car, CheckCircle2, CircleDollarSign, Clock, LayoutDashboard, TrendingUp, Users, Wallet, AlertTriangle, Receipt } from "lucide-react";
import { KpiCard } from "@/components/admin/KpiCard";
import { formatRentalDurationDays } from "@/lib/rental-duration";
import {
  DEMO_PHOTO, DEMO_RENTALS, DEMO_VEHICLES, demoByVehicle, demoClock, demoMonths, demoNextDue, demoPayments, demoRenterStatus, demoTotals, rentalStart,
  type DemoClock, type DemoPaymentStatus, type DemoRental, type DemoVehicle,
} from "@/lib/demo-fixtures";

/**
 * Demo Workspace (VIB-326, Jan 2 2027): a read-only admin preview for
 * prospective operators, built only from src/lib/demo-fixtures.ts. No
 * database, no Stripe, no saving.
 */
type Section = "overview" | "bookings" | "vehicles" | "payments" | "earnings";
const SECTIONS: { id: Section; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "bookings", label: "Bookings", icon: Users },
  { id: "vehicles", label: "Vehicles", icon: Car },
  { id: "payments", label: "Payments", icon: CalendarDays },
  { id: "earnings", label: "Earnings", icon: BarChart3 },
];

export const demoMoney = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const shortDate = (iso: string, year?: number) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: year != null && Number(iso.slice(0, 4)) !== year ? "numeric" : undefined, timeZone: "UTC" });
const vehicleOf = (id: string) => DEMO_VEHICLES.find((v) => v.id === id)!;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86400000);

const TH = "px-3 py-2 text-center text-xs font-medium text-muted-foreground whitespace-nowrap";
const TD = "px-3 py-2.5 text-center align-top whitespace-nowrap tabular-nums";

const PILL: Record<string, { bg: string; fg: string }> = {
  Current: { bg: "#DCFCE7", fg: "#15803D" },
  Paid: { bg: "#DCFCE7", fg: "#15803D" },
  Rented: { bg: "#DCFCE7", fg: "#15803D" },
  "Due Today": { bg: "#FEF9C3", fg: "#A16207" },
  Upcoming: { bg: "#FEF9C3", fg: "#A16207" },
  Reserved: { bg: "#FEF9C3", fg: "#A16207" },
  Overdue: { bg: "#FEE2E2", fg: "#DC2626" },
  Maintenance: { bg: "#FEE2E2", fg: "#DC2626" },
  Available: { bg: "#FFFFFF", fg: "#374151" },
};
function Pill({ label }: { label: string }) {
  const p = PILL[label] ?? PILL.Available!;
  return <span className="inline-flex items-center rounded-full border px-2 py-0.5 text-[12px] font-medium whitespace-nowrap" style={{ background: p.bg, color: p.fg, borderColor: p.bg === "#FFFFFF" ? "#E5E7EB" : p.bg }}>{label}</span>;
}

/** The shared Vehicle & Renter cell: photo, title, plate · last 6 of VIN, renter · duration. */
function DemoVehicleCell({ v, rental, clock, omitYear = false }: { v: DemoVehicle; rental?: DemoRental | null; clock: DemoClock; omitYear?: boolean }) {
  const days = rental ? daysBetween(rentalStart(rental, clock), clock.today) : null;
  return (
    <div className="flex min-w-0 items-start gap-3 text-left">
      <img src={DEMO_PHOTO} alt="" width={56} height={40} className="h-10 w-14 shrink-0 rounded-lg border border-border object-cover" />
      <div className="min-w-0">
        <div className="truncate text-[14px] font-medium text-foreground">{[omitYear ? null : v.year, v.make, v.model].filter(Boolean).join(" ")}</div>
        <div className="truncate text-[12px] text-muted-foreground">{v.plate} · {v.vin.slice(-6)}</div>
        {rental ? (
          <div className="truncate text-[12px] text-muted-foreground">
            <span className="text-foreground underline underline-offset-2">{rental.renter}</span> · {formatRentalDurationDays(days)}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Panel({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Overview({ clock }: { clock: DemoClock }) {
  const t = demoTotals(clock);
  const next = demoPayments(clock).filter((p) => p.status !== "paid").slice(0, 6);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="min-w-0 rounded-xl border p-5" style={{ background: "#3AD35C", borderColor: "#3AD35C" }} data-testid="demo-actual-net">
          <div className="flex h-7 items-center justify-between text-[13px] font-semibold text-white">Actual Net<Wallet className="h-4 w-4" /></div>
          <div className="mt-1.5 whitespace-nowrap text-2xl font-bold tabular-nums tracking-tight text-white sm:text-[26px]">{demoMoney(t.actualNet)}</div>
        </div>
        <KpiCard title="Collected" value={demoMoney(t.collected)} icon={CheckCircle2} tone="green" testId="demo-collected" />
        <KpiCard title="Expenses" value={demoMoney(t.expensesSoFar)} icon={Receipt} tone="red" testId="demo-expenses" />
        <KpiCard title="Projected Net" value={demoMoney(t.projectedNet)} icon={TrendingUp} tone="blue" testId="demo-projected" />
        <KpiCard title="Upcoming" value={demoMoney(t.dueToday + t.upcoming)} icon={Clock} tone="yellow" testId="demo-upcoming" />
        <KpiCard title="Overdue" value={demoMoney(t.overdue)} icon={AlertTriangle} tone="red" testId="demo-overdue" />
        <KpiCard title="Active Renters" value={String(t.activeRenters)} icon={Users} tone="blue" />
        <KpiCard title="Utilization" value={t.utilizationPct + "%"} icon={Car} tone="blue" />
      </div>
      <Panel title="Next Payments">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead className="bg-[#FAFAFB]"><tr><th className={TH + " !text-left"}>Vehicle &amp; Renter</th><th className={TH}>Due</th><th className={TH}>Amount</th><th className={TH}>Status</th></tr></thead>
            <tbody>
              {next.map((p) => (
                <tr key={p.id} className="border-t border-border">
                  <td className="px-3 py-2.5 align-top"><DemoVehicleCell v={vehicleOf(p.vehicleId)} rental={DEMO_RENTALS.find((r) => r.id === p.rentalId)} clock={clock} /></td>
                  <td className={TD}>{shortDate(p.date)}</td>
                  <td className={TD + " font-medium"}>{demoMoney(p.amount)}</td>
                  <td className={TD}><Pill label={p.status === "due" ? "Due Today" : p.status === "overdue" ? "Overdue" : "Upcoming"} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

function Bookings({ clock }: { clock: DemoClock }) {
  return (
    <Panel title="Active Rentals" right={<span className="text-xs text-muted-foreground">{DEMO_RENTALS.length} Renters</span>}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="bg-[#FAFAFB]"><tr><th className={TH + " w-10"}>#</th><th className={TH + " !text-left"}>Vehicle &amp; Renter</th><th className={TH}>Start</th><th className={TH}>Weekly Rate</th><th className={TH}>Next Due</th><th className={TH}>Status</th></tr></thead>
          <tbody>
            {DEMO_RENTALS.map((r, i) => {
              const due = demoNextDue(r.id, clock);
              return (
                <tr key={r.id} className="border-t border-border" data-testid="demo-booking-row">
                  <td className={TD + " text-muted-foreground"}>{i + 1}</td>
                  <td className="px-3 py-2.5 align-top"><DemoVehicleCell v={vehicleOf(r.vehicleId)} rental={r} clock={clock} /></td>
                  <td className={TD}>{shortDate(rentalStart(r, clock), clock.year)}</td>
                  <td className={TD + " font-medium"}>{demoMoney(r.weeklyRate)}/wk</td>
                  <td className={TD}>{due ? shortDate(due) : ""}</td>
                  <td className={TD}><Pill label={demoRenterStatus(r.id, clock)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

const STATUS_LABEL: Record<DemoVehicle["status"], string> = { rented: "Rented", available: "Available", maintenance: "Maintenance", reserved: "Reserved" };

function Vehicles({ clock }: { clock: DemoClock }) {
  return (
    <Panel title="Vehicles" right={<span className="text-xs text-muted-foreground">{DEMO_VEHICLES.length} Vehicles</span>}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-[#FAFAFB]"><tr><th className={TH + " w-10"}>#</th><th className={TH + " !text-left"}>Vehicle</th><th className={TH}>Year</th><th className={TH}>Color</th><th className={TH}>Type</th><th className={TH}>Availability</th><th className={TH}>Weekly Rate</th></tr></thead>
          <tbody>
            {DEMO_VEHICLES.map((v, i) => (
              <tr key={v.id} className="border-t border-border" data-testid="demo-vehicle-row">
                <td className={TD + " text-muted-foreground"}>{i + 1}</td>
                <td className="px-3 py-2.5 align-top"><DemoVehicleCell v={v} rental={DEMO_RENTALS.find((r) => r.vehicleId === v.id)} clock={clock} omitYear /></td>
                <td className={TD}>{v.year}</td>
                <td className={TD}>{v.color}</td>
                <td className={TD}>{v.type}</td>
                <td className={TD}><Pill label={STATUS_LABEL[v.status]} /></td>
                <td className={TD + " font-medium"}>{demoMoney(v.weeklyRate)}/wk</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

const DAY_TONE: Record<DemoPaymentStatus, string> = { paid: "#15803D", overdue: "#DC2626", due: "#A16207", upcoming: "#A16207" };

function Payments({ clock }: { clock: DemoClock }) {
  const t = demoTotals(clock);
  const pays = demoPayments(clock);
  const lead = new Date(Date.UTC(clock.year, clock.month - 1, 1)).getUTCDay();
  const cells: (number | null)[] = [...Array.from({ length: lead }, () => null), ...Array.from({ length: clock.daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const iso = (d: number) => clock.year + "-" + String(clock.month).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiCard title="Collected" value={demoMoney(t.collected)} icon={CheckCircle2} tone="green" testId="demo-pay-collected" />
        <KpiCard title="Upcoming" value={demoMoney(t.dueToday + t.upcoming)} icon={Clock} tone="yellow" testId="demo-pay-upcoming" />
        <KpiCard title="Overdue" value={demoMoney(t.overdue)} icon={AlertTriangle} tone="red" testId="demo-pay-overdue" />
      </div>
      <Panel title={MONTHS[clock.month - 1] + " " + clock.year}>
        <div className="overflow-x-auto p-3">
          <div className="hidden min-w-[700px] grid-cols-7 gap-1.5 sm:grid" data-testid="demo-payments-calendar">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d} className="pb-1 text-center text-xs font-medium text-muted-foreground">{d}</div>)}
            {cells.map((d, i) => {
              if (d == null) return <div key={"e" + i} className="min-h-[92px] rounded-lg bg-[#FAFAFB]" />;
              const day = pays.filter((p) => p.date === iso(d));
              const today = iso(d) === clock.today;
              return (
                <div key={d} className={`min-h-[92px] rounded-lg border p-1.5 ${today ? "border-[#D03020]" : "border-border"}`}>
                  <div className={`text-[12px] tabular-nums ${today ? "font-bold text-[#D03020]" : "text-muted-foreground"}`}>{d}</div>
                  <div className="mt-1 space-y-0.5">
                    {day.map((p) => (
                      <div key={p.id} className="flex items-center justify-between gap-1 text-[11px]">
                        <span className="truncate">{p.renter.split(" ")[0]}</span>
                        <span className="shrink-0 font-semibold tabular-nums" style={{ color: DAY_TONE[p.status] }}>{demoMoney(p.amount)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <ul className="divide-y divide-border sm:hidden" data-testid="demo-payments-agenda">
            {[...new Set(pays.map((p) => p.date))].map((date) => (
              <li key={date} className="py-2.5">
                <div className={`mb-1 text-[13px] font-semibold ${date === clock.today ? "text-[#D03020]" : ""}`}>{shortDate(date)}</div>
                {pays.filter((p) => p.date === date).map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="truncate">{p.renter}</span>
                    <span className="shrink-0 font-semibold tabular-nums" style={{ color: DAY_TONE[p.status] }}>{demoMoney(p.amount)}</span>
                  </div>
                ))}
              </li>
            ))}
          </ul>
        </div>
      </Panel>
    </div>
  );
}

function Earnings({ clock }: { clock: DemoClock }) {
  const t = demoTotals(clock);
  const months = demoMonths(clock);
  const max = Math.max(...months.map((m) => m.revenue), 1);
  const byVehicle = demoByVehicle(clock).filter((r) => r.expected > 0);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiCard title="Revenue" value={demoMoney(t.collected)} icon={CircleDollarSign} tone="green" testId="demo-earn-revenue" />
        <KpiCard title="Expenses" value={demoMoney(t.expensesSoFar)} icon={Receipt} tone="red" testId="demo-earn-expenses" />
        <div className="min-w-0 rounded-xl border p-5" style={{ background: "#3AD35C", borderColor: "#3AD35C" }} data-testid="demo-earn-net">
          <div className="flex h-7 items-center justify-between text-[13px] font-semibold text-white">Actual Net<Wallet className="h-4 w-4" /></div>
          <div className="mt-1.5 whitespace-nowrap text-2xl font-bold tabular-nums tracking-tight text-white sm:text-[26px]">{demoMoney(t.actualNet)}</div>
        </div>
      </div>
      <Panel title="Last 6 Months" right={<div className="flex items-center gap-3 text-[12px] text-muted-foreground"><span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-[#4CD964]" />Net</span><span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-[#FF3B30]" />Expenses</span></div>}>
        <div className="flex h-56 items-end gap-3 px-4 pb-3 pt-6 sm:gap-6" data-testid="demo-earnings-chart">
          {months.map((m) => {
            const net = Math.max(0, m.revenue - m.expenses);
            return (
              <div key={m.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5" title={`Revenue ${demoMoney(m.revenue)}`}>
                <div className="w-full max-w-[56px] overflow-hidden rounded-md" style={{ height: `${(m.revenue / max) * 100}%` }}>
                  <div className="bg-[#4CD964]" style={{ height: `${m.revenue ? (net / m.revenue) * 100 : 0}%` }} />
                  <div className="bg-[#FF3B30]" style={{ height: `${m.revenue ? (Math.min(m.expenses, m.revenue) / m.revenue) * 100 : 0}%` }} />
                </div>
                <div className="text-[11px] text-muted-foreground">{m.label}</div>
              </div>
            );
          })}
        </div>
      </Panel>
      <Panel title="By Vehicle">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-[#FAFAFB]"><tr><th className={TH + " !text-left"}>Vehicle &amp; Renter</th><th className={TH}>Collected</th><th className={TH}>Expected</th></tr></thead>
            <tbody>
              {byVehicle.map((r) => (
                <tr key={r.vehicleId} className="border-t border-border">
                  <td className="px-3 py-2.5 align-top"><DemoVehicleCell v={vehicleOf(r.vehicleId)} rental={DEMO_RENTALS.find((x) => x.vehicleId === r.vehicleId)} clock={clock} /></td>
                  <td className={TD + " font-medium"}>{demoMoney(r.collected)}</td>
                  <td className={TD}>{demoMoney(r.expected)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

export function DemoWorkspace({ now }: { now?: Date }) {
  const clock = useMemo(() => demoClock(now ?? new Date()), [now]);
  const [section, setSection] = useState<Section>("overview");
  const current = SECTIONS.find((s) => s.id === section)!;
  return (
    <div className="flex min-h-screen bg-[#FAFAFB] text-foreground" data-testid="demo-workspace">
      <aside aria-label="Demo Navigation" className="hidden w-[220px] shrink-0 flex-col bg-[#141416] px-3 py-5 text-white md:flex">
        <div className="mb-6 flex items-center gap-2 px-2">
          <img src="/favicon.svg" alt="" width={28} height={28} className="h-7 w-7 rounded-md" />
          <span className="text-[15px] font-semibold">Real Rentals</span>
        </div>
        {SECTIONS.map((s) => (
          <button key={s.id} type="button" onClick={() => setSection(s.id)} aria-current={section === s.id ? "page" : undefined}
            className={`mb-1 flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[14px] ${section === s.id ? "bg-white/10 font-medium" : "text-white/70 hover:bg-white/5"}`}>
            <s.icon className="h-4 w-4" />{s.label}
          </button>
        ))}
      </aside>
      <main className="min-w-0 flex-1 px-4 pb-10 pt-4 md:px-8 md:pt-6">
        <div className="mb-4 flex items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{current.label}</h1>
          <span className="rounded-full bg-[#D03020] px-2.5 py-0.5 text-[12px] font-semibold text-white" data-testid="demo-badge">Demo</span>
        </div>
        <nav aria-label="Demo Sections" className="-mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 md:hidden">
          {SECTIONS.map((s) => (
            <button key={s.id} type="button" onClick={() => setSection(s.id)} aria-current={section === s.id ? "page" : undefined}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-[13px] ${section === s.id ? "border-[#141416] bg-[#141416] text-white" : "border-border bg-white"}`}>
              {s.label}
            </button>
          ))}
        </nav>
        {section === "overview" && <Overview clock={clock} />}
        {section === "bookings" && <Bookings clock={clock} />}
        {section === "vehicles" && <Vehicles clock={clock} />}
        {section === "payments" && <Payments clock={clock} />}
        {section === "earnings" && <Earnings clock={clock} />}
      </main>
    </div>
  );
}
