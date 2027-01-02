import { PhoneInput } from "@/components/ui/phone-input";
import { AppSelect } from "@/components/ui/app-select";
import type { ReactNode } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MicroLabel } from "./ui";
import { VehicleStatusBadge } from "@/components/VehicleStatusBadge";
import { DatePickerInput } from "@/components/ui/date-picker-input";

// The pieces the vehicle profile reads and writes with.
//
// The record is meant to be read. A row shows a label and a value and nothing
// else — no boxes, no chrome, no affordance suggesting you can type into it.
// Editing is a separate act that happens in a drawer, so a page you opened to
// check a plate number cannot become a page you accidentally changed.

/** A field that has never been filled in reads as "—", never as blank. */
export function Row({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
}) {
  const empty = value === null || value === undefined || value === "";
  return (
    <div className="flex items-baseline gap-3 py-2 border-b border-[#F4F4F6] last:border-0">
      <div className="w-[42%] shrink-0 text-[12px] text-[#9A9AA3]">{label}</div>
      <div
        className={`min-w-0 flex-1 text-[13px] ${empty ? "text-[#C4C4CB]" : "text-[#111114]"} ${mono ? "font-mono text-[12px]" : ""} break-words`}
      >
        {empty ? "—" : value}
      </div>
    </div>
  );
}

/** Two columns on a wide screen, one on a phone. */
export function TwoCol({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-0">{children}</div>;
}

// ---- drawer inputs -------------------------------------------------------

const inputCls =
  "w-full h-9 rounded-md border border-[#EDEDF0] bg-white px-2.5 text-[13px] text-[#111114] outline-none focus:border-[#D03020] transition-colors";

export function Field({
  label,
  children,
  hint,
  error,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  error?: string;
}) {
  return (
    <label className="block">
      <MicroLabel className="mb-1.5">{label}</MicroLabel>
      {children}
      {error ? (
        <div className="mt-1 text-[11px] text-[#D03020]">{error}</div>
      ) : hint ? (
        <div className="mt-1 text-[11px] text-[#9A9AA3]">{hint}</div>
      ) : null}
    </label>
  );
}

export function Text({
  label,
  value,
  onChange,
  placeholder,
  hint,
  error,
  mono = false,
  readOnly = false,
  phone = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** Shared formatted phone field. */
  phone?: boolean;
  placeholder?: string;
  hint?: string;
  error?: string;
  mono?: boolean;
  /** For a value this screen shows but does not own — a provider reading, say. */
  readOnly?: boolean;
}) {
  return (
    <Field label={label} hint={hint} error={error}>
      {phone ? (
        <PhoneInput
          value={value}
          onValueChange={onChange}
          placeholder={readOnly ? "—" : placeholder}
          readOnly={readOnly}
          tabIndex={readOnly ? -1 : undefined}
          className={`${inputCls} ${mono ? "font-mono tracking-tight" : ""} ${
          error ? "border-[#D03020]" : ""
        } ${readOnly ? "bg-[#FAFAFB] text-[#55555E] cursor-default focus:border-[#EDEDF0]" : ""}`}
        />
      ) : (
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={readOnly ? "—" : placeholder}
        readOnly={readOnly}
        tabIndex={readOnly ? -1 : undefined}
        className={`${inputCls} ${mono ? "font-mono tracking-tight" : ""} ${
          error ? "border-[#D03020]" : ""
        } ${readOnly ? "bg-[#FAFAFB] text-[#55555E] cursor-default focus:border-[#EDEDF0]" : ""}`}
      />
      )}
    </Field>
  );
}

export function Area({
  label,
  value,
  onChange,
  rows = 3,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        className="w-full rounded-md border border-[#EDEDF0] bg-white px-2.5 py-2 text-[13px] text-[#111114] outline-none focus:border-[#D03020] transition-colors resize-y"
      />
    </Field>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  hint,
  error,
  suffix,
  testId,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  hint?: string;
  error?: string;
  suffix?: string;
  testId?: string;
}) {
  return (
    <Field label={label} hint={hint} error={error}>
      <div className="relative">
        <input
          type="number"
          data-testid={testId}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
          className={`${inputCls} ${suffix ? "pr-10" : ""} ${error ? "border-[#D03020]" : ""}`}
        />
        {suffix && (
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[#9A9AA3] pointer-events-none">
            {suffix}
          </span>
        )}
      </div>
    </Field>
  );
}

export function DateInput({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      <DatePickerInput
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={inputCls}
      />
    </Field>
  );
}

/** Radix refuses an empty item value, so the "not recorded" entry travels
    under a sentinel and converts back to "" on the way out. */
const NO_VALUE = "__none__";

export function Choice({
  label,
  value,
  onChange,
  options,
  hint,
  error,
  vehicleStatus = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
  hint?: string;
  error?: string;
  vehicleStatus?: boolean;
}) {
  const items = options.map((o) => ({
    value: o.value === "" ? NO_VALUE : o.value,
    label: o.label,
  }));
  const current = value === "" ? NO_VALUE : value;
  const known = items.some((i) => i.value === current);
  const entries =
    known || value === "" ? items : [{ value: current, label: value }, ...items];
  return (
    <Field label={label} hint={hint} error={error}>
      <Select value={current} onValueChange={(v) => onChange(v === NO_VALUE ? "" : v)}>
        <SelectTrigger
          className={`h-9 w-full rounded-md border bg-white px-2.5 text-[13px] text-[#111114] shadow-none focus:ring-0 ${
            error ? "border-[#D03020]" : "border-[#EDEDF0] focus:border-[#D03020]"
          }`}
        >
          <SelectValue placeholder="—" />
        </SelectTrigger>
        <SelectContent>
          {entries.map((o) => (
            <SelectItem
              key={o.value}
              value={o.value}
              className="text-[13px] text-popover-foreground hover:bg-[#F5F5F7] focus:bg-[#F5F5F7] data-[highlighted]:bg-[#F5F5F7]"
            >
              {vehicleStatus && o.value !== NO_VALUE ? <VehicleStatusBadge status={o.value} label={o.label} /> : o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
