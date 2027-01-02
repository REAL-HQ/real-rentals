import { DateNav } from "@/components/admin/DateNav";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown, ChevronLeft, ChevronRight, Plus, RefreshCw, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fmtDate } from "@/lib/date-format";
import { formatPaidOn, paymentCreditNote } from "@/lib/money-rules";
import { useEasternDay } from "@/hooks/use-eastern-day";
import { getWeekCalendar, getWeekProjectedNet, type WeekCalendarResponse, type WeekRenter } from "@/lib/week-calendar.functions";
import {
  MONTH_DAY_ROW_CAP,
  WEEK_DAY_ROW_CAP,
  WEEK_ITEM_STATUS_LABEL,
  capDayCalendarRows,
  compactCalendarMoney,
  dayCalendarRows,
  dayCashBadges,
  monthDay,
  monthWeekTotals,
  morePaymentsLabel,
  periodProgress,
  createPeriodRefresh,
  PERIOD_REFRESH_GAP_MS,
  revenuePeriodTitle,
  revenueMonthJumpAnchor,
  revenueMonthOf,
  revenueRange,
  shiftRevenueAnchor,
  weekdayShort,
  type DayCalendarRow,
  type MonthWeekTotal,
  type RevenueSpan,
  type WeekAppliedPayment,
  type WeekCollectedItem,
  type WeekDay,
  type WeekItemStatus,
} from "@/lib/week-calendar";
import type { MonthWeekProjectedNet, WeekProjectedNet } from "@/lib/week-projected-net";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { useTableSort } from "@/lib/use-table-sort";
import { SortableColumnHeader } from "../SortableColumnHeader";
import { LinkedVehicleCell } from "../VehicleCell";
import { RenterAvatar } from "./RenterAvatar";
import { STATUS_TEXT, STATUS_TINT } from "@/lib/status-colors";
import { COLLECTION_FILL, CollectionProgressBar } from "../CollectionProgressBar";
import { passThroughLine } from "../PaymentsCashflowCard";

const usd = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });

const STATUS_TONE: Record<WeekItemStatus, { backgroundColor: string; color: string }> = {
  paid: { backgroundColor: STATUS_TINT.green, color: STATUS_TEXT.green },
  due: { backgroundColor: "#FEF9C3", color: "#A16207" },
  overdue: { backgroundColor: STATUS_TINT.orange, color: STATUS_TEXT.orange },
};

/** Flat solid chip. No gradient and no side border: the words carry the meaning. */
const NOTE_CHIP = "mt-0.5 inline-block rounded-md bg-[#F0F0F2] px-1.5 py-0.5 text-[10px] font-medium leading-tight text-[#3C3C43]";

function earliestPaidDay(applied: { paidDay: string }[]): string | null {
  let best: string | null = null;
  for (const item of applied) {
    if (!item.paidDay) continue;
    if (!best || item.paidDay < best) best = item.paidDay;
  }
  return best;
}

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
 * White sheet inset below a dark backdrop band. Desktop keeps 12px side and
 * bottom margins and a 48px band; mobile is a full-bleed sheet under a 44px
 * band. The built-in Dialog close stays inside the sheet, so it is hidden.
 */
export const WEEK_DAY_MODAL_CLASS =
  "left-0 right-0 top-11 bottom-0 flex h-auto w-auto max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-visible rounded-none border-0 bg-white p-0 shadow-none sm:bottom-3 sm:left-3 sm:right-3 sm:top-12 sm:rounded-[12px] sm:shadow-xl [&>button.top-4]:hidden";

const PERIODS: readonly { id: RevenueSpan; label: string }[] = [
  { id: "month", label: "Month" },
  { id: "week", label: "Week" },
  { id: "day", label: "Day" },
];

/** Flat solid Month | Week | Day. No gradient and no side border. */
function PeriodSwitch({ span, onChange }: { span: RevenueSpan; onChange: (span: RevenueSpan) => void }) {
  return (
    <div role="tablist" aria-label="Period" data-testid="revenue-period" className="inline-flex h-8 items-center rounded-lg bg-[#F0F0F2] p-0.5">
      {PERIODS.map((item) => {
        const selected = span === item.id;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={selected}
            data-testid={`revenue-period-${item.id}`}
            onClick={() => onChange(item.id)}
            className={`h-7 rounded-md px-3 text-[12px] font-medium ${selected ? "bg-[#111114] text-white" : "bg-transparent text-[#3C3C43] hover:bg-white"}`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/**
 * The calendar's date label as a button. Opens a compact month/year popover:
 * a year row with arrows, then a 4 by 3 grid of months. Picking a month jumps
 * the calendar there in the active mode (see revenueMonthJumpAnchor).
 */
function MonthJumpPicker({
  label,
  viewedDay,
  today,
  onJump,
}: {
  label: string;
  /** A day inside the period on screen. */
  viewedDay: string;
  today: string;
  onJump: (day: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const viewed = revenueMonthOf(viewedDay);
  const current = today ? revenueMonthOf(today) : null;
  const [year, setYear] = useState(viewed.year);
  useEffect(() => {
    if (open) setYear(viewed.year);
  }, [open, viewed.year]);
  const yearBtn = "inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#EDEDF0] bg-white text-[#111114] hover:border-[#C8C8CE]";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[13px] font-semibold text-[#111114] hover:bg-[#F0F0F2] data-[state=open]:bg-[#F0F0F2]"
          aria-label={`Choose Month, ${label}`}
          data-testid="week-calendar-range"
        >
          {label}
          <ChevronDown className="h-3.5 w-3.5 text-[#55555E]" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[248px] rounded-xl border-[#EDEDF0] p-3" data-testid="week-calendar-month-picker">
        <div className="flex items-center justify-between" data-testid="month-picker-year-row">
          <button type="button" className={yearBtn} onClick={() => setYear((y) => y - 1)} aria-label="Prev Year" data-testid="month-picker-prev-year">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="text-[13px] font-semibold tabular-nums text-[#111114]" data-testid="month-picker-year" aria-live="polite">{year}</div>
          <button type="button" className={yearBtn} onClick={() => setYear((y) => y + 1)} aria-label="Next Year" data-testid="month-picker-next-year">
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1" role="group" aria-label="Month">
          {MONTHS_SHORT.map((name, i) => {
            const month = i + 1;
            const isViewed = year === viewed.year && month === viewed.month;
            const isCurrent = !!current && year === current.year && month === current.month;
            return (
              <button
                key={name}
                type="button"
                aria-pressed={isViewed}
                aria-current={isCurrent ? "date" : undefined}
                data-testid={`month-picker-${name.toLowerCase()}`}
                data-viewed={isViewed ? "true" : undefined}
                data-current={isCurrent ? "true" : undefined}
                onClick={() => {
                  onJump(revenueMonthJumpAnchor(year, month));
                  setOpen(false);
                }}
                className={`relative inline-flex h-8 items-center justify-center rounded-md text-[12px] font-medium ${
                  isViewed
                    ? "bg-[#111114] text-white"
                    : isCurrent
                      ? "bg-white text-[#D03020] ring-1 ring-inset ring-[#D03020] hover:bg-[#FFF8F7]"
                      : "bg-white text-[#3C3C43] hover:bg-[#F0F0F2]"
                }`}
              >
                {name}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Accounting > Revenue period strip. Week is seven day tiles (Sunday..Saturday ET).
 * Month is that month's calendar. Day is one day's totals plus the scheduled and
 * received lists. A week or month cell opens the day: who pays, the vehicle,
 * charge, amount, status, Autopay or Manual, in a wide dialog. Numbers from getWeekCalendar.
 */
export function WeekCalendarPanel({
  refreshKey,
  span = "week",
  onSpanChange,
  previewData,
  onOpenPayment,
  onAddPayment,
  onAnchorChange,
  jumpMonth,
}: {
  refreshKey?: unknown;
  span?: RevenueSpan;
  onSpanChange?: (span: RevenueSpan) => void;
  previewData?: WeekCalendarResponse;
  onOpenPayment?: (paymentId: string | null, rentalId?: string | null) => void;
  onAddPayment?: (date: string) => void;
  /** Fires when the selected calendar day changes, including +N More. */
  onAnchorChange?: (day: string | null) => void;
  jumpMonth?: string | null;
}) {
  const load = useServerFn(getWeekCalendar);
  const loadProjectedNet = useServerFn(getWeekProjectedNet);
  const today = useEasternDay();
  const [day, setDay] = useState<string | null>(null);
  const [state, setState] = useState<WeekCalendarState>(previewData ? { status: "ready", data: previewData } : { status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (jumpMonth && /^\d{4}-\d{2}$/.test(jumpMonth)) setDay(`${jumpMonth}-01`);
  }, [jumpMonth]);
  useEffect(() => {
    onAnchorChange?.(day);
  }, [day, onAnchorChange]);
  useEffect(() => {
    if (previewData) {
      setState({ status: "ready", data: previewData });
      return;
    }
    let live = true;
    let ticket = 0;
    let applied = 0;
    const refresh = createPeriodRefresh({
      gapMs: PERIOD_REFRESH_GAP_MS,
      visible: () => document.visibilityState !== "hidden",
      onLoad: (background) => {
        const mine = ++ticket;
        // A period change replaces the numbers. A focus refetch keeps them until the new read lands.
        if (!background) setState({ status: "loading" });
        // Month: the cells show as soon as the calendar rows arrive. The week Projected Net strips (P&L and
        // outlook reads behind them) are read in parallel and filled in when they land (Dolmar t1527u).
        const month = span === "month";
        let projected: { value: WeekCalendarResponse["weekProjectedNet"] } | null = null;
        let calendarIn = false;
        if (month) {
          loadProjectedNet({ data: { month: (day ?? today).slice(0, 7) } })
            .catch(() => null)
            .then((value) => {
              projected = { value: (value ?? null) as WeekCalendarResponse["weekProjectedNet"] };
              if (!live || !calendarIn || mine !== applied) return;
              setState((prev) => (prev.status === "ready" ? { status: "ready", data: { ...prev.data, weekProjectedNet: projected!.value } } : prev));
            });
        }
        load({ data: { ...(day ? { day } : {}), span, ...(month ? { projectedNet: false } : {}) } })
          .then((data) => {
            if (!live || mine < applied) return;
            applied = mine;
            calendarIn = true;
            const next = data as WeekCalendarResponse;
            if (!month) { setState({ status: "ready", data: next }); return; }
            // A background refresh keeps the strips on screen until the new ones land.
            setState((prev) => ({
              status: "ready",
              data: { ...next, weekProjectedNet: projected ? projected.value : background && prev.status === "ready" ? prev.data.weekProjectedNet ?? null : null },
            }));
          })
          .catch(() => {
            if (!live || mine !== ticket) return;
            if (!background) setState({ status: "error" });
            else setState((prev) => (prev.status === "ready" ? prev : { status: "error" }));
          });
      },
    });
    refresh.start();
    const onFocus = () => refresh.poke();
    const onVisible = () => { if (document.visibilityState !== "hidden") refresh.poke(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, day, span, attempt, refreshKey, previewData]);
  const anchor = day ?? (state.status === "ready" ? state.data.calendar.today : today);
  const step = useCallback((direction: -1 | 1) => {
    setDay(shiftRevenueAnchor(span, anchor, direction));
  }, [anchor, span]);
  return (
    <WeekCalendarView
      state={state}
      span={span}
      anchor={day}
      today={state.status === "ready" ? state.data.calendar.today : today}
      onSpan={onSpanChange ?? (() => {})}
      onPrev={() => step(-1)}
      onNext={() => step(1)}
      onThisWeek={() => setDay(null)}
      onJump={(next) => setDay(next)}
      onRetry={() => setAttempt((a) => a + 1)}
      onOpenPayment={onOpenPayment}
      onAddPayment={onAddPayment}
      onOpenDayView={(date) => {
        setDay(date);
        onSpanChange?.("day");
      }}
    />
  );
}

export function WeekCalendarView({
  state,
  span = "week",
  anchor = null,
  today = "",
  onSpan,
  onPrev,
  onNext,
  onThisWeek,
  onJump,
  onRetry,
  initialOpenDay = null,
  renderVehicle = (vehicleId) => <LinkedVehicleCell vehicleId={vehicleId} size="sm" />,
  renderRenter = defaultRenter,
  onOpenPayment,
  onAddPayment,
  onOpenDayView,
}: {
  state: WeekCalendarState;
  span?: RevenueSpan;
  /** Null means the period that contains today. */
  anchor?: string | null;
  today?: string;
  onSpan?: (span: RevenueSpan) => void;
  onPrev: () => void;
  onNext: () => void;
  onThisWeek: () => void;
  /** Month/year popover: move to this anchor day (the 1st of the picked month). */
  onJump?: (day: string) => void;
  onRetry: () => void;
  initialOpenDay?: string | null;
  onOpenPayment?: (paymentId: string | null, rentalId?: string | null) => void;
  onAddPayment?: (date: string) => void;
  /** +N More: switch to Day view for that date so every name shows. */
  onOpenDayView?: (date: string) => void;
} & Renderers) {
  const [openDay, setOpenDay] = useState<string | null>(initialOpenDay);
  const ready = state.status === "ready" ? state.data : null;
  const loaded = ready?.calendar ?? null;
  const focus = anchor ?? today;
  const predicted = focus ? revenueRange(span, focus) : null;
  // A span or day change renders once before the new read returns. Ignore a calendar for a different range.
  const cal = loaded && predicted && loaded.from === predicted.from && loaded.through === predicted.through ? loaded : null;
  const open = span === "day" ? null : cal?.days.find((d) => d.date === openDay) ?? null;
  const from = cal?.from ?? predicted?.from ?? "";
  const through = cal?.through ?? predicted?.through ?? "";
  const title = revenuePeriodTitle(span, from);
  const current = cal ? cal.isCurrentWeek : anchor == null;
  const navBtn = "inline-flex h-8 items-center gap-1 rounded-full border border-[#EDEDF0] bg-white px-3 text-[12px] font-medium text-[#111114] hover:border-[#C8C8CE] disabled:opacity-50";
  const dayDetail = span === "day" ? cal?.days[0] ?? null : null;
  const rangeLabel = from && through ? (from === through ? fmtDate(from) : `${monthDay(from)} – ${fmtDate(through)}`) : "";
  const progress = cal ? periodProgress(cal.totals.projected, cal.totals.collected) : { remaining: 0, pct: 0 };
  const remainingOverdue = !!cal?.days.some((day) => day.remaining > 0.004 && day.scheduled.some((item) => item.status === "overdue"));
  const who = (rentalId: string | null, driverId?: string | null) =>
    (rentalId && ready?.rentals[rentalId]) || (driverId && ready?.payers?.[driverId]) || { name: "Renter", applicationId: null, vehicleId: null };
  return (
    <section className="rounded-xl border border-[#EDEDF0] bg-white px-4 py-4 sm:px-5" data-testid="week-calendar" data-span={span} aria-label={title}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5" data-testid="week-calendar-nav">
          {onJump && focus ? (
            <DateNav
              testId="week-calendar"
              label={<span data-testid="week-calendar-range">{rangeLabel}</span>}
              viewedDay={focus}
              today={today}
              onJump={onJump}
              onPrev={onPrev}
              onNext={onNext}
              onToday={onThisWeek}
              todayActive={current}
              prevLabel="Prev"
              nextLabel="Next"
            />
          ) : (
            <>
              <button type="button" className={navBtn} onClick={onPrev} disabled={!cal} aria-label="Prev" data-testid="week-calendar-prev">
                ‹ Prev
              </button>
              <div className="px-1 text-[13px] font-semibold text-[#111114]" data-testid="week-calendar-range">{rangeLabel}</div>
              <button type="button" className={navBtn} onClick={onNext} disabled={!cal} aria-label="Next" data-testid="week-calendar-next">
                Next ›
              </button>
              <button type="button" className={`${navBtn} ${current ? "border-[#D03020] text-[#D03020]" : ""}`} onClick={onThisWeek} aria-pressed={current} data-testid="week-calendar-this">
                Today
              </button>
            </>
          )}
        </div>
        <div className="ml-auto">
          <PeriodSwitch span={span} onChange={onSpan ?? (() => {})} />
        </div>
      </div>

      {state.status === "error" && !cal ? (
        <div className="mt-4 rounded-xl border border-[#EDEDF0] px-4 py-6 text-center" data-testid="week-calendar-error">
          <div className="text-[15px] font-medium text-[#55555E]">Could Not Load</div>
          <button type="button" onClick={onRetry} className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-[#D03020] hover:underline" data-testid="week-calendar-retry">
            <RefreshCw className="h-3 w-3" aria-hidden="true" /> Retry
          </button>
        </div>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#FAFAFB] px-3 py-2" data-testid="week-calendar-totals">
            <div className={"flex min-w-0 flex-1 flex-wrap " + (cal && passThroughLine(cal.totals.collectedPassThrough) ? "items-start" : "items-center") + " gap-x-4 gap-y-1 text-[12px]"}>
              <span data-testid="week-total-projected">Projected <strong className="tabular-nums whitespace-nowrap" style={{ color: "#A16207" }}>{cal ? usd(cal.totals.projected) : "–"}</strong></span>
              <span data-testid="week-total-collected" className="inline-flex flex-col items-start">
                <span>Collected <strong className="tabular-nums whitespace-nowrap" style={{ color: STATUS_TEXT.green }}>{cal ? usd(cal.totals.collected) : "–"}</strong></span>
                {cal && passThroughLine(cal.totals.collectedPassThrough) ? (
                  <span className="whitespace-nowrap text-[11px] font-medium tabular-nums text-[#55555E]" data-testid="week-total-collected-passthrough">{passThroughLine(cal.totals.collectedPassThrough)}</span>
                ) : null}
              </span>
              <span data-testid="week-total-remaining">Remaining <strong className="tabular-nums whitespace-nowrap" style={{ color: remainingOverdue ? "#D70015" : "#111114" }}>{cal ? usd(cal.totals.remaining) : "–"}</strong></span>
              <span className="inline-flex min-w-[120px] items-center gap-2">
                <CollectionProgressBar pct={progress.pct} className="h-2.5 w-24" testId="payments-collection-progress" />
                <span className="tabular-nums text-[#55555E]">{cal ? `${progress.pct}%` : ""}</span>
              </span>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-[#8A8A93]">
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: COLLECTION_FILL }} data-testid="payments-collected-legend-dot" /> Collected</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#EAB308]" /> Upcoming</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#DC2626]" /> Overdue</span>
            </div>
          </div>
          {span === "day" ? (
            dayDetail && ready ? (
              <div className="mt-4" data-testid="revenue-day-detail">
                <DayDetail day={dayDetail} rentals={ready.rentals} payers={ready.payers ?? {}} renderVehicle={renderVehicle} renderRenter={renderRenter} />
              </div>
            ) : <div className="mt-2 text-[12px] text-[#8A8A93]">Loading</div>
          ) : span === "month" ? (
            <MonthGrid days={cal?.days ?? null} projected={cal ? ready?.weekProjectedNet ?? null : null} who={who} onOpenPayment={onOpenPayment} onAddPayment={onAddPayment} onOpenDayView={onOpenDayView} />
          ) : (
            <div className="-mx-4 mt-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0" data-testid="week-calendar-scroll">
              <div className="grid min-w-[880px] grid-cols-7 items-stretch lg:min-w-0" data-testid="week-calendar-days">
                {cal
                  ? cal.days.map((d, i) => <DayTile key={d.date} day={d} who={who} edge={i === 0 ? "start" : i === 6 ? "end" : null} onOpenPayment={onOpenPayment} onAddPayment={onAddPayment} onOpenDayView={onOpenDayView} />)
                  : Array.from({ length: 7 }, (_, i) => (
                    <div key={i} className="border border-[#EDEDF0] px-3 py-3" aria-busy="true" data-testid="week-day-loading">
                      <div className="h-3 w-12 animate-pulse rounded bg-[#F0F0F2]" />
                      <div className="mt-3 h-5 w-16 animate-pulse rounded bg-[#F0F0F2]" />
                      <div className="mt-2 h-3 w-14 animate-pulse rounded bg-[#F0F0F2]" />
                    </div>
                  ))}
              </div>
            </div>
          )}
          {span === "week" && !cal ? <div className="mt-2 text-[12px] text-[#8A8A93]">Loading</div> : null}
        </>
      )}

      <Dialog open={!!open} onOpenChange={(v) => { if (!v) setOpenDay(null); }}>
        <DialogContent
          data-testid="week-day-modal"
          className={WEEK_DAY_MODAL_CLASS}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const root = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
            const title = root?.querySelector<HTMLElement>("[data-week-day-title]");
            (title ?? root)?.focus();
          }}
        >
          <DialogClose
            aria-label="Close"
            className="absolute bottom-full right-0 mb-2.5 inline-flex h-6 w-6 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-white shadow-none outline-none hover:bg-transparent hover:text-white focus:outline-none focus-visible:outline-none focus-visible:opacity-80 sm:mb-3"
          >
            <X className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
          </DialogClose>
          {open && ready ? <DayModal day={open} rentals={ready.rentals} payers={ready.payers ?? {}} renderVehicle={renderVehicle} renderRenter={renderRenter} /> : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** Below this grid width the Week Total column would squeeze the day cells, so each week gets a thin bar under its row instead. */
const WEEK_TOTAL_COLUMN_MIN_GRID = 1310;

function MonthGrid({ days, projected = null, who, onOpenPayment, onAddPayment, onOpenDayView }: { days: WeekDay[] | null; projected?: MonthWeekProjectedNet | null; who: (rentalId: string | null, driverId?: string | null) => WeekRenter; onOpenPayment?: (paymentId: string | null, rentalId?: string | null) => void; onAddPayment?: (date: string) => void; onOpenDayView?: (date: string) => void }) {
  const first = days?.[0]?.date;
  const lead = first ? new Date(`${first}T12:00:00Z`).getUTCDay() : 0;
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [gridWidth, setGridWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = gridRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const zoom = Number((getComputedStyle(document.documentElement) as CSSStyleDeclaration & { zoom?: string }).zoom) || 1;
      setGridWidth(el.getBoundingClientRect().width / zoom);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [days]);
  const columnMode = gridWidth == null || gridWidth >= WEEK_TOTAL_COLUMN_MIN_GRID;
  const weeks = days ? monthWeekTotals(days, lead) : [];
  const projectedFor = (week: number): WeekProjectedNet | null =>
    days && projected && projected.month === days[0]!.date.slice(0, 7) ? projected.weeks.find((w) => w.week === week) ?? null : null;
  const tail = days ? (7 - ((lead + days.length) % 7)) % 7 : 0;
  const cols = columnMode ? "grid-cols-[repeat(7,minmax(0,1fr))_minmax(0,128px)]" : "grid-cols-7";
  const head = "px-1 text-[11px] font-semibold text-[#55555E]";
  return (
    <div className="-mx-4 mt-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0" data-testid="revenue-month-grid" data-week-total={columnMode ? "column" : "bar"}>
      <div ref={gridRef} className={`grid min-w-[880px] ${cols} items-stretch lg:min-w-0`}>
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((name) => (
          <div key={name} className={head}>{name}</div>
        ))}
        {columnMode ? <div className={`${head} text-center`} data-testid="week-total-header">Week Total</div> : null}
        {days
          ? weeks.map((week, w) => {
            const rowDays = days.filter((d) => d.date >= week.from && d.date <= week.through);
            const leadPads = w === 0 ? lead : 0;
            const tailPads = w === weeks.length - 1 ? tail : 0;
            return (
              <Fragment key={`week-${w}`}>
                {Array.from({ length: leadPads }, (_, i) => (
                  <div key={`lead-${i}`} aria-hidden="true" className="min-h-16 bg-[#FAFAFB]" data-testid="revenue-month-pad" />
                ))}
                {rowDays.map((d) => {
                  const col = (lead + days.indexOf(d)) % 7;
                  return <DayTile key={d.date} day={d} who={who} compact edge={col === 0 ? "start" : col === 6 && !columnMode ? "end" : null} onOpenPayment={onOpenPayment} onAddPayment={onAddPayment} onOpenDayView={onOpenDayView} />;
                })}
                {Array.from({ length: tailPads }, (_, i) => (
                  <div key={`tail-${i}`} aria-hidden="true" className="min-h-16 bg-[#FAFAFB]" data-testid="revenue-month-pad-end" />
                ))}
                {columnMode ? <WeekTotalCell week={week} projected={projectedFor(week.week)} /> : <WeekTotalBar week={week} projected={projectedFor(week.week)} />}
              </Fragment>
            );
          })
          : Array.from({ length: 35 }, (_, i) => (
            <div key={i} className="border border-[#EDEDF0] px-3 py-3" aria-busy="true" data-testid="week-day-loading">
              <div className="h-3 w-10 animate-pulse rounded bg-[#F0F0F2]" />
              <div className="mt-3 h-4 w-14 animate-pulse rounded bg-[#F0F0F2]" />
            </div>
          ))}
      </div>
      {!days ? <div className="mt-2 text-[12px] text-[#8A8A93]">Loading</div> : null}
    </div>
  );
}

function weekDaysLabel(week: MonthWeekTotal): string {
  return `${week.collectedDays} ${week.collectedDays === 1 ? "Day" : "Days"}`;
}

const useFitLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Fit long amounts and details inside the Week Total column, leaving the day cells unchanged. */
function WeekTotalLine({
  text,
  parts,
  className,
  testId,
}: {
  text: string;
  parts?: readonly [string, string];
  className: string;
  testId: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState<{ size?: number; split: boolean }>({ split: false });
  const firstPart = parts?.[0];
  const secondPart = parts?.[1];

  useFitLayoutEffect(() => {
    const el = ref.current;
    const cell = el?.parentElement;
    if (!el || !cell) return;
    const measure = () => {
      const cellStyle = getComputedStyle(cell);
      const cellWidth = cell.getBoundingClientRect().width;
      if (cellWidth <= 0) return;
      const padding = Number.parseFloat(cellStyle.paddingLeft);
      const border = Number.parseFloat(cellStyle.borderLeftWidth);
      const cssWidth = Number.parseFloat(cellStyle.width);
      const outer =
        cellStyle.boxSizing === "border-box" ? cssWidth : cssWidth + 2 * (padding + border);
      const scale = cellWidth / outer;
      const available = cellWidth - 2 * (padding + border) * scale;
      const saved = el.style.fontSize;
      el.style.fontSize = "";
      const base = Number.parseFloat(getComputedStyle(el).fontSize);
      el.style.fontSize = saved;

      const widthOf = (value: string) => {
        const probe = document.createElement("span");
        probe.setAttribute("aria-hidden", "true");
        probe.style.cssText =
          "position:absolute;visibility:hidden;white-space:nowrap;pointer-events:none;";
        probe.style.fontSize = base + "px";
        probe.textContent = value;
        el.appendChild(probe);
        const width = probe.getBoundingClientRect().width;
        probe.remove();
        return width;
      };

      // Detail lines may use part of the padding, keeping 5 CSS px inside
      // each border. This preserves the existing month-boundary notes.
      let limit = available;
      if (firstPart != null) {
        limit += 2 * Math.max(0, padding - 5) * scale;
      }
      let width = widthOf(text);
      let split = false;
      if (
        firstPart != null &&
        secondPart != null &&
        width > limit + 0.1 &&
        (base * limit) / width < 10.5
      ) {
        split = true;
        width = Math.max(widthOf(firstPart), widthOf(secondPart));
      }
      const size = width > limit + 0.1 ? Math.floor(((base * limit) / width) * 10) / 10 : undefined;
      setFit((prev) => (prev.size === size && prev.split === split ? prev : { size, split }));
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(cell);
    document.fonts?.addEventListener("loadingdone", measure);
    return () => {
      ro?.disconnect();
      document.fonts?.removeEventListener("loadingdone", measure);
    };
  }, [text, firstPart, secondPart]);

  return (
    <div
      ref={ref}
      className={"whitespace-nowrap tabular-nums " + className}
      style={fit.size != null ? { fontSize: fit.size + "px" } : undefined}
      data-testid={testId}
    >
      {fit.split && parts ? (
        <>
          <span className="block">{parts[0]} </span>
          <span className="block">{parts[1]}</span>
        </>
      ) : (
        text
      )}
    </div>
  );
}

function splitWeekExtra(label: string): readonly [string, string] | undefined {
  const match = label.match(/^(.*) ((?:For|Paid) .+)$/);
  return match ? [match[1], match[2]] : undefined;
}

const projectedUsd = (cents: number) => usd(cents / 100);

/** Projected Net pill inside the green Week Total cell (Dolmar, Dec 30 2026). */
function WeekProjectedNetPill({ projected }: { projected: WeekProjectedNet }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState<{ size?: number; split: boolean }>({ split: false });
  const amount = projectedUsd(projected.projectedNetCents);
  const text = "Projected Net " + amount;
  const negative = projected.projectedNetCents < 0;

  useFitLayoutEffect(() => {
    const pill = ref.current;
    const cell = pill?.parentElement;
    if (!pill || !cell) return;
    const measure = () => {
      const cellStyle = getComputedStyle(cell);
      const cellWidth = cell.getBoundingClientRect().width;
      if (cellWidth <= 0) return;
      const padding = Number.parseFloat(cellStyle.paddingLeft);
      const border = Number.parseFloat(cellStyle.borderLeftWidth);
      const cssWidth = Number.parseFloat(cellStyle.width);
      const outer = cellStyle.boxSizing === "border-box" ? cssWidth : cssWidth + 2 * (padding + border);
      const scale = cellWidth / outer;
      // Room inside the cell's padding, less the pill's own padding and border.
      const pillStyle = getComputedStyle(pill);
      const pillInset = Number.parseFloat(pillStyle.paddingLeft) + Number.parseFloat(pillStyle.paddingRight) + Number.parseFloat(pillStyle.borderLeftWidth) + Number.parseFloat(pillStyle.borderRightWidth);
      const available = cellWidth - 2 * (padding + border) * scale - pillInset * scale;
      const label = pill.querySelector<HTMLElement>("[data-pill-measure]") ?? pill;
      const saved = label.style.fontSize;
      label.style.fontSize = "";
      const base = Number.parseFloat(getComputedStyle(label).fontSize);
      label.style.fontSize = saved;
      const widthOf = (value: string) => {
        const probe = document.createElement("span");
        probe.setAttribute("aria-hidden", "true");
        probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;pointer-events:none;";
        probe.style.fontSize = base + "px";
        probe.textContent = value;
        pill.appendChild(probe);
        const width = probe.getBoundingClientRect().width;
        probe.remove();
        return width;
      };
      let split = false;
      let width = widthOf(text);
      if (width > available + 0.1 && (base * available) / width < 10.5) {
        split = true;
        width = Math.max(widthOf("Projected Net"), widthOf(amount));
      }
      const size = width > available + 0.1 ? Math.floor(((base * available) / width) * 10) / 10 : undefined;
      setFit((prev) => (prev.size === size && prev.split === split ? prev : { size, split }));
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(cell);
    document.fonts?.addEventListener("loadingdone", measure);
    return () => {
      ro?.disconnect();
      document.fonts?.removeEventListener("loadingdone", measure);
    };
  }, [text, amount]);

  const amountColor = negative ? "text-[#DC2626]" : "text-[#1D4ED8]";
  return (
    <div
      ref={ref}
      className="mt-1 flex max-w-full min-w-0 flex-col items-center rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-center"
      data-testid="week-projected-net"
    >
      <div
        data-pill-measure=""
        className="whitespace-nowrap text-[11px] font-semibold leading-tight tabular-nums text-[#1D4ED8]"
        style={fit.size != null ? { fontSize: fit.size + "px" } : undefined}
      >
        {fit.split ? (
          <>
            <span className="block" data-testid="week-projected-net-label">Projected Net</span>
            <span className={"block font-bold " + amountColor} data-testid="week-projected-net-amount">{amount}</span>
          </>
        ) : (
          <>
            <span data-testid="week-projected-net-label">Projected Net</span>{" "}
            <span className={"font-bold " + amountColor} data-testid="week-projected-net-amount">{amount}</span>
          </>
        )}
      </div>
      {projected.notes.map((note) => (
        <WeekTotalLine key={note.label} text={note.label} className="text-[10px] font-medium text-[#1D4ED8]" testId="week-projected-net-note" />
      ))}
    </div>
  );
}

function WeekTotalCell({ week, projected = null }: { week: MonthWeekTotal; projected?: WeekProjectedNet | null }) {
  return (
    <div
      className="relative flex min-h-[148px] min-w-0 flex-col items-center justify-center gap-0.5 self-stretch border border-[#86EFAC] bg-[#DCFCE7] px-2 py-2 text-center"
      data-testid={`week-total-${week.from}`}
      data-week-from={week.from}
      data-week-through={week.through}
    >
      <WeekTotalLine
        text={usd(week.collected)}
        className="text-[19px] font-bold leading-tight text-[#15803D]"
        testId="week-total-amount"
      />
      <WeekTotalLine
        text={"Collected · " + weekDaysLabel(week)}
        className="text-[11px] font-medium text-[#15803D]"
        testId="week-total-days"
      />
      {week.extras.map((extra) => (
        <WeekTotalLine
          key={extra.kind + extra.date}
          text={extra.label}
          parts={splitWeekExtra(extra.label)}
          className="text-[11px] font-medium text-[#636366]"
          testId="week-total-extra"
        />
      ))}
      {week.overdue > 0.004 ? (
        <WeekTotalLine
          text={usd(week.overdue) + " Overdue"}
          parts={[usd(week.overdue), "Overdue"]}
          className="text-[11px] font-semibold text-[#DC2626]"
          testId="week-total-overdue"
        />
      ) : null}
      {week.upcoming > 0.004 ? (
        <WeekTotalLine
          text={usd(week.upcoming) + " Upcoming"}
          parts={[usd(week.upcoming), "Upcoming"]}
          className="text-[11px] font-semibold text-[#A16207]"
          testId="week-total-upcoming"
        />
      ) : null}
      {projected ? <WeekProjectedNetPill projected={projected} /> : null}
    </div>
  );
}

function WeekTotalBar({ week, projected = null }: { week: MonthWeekTotal; projected?: WeekProjectedNet | null }) {
  return (
    <div
      className="col-span-7 flex min-w-0 flex-wrap items-baseline justify-end gap-x-2 border border-[#86EFAC] bg-[#DCFCE7] px-3 py-1 text-[12px]"
      data-testid={`week-total-bar-${week.from}`}
    >
      <span className="font-semibold text-[#15803D]">Week Total</span>
      <span className="whitespace-nowrap text-[15px] font-bold tabular-nums text-[#15803D]">{usd(week.collected)}</span>
      <span className="whitespace-nowrap font-medium text-[#15803D]">· Collected · {weekDaysLabel(week)}</span>
      {week.extras.map((extra) => (
        <span key={extra.kind + extra.date} className="whitespace-nowrap font-medium tabular-nums text-[#636366]" data-testid="week-total-extra">· {extra.label}</span>
      ))}
      {week.overdue > 0.004 ? <span className="whitespace-nowrap font-semibold tabular-nums text-[#DC2626]">· {usd(week.overdue)} Overdue</span> : null}
      {week.upcoming > 0.004 ? <span className="whitespace-nowrap font-semibold tabular-nums text-[#A16207]">· {usd(week.upcoming)} Upcoming</span> : null}
      {projected ? (
        <span className="ml-1 inline-flex max-w-full flex-wrap items-baseline justify-center gap-x-1.5 rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-center" data-testid="week-projected-net">
          <span className="font-semibold text-[#1D4ED8]">Projected Net</span>
          <span className={"whitespace-nowrap font-bold tabular-nums " + (projected.projectedNetCents < 0 ? "text-[#DC2626]" : "text-[#1D4ED8]")} data-testid="week-projected-net-amount">{projectedUsd(projected.projectedNetCents)}</span>
          {projected.notes.map((note) => (
            <span key={note.label} className="whitespace-nowrap font-medium tabular-nums text-[#1D4ED8]" data-testid="week-projected-net-note">{note.label}</span>
          ))}
        </span>
      ) : null}
    </div>
  );
}

function DayTile({
  day,
  who,
  compact = false,
  edge = null,
  onOpenPayment,
  onAddPayment,
  onOpenDayView,
}: {
  day: WeekDay;
  who: (rentalId: string | null, driverId?: string | null) => WeekRenter;
  compact?: boolean;
  edge?: "start" | "end" | null;
  onOpenPayment?: (paymentId: string | null, rentalId?: string | null) => void;
  onAddPayment?: (date: string) => void;
  onOpenDayView?: (date: string) => void;
}) {
  const badges = dayCashBadges(day);
  const paidCount = day.received.length;
  const dueCount = day.scheduled.filter((item) => item.status !== "paid").length;
  const { shown, hidden } = capDayCalendarRows(dayCalendarRows(day), compact ? MONTH_DAY_ROW_CAP : WEEK_DAY_ROW_CAP);
  const radius = day.isToday
    ? {
        borderBottomLeftRadius: edge === "start" ? 12 : 0,
        borderBottomRightRadius: edge === "end" ? 12 : 0,
        boxShadow: "inset 0 0 0 2px #D03020",
      }
    : undefined;
  return (
    <div
      className={`group flex min-h-[148px] min-w-0 flex-col self-stretch border border-[#EDEDF0] bg-white px-2 py-2 ${day.isToday ? "relative z-[1] bg-[#FFF8F7]" : ""}`}
      style={radius}
      data-testid={`week-day-${day.date}`}
      data-today={day.isToday ? "true" : undefined}
    >
      <div className="flex items-start justify-between gap-1">
        <div className={`text-[12px] font-semibold leading-tight ${day.isToday ? "text-[#D03020]" : "text-[#111114]"}`}>
          <div>{weekdayShort(day.date)} {Number(day.date.slice(8, 10))}</div>
        </div>
        <div className="flex items-center gap-1">
          {onAddPayment ? (
            <button
              type="button"
              title="Add Payment"
              aria-label="Add Payment"
              data-testid={`week-day-add-${day.date}`}
              className="inline-flex h-5 w-5 items-center justify-center rounded-md text-[#8A8A93] opacity-0 transition-opacity hover:bg-[#F0F0F2] hover:text-[#111114] group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D03020]/30"
              onClick={(e) => {
                e.stopPropagation();
                onAddPayment(day.date);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          ) : null}
          <div className="text-[10px] tabular-nums text-[#8A8A93]">{paidCount}/{paidCount + dueCount}</div>
        </div>
      </div>
      <div className="mt-1 flex flex-col items-start gap-1" data-testid={`week-day-badges-${day.date}`}>
        {badges.map((badge) => {
          if (badge.kind === "due" || badge.kind === "overdue") {
            const overdue = badge.kind === "overdue";
            return (
              <span
                key={badge.kind}
                title={badge.title}
                data-badge-role="primary"
                className={`inline-flex items-baseline gap-1 rounded-md border px-1.5 py-0.5 tabular-nums whitespace-nowrap ${overdue ? "border-[#FCA5A5] bg-[#FEE2E2] text-[#DC2626]" : "border-[#FDE047] bg-[#FEF9C3] text-[#A16207]"}`}
              >
                <span className={`font-bold leading-none ${compact ? "text-[15px]" : "text-[19px]"}`}>{badge.amount}</span>
                <span className={`${compact ? "text-[10px]" : "text-[11px]"} font-semibold`}>{overdue ? "Overdue" : "Due"}</span>
              </span>
            );
          }
          if (badge.kind === "failed") {
            return (
              <span
                key={badge.kind}
                title={badge.title}
                data-badge-role="secondary"
                className="rounded-full bg-[#FEE2E2] px-1.5 py-0.5 text-[10px] font-medium tabular-nums whitespace-nowrap text-[#DC2626]"
              >
                {badge.label}
              </span>
            );
          }
          if (badge.kind === "paid") {
            const paidPrimary = !badges.some((item) => item.kind === "due" || item.kind === "overdue");
            if (paidPrimary) {
              return (
                <span
                  key={badge.kind}
                  title={badge.title}
                  data-badge-role="primary"
                  className="inline-flex items-baseline gap-1 rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-1.5 py-0.5 tabular-nums whitespace-nowrap text-[#15803D]"
                >
                  <span className={`font-bold leading-none ${compact ? "text-[15px]" : "text-[19px]"}`}>+{badge.amount}</span>
                  <span className={`${compact ? "text-[10px]" : "text-[11px]"} font-semibold`}>Paid</span>
                </span>
              );
            }
            return (
              <span
                key={badge.kind}
                title={badge.title}
                data-badge-role="secondary"
                className="rounded-full border border-[#86EFAC] bg-[#DCFCE7] px-1.5 py-0.5 text-[10px] font-medium tabular-nums whitespace-nowrap text-[#15803D]"
              >
                {badge.label}
              </span>
            );
          }
          return (
            <span key={badge.kind} title={badge.title} className="text-[10px] font-medium text-[#8A8A93]">
              {badge.label}
            </span>
          );
        })}
      </div>
      <ul className="mt-1.5 space-y-1" data-testid={`week-day-rows-${day.date}`}>
        {shown.map((item) => (
          <DayCalendarRowButton key={item.key} item={item} who={who} onOpenPayment={onOpenPayment} />
        ))}
      </ul>
      {hidden > 0 ? (
        <button
          type="button"
          className="mt-2 self-start whitespace-nowrap text-[12px] font-semibold text-[#1D4ED8] underline underline-offset-2"
          data-testid={`week-day-more-${day.date}`}
          onClick={() => onOpenDayView?.(day.date)}
        >
          {morePaymentsLabel(hidden)}
        </button>
      ) : null}
    </div>
  );
}

function DayCalendarRowButton({
  item,
  who,
  onOpenPayment,
}: {
  item: DayCalendarRow;
  who: (rentalId: string | null, driverId?: string | null) => WeekRenter;
  onOpenPayment?: (paymentId: string | null, rentalId?: string | null) => void;
}) {
  const person = who(item.rentalId, item.driverId);
  const money = compactCalendarMoney(item.amount);
  const overdue = item.kind === "overdue" || item.chargeFailed;
  const amountColor = item.kind === "paid" ? "#15803D" : overdue ? "#DC2626" : "#A16207";
  return (
    <li>
      <button type="button" className="flex w-full min-w-0 items-center gap-1 whitespace-nowrap text-left text-[11px]" title={money.exact} onClick={() => onOpenPayment?.(item.paymentId, item.rentalId)}>
        {item.kind === "paid" ? (
          <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-[#DCFCE7] text-[9px]" style={{ color: COLLECTION_FILL }} data-testid="week-paid-check">✓</span>
        ) : (
          <span className={`h-2 w-2 shrink-0 ${overdue ? "rounded-full bg-[#DC2626]" : "rounded-[2px] bg-[#EAB308]"}`} />
        )}
        <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap">{person.name}</span>
        <span className="shrink-0 whitespace-nowrap pl-1.5 tabular-nums font-semibold" style={{ color: amountColor }}>{money.compact}</span>
      </button>
    </li>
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

function DayModal({ day, rentals, payers, renderVehicle, renderRenter }: { day: WeekDay; rentals: Record<string, WeekRenter>; payers: Record<string, WeekRenter> } & Required<Renderers>) {
  const title = `${weekdayShort(day.date)}, ${fmtDate(day.date)}`;
  const summary = `Upcoming ${usd(day.projected)} · Collected ${usd(day.collected)} · ${day.renters} ${day.renters === 1 ? "Renter" : "Renters"}`;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
      <DialogHeader className="shrink-0 space-y-1 border-b border-[#EDEDF0] bg-white px-5 py-4 text-left sm:text-left">
        <DialogTitle tabIndex={-1} data-week-day-title className="text-left text-[16px] font-semibold leading-snug tracking-normal text-[#111114] outline-none">{title}</DialogTitle>
        <DialogDescription className="text-left text-[12px] font-normal leading-snug text-[#55555E]">{summary}</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
        <DayDetail day={day} rentals={rentals} payers={payers} renderVehicle={renderVehicle} renderRenter={renderRenter} stickyHead />
      </div>
    </div>
  );
}

/** Scheduled shares Renter, Vehicle, and Charge with Received. Received's Paid On fills the middle, and its Amount matches Scheduled's last column. */
const SCHEDULED_COLS = ["18%", "20%", "10%", "10%", "12%", "12%", "18%"];
const RECEIVED_COLS = ["18%", "20%", "10%", "34%", "18%"];

function ColumnGroup({ widths }: { widths: readonly string[] }) {
  return (
    <colgroup>
      {widths.map((width, index) => <col key={index} style={{ width }} />)}
    </colgroup>
  );
}

/** A scheduled item that is still Due on today is Due Today until the ET day ends. */
function itemStatusLabel(day: WeekDay, status: keyof typeof WEEK_ITEM_STATUS_LABEL): string {
  return status === "due" && day.isToday ? "Due Today" : WEEK_ITEM_STATUS_LABEL[status];
}

function DayDetail({ day, rentals, payers, renderVehicle, renderRenter, stickyHead = false }: { day: WeekDay; rentals: Record<string, WeekRenter>; payers: Record<string, WeekRenter>; stickyHead?: boolean } & Required<Renderers>) {
  const who = (rentalId: string | null, driverId?: string | null) =>
    (rentalId && rentals[rentalId]) || (driverId && payers[driverId]) || { name: "Renter", applicationId: null, vehicleId: null };
  const vehicleText = (rentalId: string | null, driverId?: string | null) => vehicleSortText({ label: who(rentalId, driverId).vehicleId });
  const scheduledSort = useTableSort(day.scheduled, {
    renter: { kind: "text", get: (s) => who(s.rentalId).name },
    vehicle: { kind: "text", get: (s) => vehicleText(s.rentalId) },
    charge: { kind: "text", get: (s) => s.label },
    amount: { kind: "number", firstDir: "desc", get: (s) => s.amount },
    status: { kind: "status", get: (s) => itemStatusLabel(day, s.status) },
    paysBy: { kind: "text", get: (s) => (s.autopay ? "Autopay" : "Manual") },
    paidOn: { kind: "date", get: (s) => earliestPaidDay(s.applied) },
  });
  const receivedSort = useTableSort(day.received, {
    renter: { kind: "text", get: (c) => who(c.rentalId, c.driverId).name },
    vehicle: { kind: "text", get: (c) => vehicleText(c.rentalId, c.driverId) },
    charge: { kind: "text", get: (c) => c.label },
    paidOn: { kind: "date", get: (c) => c.paidAt ?? c.paidDay },
    amount: { kind: "number", firstDir: "desc", get: (c) => c.amount },
  });
  const sticky = stickyHead ? " sticky top-0 z-10 bg-[#FAFAFB]" : "";
  // 16px each side is a 32px gutter. Status keeps 40px on the left, after Amount.
  const th = `whitespace-nowrap px-4 py-2 text-left text-[11px] font-semibold text-[#55555E]${sticky}`;
  const td = "px-4 py-2 align-middle text-[13px]";
  const thStatus = `whitespace-nowrap py-2 pl-10 pr-4 text-left text-[11px] font-semibold text-[#55555E]${sticky}`;
  const tdStatus = "whitespace-nowrap py-2 pl-10 pr-4 align-middle text-[13px]";
  const thAmount = `whitespace-nowrap px-4 py-2 text-right text-[11px] font-semibold text-[#55555E]${sticky}`;
  const tdAmount = "whitespace-nowrap px-4 py-2 text-right align-middle text-[13px] tabular-nums";
  const tableWrap = stickyHead ? "mt-2 hidden rounded-xl border border-[#EDEDF0] sm:block" : "mt-2 hidden overflow-x-auto rounded-xl border border-[#EDEDF0] sm:block";
  return (
    <>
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
                    <span>{s.label}{s.note ? <span className="text-[#8A8A93]"> · {s.note}</span> : null}</span>
                    <span className="rounded-full px-2 py-0.5 text-[11px] font-medium" style={STATUS_TONE[s.status]}>{itemStatusLabel(day, s.status)}</span>
                    {s.chargeFailed && s.status === "due" ? <span className="rounded-full bg-[#FEE2E2] px-2 py-0.5 text-[11px] font-medium text-[#DC2626]">Failed</span> : null}
                    <span>{s.autopay ? "Autopay" : "Manual"}</span>
                  </div>
                  <AppliedTimings applied={s.applied} />
                </li>
              );
            })}
            <li className="flex items-center justify-between bg-[#FAFAFB] px-3 py-2 text-[13px] font-semibold"><span>Day Total</span><span className="tabular-nums">{usd(day.projected)}</span></li>
          </ul>
          <div className={tableWrap}>
            <table className="w-full table-fixed" data-testid="week-day-rows">
              <ColumnGroup widths={SCHEDULED_COLS} />
              <thead className="bg-[#FAFAFB]">
                <tr>
                  <SortableColumnHeader label="Renter" className={th} {...scheduledSort.header("renter")} />
                  <SortableColumnHeader label="Vehicle" className={th} {...scheduledSort.header("vehicle")} />
                  <SortableColumnHeader label="Charge" className={th} {...scheduledSort.header("charge")} />
                  <SortableColumnHeader label="Amount" align="right" className={thAmount} {...scheduledSort.header("amount")} />
                  <SortableColumnHeader label="Status" className={thStatus} {...scheduledSort.header("status")} />
                  <SortableColumnHeader label="Pays By" className={th} {...scheduledSort.header("paysBy")} />
                  <SortableColumnHeader label="Paid On" className={th} {...scheduledSort.header("paidOn")} />
                </tr>
              </thead>
              <tbody>
                {scheduledSort.rows.map((s) => {
                  const r = who(s.rentalId);
                  return (
                    <tr key={s.key} className="border-t border-[#EDEDF0]" data-testid="week-day-row">
                      <td className={td}><span className="inline-flex min-w-0 items-center gap-2"><RenterAvatar name={r.name} />{renderRenter(r)}</span></td>
                      <td className={td}>{renderVehicle(r.vehicleId)}</td>
                      <td className={td}>{s.label}{s.note ? <span className="block max-w-[200px] truncate text-[11px] text-[#55555E]" title={s.note}>{s.note}</span> : null}</td>
                      <td className={`${tdAmount} font-medium`}>{usd(s.amount)}</td>
                      <td className={tdStatus}><span className="rounded-full px-2 py-0.5 text-[11px] font-medium" style={STATUS_TONE[s.status]} data-testid="week-day-status">{itemStatusLabel(day, s.status)}</span>{s.chargeFailed && s.status === "due" ? <span className="ml-1 rounded-full bg-[#FEE2E2] px-2 py-0.5 text-[11px] font-medium text-[#DC2626]">Failed</span> : null}</td>
                      <td className={`${td} whitespace-nowrap text-[12px] text-[#55555E]`}>{s.autopay ? "Autopay" : "Manual"}</td>
                      <td className={`${td} whitespace-nowrap`}><AppliedTimings applied={s.applied} /></td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#EDEDF0] bg-[#FAFAFB]">
                  <td className={`${td} font-semibold`} colSpan={3}>Day Total</td>
                  <td className={`${tdAmount} font-semibold`} data-testid="week-day-total">{usd(day.projected)}</td>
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
                    <span className="font-semibold tabular-nums" style={{ color: STATUS_TEXT.green }}>{usd(c.amount)}</span>
                  </div>
                  {renderVehicle(r.vehicleId)}
                  <div className="text-[12px] text-[#55555E]">{c.label}{c.note ? <span className="text-[#8A8A93]"> · {c.note}</span> : null}</div>
                  <ReceivedTiming item={c} />
                </li>
              );
            })}
            <li className="flex items-center justify-between bg-[#FAFAFB] px-3 py-2 text-[13px] font-semibold"><span>Collected</span><span className="tabular-nums">{usd(day.collected)}</span></li>
          </ul>
          <div className={tableWrap}>
            <table className="w-full table-fixed" data-testid="week-day-received">
              <ColumnGroup widths={RECEIVED_COLS} />
              <thead className="bg-[#FAFAFB]">
                <tr>
                  <SortableColumnHeader label="Renter" className={th} {...receivedSort.header("renter")} />
                  <SortableColumnHeader label="Vehicle" className={th} {...receivedSort.header("vehicle")} />
                  <SortableColumnHeader label="Charge" className={th} {...receivedSort.header("charge")} />
                  <SortableColumnHeader label="Paid On" className={th} {...receivedSort.header("paidOn")} />
                  <SortableColumnHeader label="Amount" align="right" className={thAmount} {...receivedSort.header("amount")} />
                </tr>
              </thead>
              <tbody>
                {receivedSort.rows.map((c) => {
                  const r = who(c.rentalId, c.driverId);
                  return (
                    <tr key={c.key} className="border-t border-[#EDEDF0]">
                      <td className={td}><span className="inline-flex min-w-0 items-center gap-2"><RenterAvatar name={r.name} />{renderRenter(r)}</span></td>
                      <td className={td}>{renderVehicle(r.vehicleId)}</td>
                      <td className={td}>{c.label}{c.note ? <span className="block max-w-[200px] truncate text-[11px] text-[#55555E]" title={c.note}>{c.note}</span> : null}</td>
                      <td className={`${td} whitespace-nowrap`}><ReceivedTiming item={c} /></td>
                      <td className={`${tdAmount} font-medium`} style={{ color: STATUS_TEXT.green }}>{usd(c.amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#EDEDF0] bg-[#FAFAFB]">
                  <td className={`${td} font-semibold`} colSpan={4}>Collected</td>
                  <td className={`${tdAmount} font-semibold`} data-testid="week-day-collected-total">{usd(day.collected)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          </>
        )}
    </>
  );
}
