import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { fmtDate } from "@/lib/date-format";
import { addDays, formatPaidOn, paymentCreditNote, weekStart } from "@/lib/money-rules";
import { getWeekCalendar, type WeekCalendarResponse, type WeekRenter } from "@/lib/week-calendar.functions";
import { WEEK_ITEM_STATUS_LABEL, monthDay, weekdayShort, type WeekAppliedPayment, type WeekCollectedItem, type WeekDay, type WeekItemStatus } from "@/lib/week-calendar";
import { LinkedVehicleCell } from "../VehicleCell";
import { RenterAvatar } from "./RenterAvatar";

const usd = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });

const STATUS_TONE: Record<WeekItemStatus, string> = {
  paid: "bg-[rgba(22,163,74,0.08)] text-[#16A34A]",
  due: "bg-[#F0F0F2] text-[#55555E]",
  overdue: "bg-[rgba(208,48,32,0.08)] text-[#D03020]",
};

/** Flat solid chip. No gradient and no side border: the words carry the meaning. */
const NOTE_CHIP = "mt-0.5 inline-block rounded-md bg-[#F0F0F2] px-1.5 py-0.5 text-[10px] font-medium leading-tight text-[#3C3C43]";

function PaymentTiming({ paidDay, paidAt, daysFromDue, compact = false }: { paidDay: string; paidAt: string | null; daysFromDue: number | null; compact?: boolean }) {
  const note = paymentCreditNote(daysFromDue);
  return (
    <div data-testid="week-payment-timing">
      <div className={`${compact ? "text-[10px]" : "text-[11px]"} leading-snug text-[#55555E]`} data-testid="week-paid-on">{formatPaidOn({ paidDay, paidAt })}</div>
      {note ? <div className={NOTE_CHIP} data-testid="week-payment-note">{note}</div> : null}
    </div>
  );
}

/** Timings for dues listed on a day card: a clock, or a payment that was not made on the due day. */
function cardTimings(day: WeekDay): WeekAppliedPayment[] {
  const seen = new Set<string>();
  const out: WeekAppliedPayment[] = [];
  for (const item of day.scheduled) {
    for (const applied of item.applied) {
      if (applied.amount <= 0.004) continue;
      const key = applied.paymentId ?? `${item.key}:${applied.paidDay}:${applied.amount}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!applied.paidAt && (applied.daysFromDue == null || applied.daysFromDue === 0)) continue;
      out.push(applied);
    }
  }
  return out;
}

export type WeekCalendarState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; data: WeekCalendarResponse };

type Renderers = {
  /** Vehicle cell for a rental's vehicle id (default: the shared LinkedVehicleCell). */
  renderVehicle?: (vehicleId: string | null) => ReactNode;
  /** Renter name linking to their profile (default: router Link to the driver profile). */
  renderRenter?: (renter: WeekRenter) => ReactNode;
};

/**
 * Accounting > Revenue > This Week (Dolmar t899u). Seven day tiles (Sunday..Saturday ET,
 * the business week Payments uses) with Projected, Collected and renters per day. A tile
 * opens the day: who pays, the vehicle, charge, amount, status, Autopay or Manual.
 * Numbers from getWeekCalendar (week-calendar.ts), the Payments card rules.
 */
export function WeekCalendarPanel({ refreshKey }: { refreshKey?: unknown }) {
  const load = useServerFn(getWeekCalendar);
  const [day, setDay] = useState<string | null>(null);
  const [state, setState] = useState<WeekCalendarState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    load({ data: day ? { day } : {} })
      .then((data) => { if (live) setState({ status: "ready", data: data as WeekCalendarResponse }); })
      .catch(() => { if (live) setState({ status: "error" }); });
    return () => { live = false; };
  }, [load, day, attempt, refreshKey]);
  const from = state.status === "ready" ? state.data.calendar.from : day ? weekStart(day) : null;
  const step = useCallback((weeks: number) => {
    if (!from) return;
    setDay(addDays(from, weeks * 7));
  }, [from]);
  return (
    <WeekCalendarView
      state={state}
      onPrev={() => step(-1)}
      onNext={() => step(1)}
      onThisWeek={() => setDay(null)}
      onRetry={() => setAttempt((a) => a + 1)}
    />
  );
}

export function WeekCalendarView({
  state,
  onPrev,
  onNext,
  onThisWeek,
  onRetry,
  initialOpenDay = null,
  renderVehicle = (vehicleId) => <LinkedVehicleCell vehicleId={vehicleId} size="sm" />,
  renderRenter = defaultRenter,
}: {
  state: WeekCalendarState;
  onPrev: () => void;
  onNext: () => void;
  onThisWeek: () => void;
  onRetry: () => void;
  initialOpenDay?: string | null;
} & Renderers) {
  const [openDay, setOpenDay] = useState<string | null>(initialOpenDay);
  const ready = state.status === "ready" ? state.data : null;
  const cal = ready?.calendar ?? null;
  const open = cal?.days.find((d) => d.date === openDay) ?? null;
  const navBtn = "inline-flex h-8 items-center gap-1 rounded-full border border-[#EDEDF0] bg-white px-3 text-[12px] font-medium text-[#111114] hover:border-[#C8C8CE] disabled:opacity-50";
  return (
    <section className="rounded-xl border border-[#EDEDF0] bg-white px-4 py-4 sm:px-5" data-testid="week-calendar" aria-label="This Week">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-[#111114]">This Week</h3>
          <div className="text-[12px] text-[#55555E]" data-testid="week-calendar-range">
            {cal ? `${fmtDate(cal.from)} to ${fmtDate(cal.through)}` : "Sunday To Saturday"}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1.5" data-testid="week-calendar-nav">
          <button type="button" className={navBtn} onClick={onPrev} disabled={!cal} aria-label="Prev Week" data-testid="week-calendar-prev">
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" /> Prev Week
          </button>
          <button type="button" className={`${navBtn} ${cal?.isCurrentWeek ? "border-[#D03020] text-[#D03020]" : ""}`} onClick={onThisWeek} aria-pressed={!!cal?.isCurrentWeek} data-testid="week-calendar-this">
            This Week
          </button>
          <button type="button" className={navBtn} onClick={onNext} disabled={!cal} aria-label="Next Week" data-testid="week-calendar-next">
            Next Week <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {state.status === "error" ? (
        <div className="mt-4 rounded-xl border border-[#EDEDF0] px-4 py-6 text-center" data-testid="week-calendar-error">
          <div className="text-[15px] font-medium text-[#55555E]">Could Not Load</div>
          <button type="button" onClick={onRetry} className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-[#D03020] hover:underline" data-testid="week-calendar-retry">
            <RefreshCw className="h-3 w-3" aria-hidden="true" /> Retry
          </button>
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="week-calendar-totals">
            {([
              ["Projected", cal?.totals.projected, "", cal ? `${cal.totals.renters} ${cal.totals.renters === 1 ? "Renter" : "Renters"}` : ""],
              ["Collected", cal?.totals.collected, "text-[#16A34A]", "Money In"],
              ["Remaining", cal?.totals.remaining, cal && cal.totals.remaining > 0 ? "text-[#D03020]" : "", "Not Paid Yet"],
            ] as const).map(([label, value, tone, hint]) => (
              <div key={label} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-xl bg-[#FAFAFB] px-3 py-2 sm:block" data-testid={`week-total-${label.toLowerCase()}`}>
                <div className="text-[11px] font-medium text-[#55555E]">{label}</div>
                {cal ? (
                  <div className={`truncate text-[18px] font-semibold tabular-nums ${tone}`}>{usd(value ?? 0)}</div>
                ) : (
                  <div aria-busy="true" className="mt-1 h-6 w-20 animate-pulse rounded-md bg-[#F0F0F2]" />
                )}
                {cal && hint ? <div className="hidden text-[11px] text-[#8A8A93] sm:block">{hint}</div> : null}
                {label === "Collected" && cal && Math.round(cal.totals.cashReceived * 100) !== Math.round((value ?? 0) * 100) ? (
                  <div className="w-full text-[11px] leading-snug text-[#8A8A93]" data-testid="week-cash-received">Cash Received This Week {usd(cal.totals.cashReceived)}</div>
                ) : null}
              </div>
            ))}
          </div>
          <div className="-mx-4 mt-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0" data-testid="week-calendar-scroll">
            <div className="grid min-w-[880px] grid-cols-7 gap-2 lg:min-w-0" data-testid="week-calendar-days">
              {cal
                ? cal.days.map((d) => <DayTile key={d.date} day={d} onOpen={() => setOpenDay(d.date)} />)
                : Array.from({ length: 7 }, (_, i) => (
                  <div key={i} className="rounded-xl border border-[#EDEDF0] px-3 py-3" aria-busy="true" data-testid="week-day-loading">
                    <div className="h-3 w-12 animate-pulse rounded bg-[#F0F0F2]" />
                    <div className="mt-3 h-5 w-16 animate-pulse rounded bg-[#F0F0F2]" />
                    <div className="mt-2 h-3 w-14 animate-pulse rounded bg-[#F0F0F2]" />
                  </div>
                ))}
            </div>
          </div>
          {!cal ? <div className="mt-2 text-[12px] text-[#8A8A93]">Loading</div> : null}
        </>
      )}

      <Sheet open={!!open} onOpenChange={(v) => { if (!v) setOpenDay(null); }}>
        <SheetContent side="right" className="flex w-full flex-col bg-white p-0 sm:max-w-[640px]" data-testid="week-day-drawer">
          {open && ready ? <DayDrawer day={open} rentals={ready.rentals} payers={ready.payers ?? {}} renderVehicle={renderVehicle} renderRenter={renderRenter} /> : null}
        </SheetContent>
      </Sheet>
    </section>
  );
}

function DayTile({ day, onOpen }: { day: WeekDay; onOpen: () => void }) {
  const border = day.isToday ? "border-[#D03020] ring-1 ring-[#D03020]" : "border-[#EDEDF0] hover:border-[#C8C8CE]";
  const label = `${weekdayShort(day.date)} ${fmtDate(day.date)}`;
  const timings = cardTimings(day);
  const collectedLine = day.collected > 0 || day.isPast || day.isToday ? `${usd(day.collected)} of ${usd(day.projected)}` : "Upcoming";
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex min-w-0 flex-col rounded-xl border bg-white px-3 py-2.5 text-left transition-colors ${border}`}
      aria-label={`${label}: Projected ${usd(day.projected)}, Collected ${usd(day.collected)}`}
      data-testid={`week-day-${day.date}`}
      data-today={day.isToday ? "true" : undefined}
    >
      <div className="flex items-baseline justify-between gap-1">
        <span className={`whitespace-nowrap text-[11px] font-semibold ${day.isToday ? "text-[#D03020]" : "text-[#55555E]"}`}>{day.isToday ? "Today" : weekdayShort(day.date)}</span>
        <span className="whitespace-nowrap text-[11px] text-[#8A8A93]">{monthDay(day.date)}</span>
      </div>
      <div className="mt-1.5 truncate text-[16px] font-semibold tabular-nums text-[#111114]" data-testid="week-day-projected">{usd(day.projected)}</div>
      <div className="text-[10px] text-[#8A8A93]">Projected</div>
      <div className={`mt-1 break-words text-[12px] font-medium leading-tight tabular-nums ${day.collected > 0 ? "text-[#16A34A]" : "text-[#55555E]"}`} data-testid="week-day-collected">
        {collectedLine}
      </div>
      <div className="mt-0.5 text-[11px] text-[#55555E]" data-testid="week-day-renters">
        {day.renters} {day.renters === 1 ? "Renter" : "Renters"}
      </div>
      {timings.length > 0 ? (
        <div className="mt-1.5 space-y-1" data-testid="week-day-paid-notes">
          {timings.map((applied) => (
            <PaymentTiming key={applied.paymentId ?? `${applied.paidDay}:${applied.amount}`} paidDay={applied.paidDay} paidAt={applied.paidAt} daysFromDue={applied.daysFromDue} compact />
          ))}
        </div>
      ) : null}
    </button>
  );
}

function defaultRenter(r: WeekRenter): ReactNode {
  if (!r.applicationId) return <span className="truncate font-medium">{r.name}</span>;
  return (
    <Link to="/admin" search={{ tab: "drivers", id: r.applicationId } as never} className="truncate font-medium underline decoration-[#A3A3AB] underline-offset-4 hover:decoration-[#111114]">
      {r.name}
    </Link>
  );
}

function AppliedTimings({ applied }: { applied: WeekAppliedPayment[] }) {
  const rows = applied.filter((a) => a.amount > 0.004);
  if (rows.length === 0) return null;
  return (
    <div className="space-y-1">
      {rows.map((a) => (
        <PaymentTiming key={a.paymentId ?? `${a.paidDay}:${a.amount}`} paidDay={a.paidDay} paidAt={a.paidAt} daysFromDue={a.daysFromDue} />
      ))}
    </div>
  );
}

function ReceivedTiming({ item }: { item: WeekCollectedItem }) {
  if (item.amount <= 0.004) return null;
  return <PaymentTiming paidDay={item.paidDay} paidAt={item.paidAt} daysFromDue={item.daysFromDue} />;
}

function DayDrawer({ day, rentals, payers, renderVehicle, renderRenter }: { day: WeekDay; rentals: Record<string, WeekRenter>; payers: Record<string, WeekRenter> } & Required<Renderers>) {
  const who = (rentalId: string | null, driverId?: string | null) =>
    (rentalId && rentals[rentalId]) || (driverId && payers[driverId]) || { name: "Renter", applicationId: null, vehicleId: null };
  const th = "px-3 py-2 text-left text-[11px] font-semibold text-[#55555E]";
  const td = "px-3 py-2 align-middle text-[13px]";
  return (
    <>
      <SheetHeader className="border-b border-[#EDEDF0] px-5 py-4 text-left">
        <SheetTitle className="text-[16px]">{weekdayShort(day.date)}, {fmtDate(day.date)}</SheetTitle>
        <div className="text-[12px] text-[#55555E]">
          Projected {usd(day.projected)} · Collected {usd(day.collected)} · {day.renters} {day.renters === 1 ? "Renter" : "Renters"}
        </div>
      </SheetHeader>
      <div className="flex-1 overflow-y-auto px-5 py-4">
        <h4 className="text-[13px] font-semibold text-[#111114]">Scheduled</h4>
        {day.scheduled.length === 0 ? (
          <p className="mt-1 text-[12px] text-[#8A8A93]" data-testid="week-day-empty">Nothing Scheduled</p>
        ) : (
          <>
          <ul className="mt-2 divide-y divide-[#EDEDF0] rounded-xl border border-[#EDEDF0] sm:hidden" data-testid="week-day-cards">
            {day.scheduled.map((s) => {
              const r = who(s.rentalId);
              return (
                <li key={s.key} className="space-y-1.5 px-3 py-2.5 text-[13px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex min-w-0 items-center gap-2"><RenterAvatar name={r.name} />{renderRenter(r)}</span>
                    <span className="font-semibold tabular-nums">{usd(s.amount)}</span>
                  </div>
                  {renderVehicle(r.vehicleId)}
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#55555E]">
                    <span>{s.label}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_TONE[s.status]}`}>{WEEK_ITEM_STATUS_LABEL[s.status]}</span>
                    <span>{s.autopay ? "Autopay" : "Manual"}</span>
                  </div>
                  <AppliedTimings applied={s.applied} />
                </li>
              );
            })}
            <li className="flex items-center justify-between bg-[#FAFAFB] px-3 py-2 text-[13px] font-semibold"><span>Day Total</span><span className="tabular-nums">{usd(day.projected)}</span></li>
          </ul>
          <div className="mt-2 hidden overflow-x-auto rounded-xl border border-[#EDEDF0] sm:block">
            <table className="w-full min-w-[520px]" data-testid="week-day-rows">
              <thead className="bg-[#FAFAFB]">
                <tr><th className={th}>Renter</th><th className={th}>Vehicle</th><th className={th}>Charge</th><th className={`${th} text-right`}>Amount</th><th className={th}>Status</th><th className={th}>Pays By</th><th className={th}>Paid On</th></tr>
              </thead>
              <tbody>
                {day.scheduled.map((s) => {
                  const r = who(s.rentalId);
                  return (
                    <tr key={s.key} className="border-t border-[#EDEDF0]" data-testid="week-day-row">
                      <td className={td}><span className="inline-flex min-w-0 items-center gap-2"><RenterAvatar name={r.name} />{renderRenter(r)}</span></td>
                      <td className={td}>{renderVehicle(r.vehicleId)}</td>
                      <td className={td}>{s.label}</td>
                      <td className={`${td} text-right font-medium tabular-nums`}>{usd(s.amount)}</td>
                      <td className={td}><span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_TONE[s.status]}`} data-testid="week-day-status">{WEEK_ITEM_STATUS_LABEL[s.status]}</span></td>
                      <td className={`${td} text-[12px] text-[#55555E]`}>{s.autopay ? "Autopay" : "Manual"}</td>
                      <td className={td}><AppliedTimings applied={s.applied} /></td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#EDEDF0] bg-[#FAFAFB]">
                  <td className={`${td} font-semibold`} colSpan={3}>Day Total</td>
                  <td className={`${td} text-right font-semibold tabular-nums`} data-testid="week-day-total">{usd(day.projected)}</td>
                  <td className={td} colSpan={3} />
                </tr>
              </tfoot>
            </table>
          </div>
          </>
        )}

        <h4 className="mt-5 text-[13px] font-semibold text-[#111114]">Received</h4>
        {day.received.length === 0 ? (
          <p className="mt-1 text-[12px] text-[#8A8A93]">{day.isPast || day.isToday ? "Nothing Received" : "Not Yet"}</p>
        ) : (
          <>
          <ul className="mt-2 divide-y divide-[#EDEDF0] rounded-xl border border-[#EDEDF0] sm:hidden">
            {day.received.map((c) => {
              const r = who(c.rentalId, c.driverId);
              return (
                <li key={c.key} className="space-y-1.5 px-3 py-2.5 text-[13px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex min-w-0 items-center gap-2"><RenterAvatar name={r.name} />{renderRenter(r)}</span>
                    <span className="font-semibold tabular-nums text-[#16A34A]">{usd(c.amount)}</span>
                  </div>
                  {renderVehicle(r.vehicleId)}
                  <div className="text-[12px] text-[#55555E]">{c.label}</div>
                  <ReceivedTiming item={c} />
                </li>
              );
            })}
            <li className="flex items-center justify-between bg-[#FAFAFB] px-3 py-2 text-[13px] font-semibold"><span>Collected</span><span className="tabular-nums">{usd(day.collected)}</span></li>
          </ul>
          <div className="mt-2 hidden overflow-x-auto rounded-xl border border-[#EDEDF0] sm:block">
            <table className="w-full min-w-[420px]" data-testid="week-day-received">
              <thead className="bg-[#FAFAFB]">
                <tr><th className={th}>Renter</th><th className={th}>Vehicle</th><th className={th}>Charge</th><th className={th}>Paid On</th><th className={`${th} text-right`}>Amount</th></tr>
              </thead>
              <tbody>
                {day.received.map((c) => {
                  const r = who(c.rentalId, c.driverId);
                  return (
                    <tr key={c.key} className="border-t border-[#EDEDF0]">
                      <td className={td}><span className="inline-flex min-w-0 items-center gap-2"><RenterAvatar name={r.name} />{renderRenter(r)}</span></td>
                      <td className={td}>{renderVehicle(r.vehicleId)}</td>
                      <td className={td}>{c.label}</td>
                      <td className={td}><ReceivedTiming item={c} /></td>
                      <td className={`${td} text-right font-medium tabular-nums text-[#16A34A]`}>{usd(c.amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#EDEDF0] bg-[#FAFAFB]">
                  <td className={`${td} font-semibold`} colSpan={4}>Collected</td>
                  <td className={`${td} text-right font-semibold tabular-nums`} data-testid="week-day-collected-total">{usd(day.collected)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          </>
        )}
      </div>
    </>
  );
}
