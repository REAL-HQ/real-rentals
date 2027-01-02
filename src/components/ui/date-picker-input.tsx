import * as React from "react";
import { CalendarDays } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";

/**
 * Shared date field (VIB-332). Drop-in for <input type="date">: same value
 * (YYYY-MM-DD), same onChange event shape, same min / max / disabled / name.
 * The native field stays, so typing a date works as before; the calendar
 * button opens a popover whose caption has month and year dropdowns for fast
 * jumps, plus Today.
 */

function ymdToDate(v: unknown): Date | undefined {
  if (typeof v !== "string") return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (!m) return undefined;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}
const pad = (n: number) => String(n).padStart(2, "0");
const dateToYmd = (d: Date) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());

export type DatePickerInputProps = React.InputHTMLAttributes<HTMLInputElement> & {
  /** Wrapper class. */
  wrapperClassName?: string;
};

export const DatePickerInput = React.forwardRef<HTMLInputElement, DatePickerInputProps>(function DatePickerInput(
  { wrapperClassName, className, value, defaultValue, onChange, min, max, disabled, readOnly, type: _type, ...rest },
  ref,
) {
  const [open, setOpen] = React.useState(false);
  const inner = React.useRef<HTMLInputElement | null>(null);
  const setRefs = (el: HTMLInputElement | null) => {
    inner.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) (ref as React.MutableRefObject<HTMLInputElement | null>).current = el;
  };
  const current = typeof value === "string" ? value : typeof defaultValue === "string" ? defaultValue : inner.current?.value ?? "";
  const selected = ymdToDate(current);
  const minD = ymdToDate(min);
  const maxD = ymdToDate(max);
  const now = new Date();
  const commit = (day: string) => {
    const el = inner.current;
    if (!el) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(el, day);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    setOpen(false);
  };
  void onChange;
  void _type;
  const disabledDays = [
    ...(minD ? [{ before: minD }] : []),
    ...(maxD ? [{ after: maxD }] : []),
  ];
  return (
    <span className={"relative inline-flex w-full min-w-0 items-center " + (wrapperClassName ?? "")} data-testid="date-field">
      <input
        ref={setRefs}
        type="date"
        value={value}
        defaultValue={defaultValue}
        onChange={onChange}
        min={min}
        max={max}
        disabled={disabled}
        readOnly={readOnly}
        className={(className ?? "") + " pr-8 [&::-webkit-calendar-picker-indicator]:opacity-0"}
        {...rest}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled || readOnly}
            aria-label="Open Calendar"
            data-testid="date-field-open"
            onClick={(e) => e.stopPropagation()}
            className="absolute right-1 inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-[#F4F4F6] hover:text-foreground disabled:opacity-40"
          >
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-auto rounded-xl border-[#EDEDF0] bg-white p-0" data-testid="date-field-popover" onClick={(e) => e.stopPropagation()}>
          <Calendar
            mode="single"
            captionLayout="dropdown"
            selected={selected}
            defaultMonth={selected ?? now}
            startMonth={new Date(now.getFullYear() - 30, 0)}
            endMonth={new Date(now.getFullYear() + 10, 11)}
            disabled={disabledDays.length ? disabledDays : undefined}
            onSelect={(d) => { if (d) commit(dateToYmd(d)); }}
          />
          <div className="flex justify-end border-t border-[#EDEDF0] px-3 py-2">
            <button type="button" className="text-[12px] font-medium text-[#D03020] hover:underline" onClick={() => commit(dateToYmd(new Date()))} data-testid="date-field-today">
              Today
            </button>
          </div>
        </PopoverContent>
      </Popover>
    </span>
  );
});
