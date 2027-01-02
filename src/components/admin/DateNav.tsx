import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * Shared date navigation (VIB-332, Dolmar: "anywhere on the app where we have
 * dates, i'd like to be able to jump to years/months or any date faster").
 * Clicking the period title opens a picker: year arrows, a 12-month grid, a
 * typed "Go To Date" field and Today. Timeline views can add zoom presets
 * (2 Weeks / Month / Quarter). Keyboard: Left / Right move one period, T
 * jumps to today, while focus is inside the navigation.
 */

export const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const pad = (n: number) => String(n).padStart(2, "0");
export const toISODay = (d: Date) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());

/** Parse a typed date: YYYY-MM-DD, M/D/YYYY, M/D/YY, "Jan 5 2027", "January 5, 2027", "5 Jan 2027". */
export function parseTypedDate(text: string, fallbackYear?: number): string | null {
  const s = text.trim().replace(/,/g, " ").replace(/\s+/g, " ");
  if (!s) return null;
  let y: number, m: number, d: number;
  let hit = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (hit) {
    y = Number(hit[1]); m = Number(hit[2]); d = Number(hit[3]);
  } else if ((hit = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(s))) {
    m = Number(hit[1]); d = Number(hit[2]);
    y = hit[3] ? (hit[3].length === 2 ? 2000 + Number(hit[3]) : Number(hit[3])) : fallbackYear ?? new Date().getFullYear();
  } else {
    const names = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    let a = /^([A-Za-z]{3,9}) (\d{1,2})(?: (\d{4}))?$/.exec(s);
    let mon: string, day: string, yr: string | undefined;
    if (a) { mon = a[1]!; day = a[2]!; yr = a[3]; }
    else {
      a = /^(\d{1,2}) ([A-Za-z]{3,9})(?: (\d{4}))?$/.exec(s);
      if (!a) return null;
      day = a[1]!; mon = a[2]!; yr = a[3];
    }
    const mi = names.indexOf(mon.slice(0, 3).toLowerCase());
    if (mi < 0) return null;
    m = mi + 1; d = Number(day);
    y = yr ? Number(yr) : fallbackYear ?? new Date().getFullYear();
  }
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2200) return null;
  const dt = new Date(y, m - 1, d);
  if (dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return y + "-" + pad(m) + "-" + pad(d);
}

export type DateZoom = "2w" | "month" | "quarter";
export const DATE_ZOOMS: ReadonlyArray<{ id: DateZoom; label: string }> = [
  { id: "2w", label: "2 Weeks" },
  { id: "month", label: "Month" },
  { id: "quarter", label: "Quarter" },
];

export function DateJumpPanel({
  viewedDay,
  today,
  onPick,
  onToday,
  pickMonth = "month",
  footer,
}: {
  /** A day inside the period on screen. */
  viewedDay: string;
  today: string;
  /** Called with the picked day (YYYY-MM-DD). For month grids, the 1st of the month. */
  onPick: (day: string) => void;
  onToday?: () => void;
  /** "month": picking a month calls onPick with its 1st. */
  pickMonth?: "month";
  footer?: ReactNode;
}) {
  void pickMonth;
  const viewedYear = Number(viewedDay.slice(0, 4)) || new Date().getFullYear();
  const viewedMonth = Number(viewedDay.slice(5, 7));
  const [year, setYear] = useState(viewedYear);
  const [typed, setTyped] = useState("");
  const [bad, setBad] = useState(false);
  useEffect(() => { setYear(viewedYear); }, [viewedYear]);
  const thisYear = Number(today.slice(0, 4));
  const thisMonth = Number(today.slice(5, 7));
  const go = () => {
    const day = parseTypedDate(typed, year);
    if (!day) { setBad(true); return; }
    setBad(false);
    onPick(day);
  };
  const yearBtn = "inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#EDEDF0] bg-white text-[#111114] hover:border-[#C8C8CE]";
  return (
    <div className="w-[260px]" data-testid="date-jump-panel">
      <div className="flex items-center justify-between" data-testid="date-jump-year-row">
        <button type="button" className={yearBtn} onClick={() => setYear((y) => y - 1)} aria-label="Previous Year" data-testid="date-jump-prev-year">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <div className="text-[13px] font-semibold tabular-nums text-[#111114]" data-testid="date-jump-year" aria-live="polite">{year}</div>
        <button type="button" className={yearBtn} onClick={() => setYear((y) => y + 1)} aria-label="Next Year" data-testid="date-jump-next-year">
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-2 grid grid-cols-4 gap-1" role="group" aria-label="Month">
        {MONTHS_SHORT.map((name, i) => {
          const month = i + 1;
          const isViewed = year === viewedYear && month === viewedMonth;
          const isCurrent = year === thisYear && month === thisMonth;
          return (
            <button
              key={name}
              type="button"
              aria-pressed={isViewed}
              aria-current={isCurrent ? "date" : undefined}
              data-testid={"date-jump-" + name.toLowerCase()}
              onClick={() => onPick(year + "-" + pad(month) + "-01")}
              className={"relative inline-flex h-8 items-center justify-center rounded-md text-[12px] font-medium " + (isViewed ? "bg-[#111114] text-white" : "text-[#111114] hover:bg-[#F0F0F2]")}
            >
              {name}
              {isCurrent && !isViewed ? <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-[#D03020]" aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>
      <form
        className="mt-3 flex items-center gap-1.5 border-t border-[#EDEDF0] pt-3"
        onSubmit={(e) => { e.preventDefault(); go(); }}
      >
        <label className="sr-only" htmlFor="date-jump-typed">Go To Date</label>
        <input
          id="date-jump-typed"
          value={typed}
          onChange={(e) => { setTyped(e.target.value); setBad(false); }}
          placeholder="Go To Date"
          aria-label="Go To Date"
          aria-invalid={bad || undefined}
          data-testid="date-jump-typed"
          className={"h-8 min-w-0 flex-1 rounded-md border bg-white px-2 text-[12px] " + (bad ? "border-[#DC2626]" : "border-[#EDEDF0]")}
        />
        <button type="submit" className="h-8 rounded-md bg-[#111114] px-2.5 text-[12px] font-semibold text-white" data-testid="date-jump-go">Go</button>
      </form>
      {bad ? <p role="alert" className="mt-1 text-[11px] font-medium text-[#DC2626]">Enter A Valid Date</p> : null}
      {onToday ? (
        <button type="button" onClick={onToday} className="mt-2 h-8 w-full rounded-md border border-[#EDEDF0] bg-white text-[12px] font-medium text-[#D03020] hover:border-[#D03020]" data-testid="date-jump-today">
          Today
        </button>
      ) : null}
      {footer}
    </div>
  );
}

export function DateNav({
  label,
  viewedDay,
  today,
  onJump,
  onPrev,
  onNext,
  onToday,
  zoom,
  onZoom,
  prevLabel = "Previous",
  nextLabel = "Next",
  testId = "date-nav",
  todayActive,
  children,
}: {
  label: ReactNode;
  viewedDay: string;
  today: string;
  onJump: (day: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  zoom?: DateZoom;
  onZoom?: (z: DateZoom) => void;
  prevLabel?: string;
  nextLabel?: string;
  testId?: string;
  todayActive?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return;
    if (e.key === "ArrowLeft") { e.preventDefault(); onPrev(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); onNext(); }
    else if (e.key === "t" || e.key === "T") { e.preventDefault(); onToday(); }
  };
  const navBtn = "inline-flex h-8 items-center justify-center rounded-full border border-[#EDEDF0] bg-white px-2 text-[#111114] hover:border-[#C8C8CE]";
  const zoomItems = useMemo(() => DATE_ZOOMS, []);
  return (
    <div ref={ref} className="flex min-w-0 flex-wrap items-center gap-1.5" data-testid={testId} onKeyDown={onKeyDown}>
      <div className="flex shrink-0 items-center gap-1.5">
      <button type="button" className={navBtn} onClick={onPrev} aria-label={prevLabel} data-testid={testId + "-prev"}>
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[13px] font-semibold text-[#111114] hover:bg-[#F0F0F2] data-[state=open]:bg-[#F0F0F2]"
            aria-label="Jump To Date"
            data-testid={testId + "-title"}
          >
            {label}
            <ChevronDown className="h-3.5 w-3.5 text-[#55555E]" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto rounded-xl border-[#EDEDF0] bg-white p-3" data-testid={testId + "-picker"}>
          <DateJumpPanel
            viewedDay={viewedDay}
            today={today}
            onPick={(day) => { onJump(day); setOpen(false); }}
            onToday={() => { onToday(); setOpen(false); }}
          />
        </PopoverContent>
      </Popover>
      <button type="button" className={navBtn} onClick={onNext} aria-label={nextLabel} data-testid={testId + "-next"}>
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
      </div>
      <button
        type="button"
        onClick={onToday}
        aria-pressed={todayActive}
        className={"inline-flex h-8 items-center rounded-full border bg-white px-3 text-[12px] font-medium " + (todayActive ? "border-[#D03020] text-[#D03020]" : "border-[#EDEDF0] text-[#111114] hover:border-[#C8C8CE]")}
        data-testid={testId === "week-calendar" ? "week-calendar-this" : testId + "-today"}
      >
        Today
      </button>
      {zoom && onZoom ? (
        <div className="inline-flex h-8 items-center rounded-full border border-[#EDEDF0] bg-white p-0.5" role="group" aria-label="Zoom" data-testid={testId + "-zoom"}>
          {zoomItems.map((z) => (
            <button
              key={z.id}
              type="button"
              aria-pressed={zoom === z.id}
              onClick={() => onZoom(z.id)}
              className={"inline-flex h-full items-center whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium " + (zoom === z.id ? "bg-[#F1F1F4] text-[#111114]" : "text-muted-foreground")}
            >
              {z.label}
            </button>
          ))}
        </div>
      ) : null}
      {children}
    </div>
  );
}
