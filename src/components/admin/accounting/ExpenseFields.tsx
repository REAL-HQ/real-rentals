import { useState, type ReactNode } from "react";
import { STATUS_PILL } from "@/lib/status-colors";
import { CalendarDays, Sparkles } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { VehicleCombobox, type VehicleComboboxVehicle } from "@/components/admin/VehicleCombobox";
import { LinkedVehicleCell } from "@/components/admin/VehicleCell";
import { formatDateUs } from "@/lib/fixed-costs";
import type { ExpenseDraftFields, IntakeSuggestion } from "@/lib/expense-intake";
import { SearchableSelect } from "./SearchableSelect";
import { EXPENSE_CATEGORY_OPTIONS, money } from "./labels";
import { EXPENSE_CATEGORY_HINTS } from "@/lib/expenses.functions";

export const EXPENSE_METHOD_OPTIONS = [
  { value: "card", label: "Card" },
  { value: "cash", label: "Cash" },
  { value: "zelle", label: "Zelle" },
  { value: "cash_app", label: "Cash App" },
  { value: "venmo", label: "Venmo" },
  { value: "ach", label: "ACH" },
  { value: "check", label: "Check" },
  { value: "wire", label: "Wire" },
  { value: "other", label: "Other" },
];

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function fromYmd(s: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
}

/** Shared white date picker that reads "Dec 24, 2026". */
export function DateField({ value, onChange, label = "Date", invalid }: { value: string; onChange: (next: string) => void; label?: string; invalid?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={label} data-testid="expense-date" className={`flex h-9 w-full items-center gap-2 rounded-lg border bg-white px-3 text-left text-sm ${invalid ? "border-[#D03020]" : "border-[#EDEDF0]"}`}>
          <CalendarDays className="h-4 w-4 text-[#55555E]" />
          <span className={value ? "text-[#111114]" : "text-[#8A8A93]"}>{value ? formatDateUs(value) : "Pick A Date"}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto border-[#EDEDF0] bg-white p-0">
        <Calendar mode="single" selected={fromYmd(value)} defaultMonth={fromYmd(value)} onSelect={(d) => { if (d) { onChange(ymd(d)); setOpen(false); } }} />
      </PopoverContent>
    </Popover>
  );
}

function Field({ label, error, hint, children, full }: { label: string; error?: string; hint?: string; children: ReactNode; full?: boolean }) {
  return (
    <label className={`block min-w-0 ${full ? "sm:col-span-2" : ""}`}>
      <span className="mb-1 block text-[12px] font-medium text-[#55555E]">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-[11px] text-[#D03020]">{error}</span> : hint ? <span className="mt-1 block text-[11px] text-[#8A8A93]" data-testid="expense-category-hint">{hint}</span> : null}
    </label>
  );
}

const INPUT = "h-9 w-full rounded-lg border bg-white px-3 text-sm text-[#111114] placeholder:text-[#8A8A93] focus:outline-none focus:ring-2 focus:ring-[#D03020]/20";

/** Read from the receipt, shown for review. "Use" copies a value into the form; nothing fills itself. */
function Suggestions({ suggestion, vehicles, onUse }: { suggestion: IntakeSuggestion; vehicles: VehicleComboboxVehicle[]; onUse: (patch: Partial<ExpenseDraftFields>) => void }) {
  const chips: { key: string; label: string; patch: Partial<ExpenseDraftFields> }[] = [];
  const v = suggestion.vehicle;
  if (v.kind === "auto") {
    const car = vehicles.find((x) => x.id === v.vehicleId);
    const basis = { vin: "VIN", vin_suffix: "VIN Ending", plate: "Plate", unit: "Car Number" }[v.basis];
    if (car) chips.push({ key: "vehicle", label: `${[car.year, car.make, car.model].filter(Boolean).join(" ")} (${basis} Match)`, patch: { vehicleId: car.id } });
  }
  if (suggestion.amount !== null) chips.push({ key: "amount", label: money(suggestion.amount), patch: { amount: suggestion.amount.toFixed(2) } });
  if (suggestion.date) chips.push({ key: "date", label: formatDateUs(suggestion.date), patch: { incurredOn: suggestion.date } });
  if (suggestion.invoice) chips.push({ key: "invoice", label: suggestion.invoice, patch: { reference: suggestion.invoice } });
  const ambiguous = v.kind === "ambiguous" ? `${v.candidates.length} Vehicles Match` : null;
  if (!chips.length && !ambiguous) return null;
  return (
    <div className="rounded-lg border border-[#EDEDF0] bg-[#FAFAFB] p-3" data-testid="expense-suggestions">
      <div className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-[#111114]"><Sparkles className="h-3.5 w-3.5 text-[#D03020]" /> Read From Receipt</div>
      <div className="flex flex-wrap gap-1.5">
        {chips.map((c) => (
          <button key={c.key} type="button" onClick={() => onUse(c.patch)} className="rounded-full border border-[#E4E4E8] bg-white px-2.5 py-1 text-[12px] text-[#111114] hover:border-[#111114]" data-testid={`suggest-${c.key}`}>
            Use {c.label}
          </button>
        ))}
        {ambiguous ? <span className="rounded-full px-2.5 py-1 text-[12px]" style={STATUS_PILL.yellow}>{ambiguous}</span> : null}
      </div>
      <p className="mt-2 text-[11px] text-[#8A8A93]">Check Each Value Before Saving.</p>
    </div>
  );
}

/** Add Expense and Edit Expense fields (t871u). Controlled; the parent saves. */
export function ExpenseFields({
  fields,
  onChange,
  vehicles,
  vendors,
  errors = {},
  suggestion = null,
  lockVehicle = false,
}: {
  fields: ExpenseDraftFields;
  onChange: (patch: Partial<ExpenseDraftFields>) => void;
  vehicles: VehicleComboboxVehicle[];
  vendors: { id: string; name: string }[];
  errors?: Partial<Record<keyof ExpenseDraftFields, string>>;
  suggestion?: IntakeSuggestion | null;
  lockVehicle?: boolean;
}) {
  const border = (k: keyof ExpenseDraftFields) => (errors[k] ? "border-[#D03020]" : "border-[#EDEDF0]");
  return (
    <div className="space-y-3" data-testid="expense-fields">
      {suggestion ? <Suggestions suggestion={suggestion} vehicles={vehicles} onUse={onChange} /> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Vehicle" error={errors.vehicleId} full>
          {lockVehicle ? (
            <div className="rounded-lg border border-[#EDEDF0] bg-[#FAFAFB] px-3 py-2"><LinkedVehicleCell vehicleId={fields.vehicleId} size="sm" /></div>
          ) : (
            <VehicleCombobox vehicles={vehicles} value={fields.vehicleId || null} onChange={(id) => onChange({ vehicleId: id ?? "" })} allowNone={false} placeholder="Select Vehicle" aria-label="Vehicle" />
          )}
        </Field>
        <Field label="Category" error={errors.category} hint={EXPENSE_CATEGORY_HINTS[fields.category]}>
          <SearchableSelect label="Category" allLabel="Pick A Category" allowAll={false} options={EXPENSE_CATEGORY_OPTIONS} value={fields.category} onChange={(v) => onChange({ category: v })} invalid={!!errors.category} testId="expense-category" />
        </Field>
        <Field label="Vendor">
          <SearchableSelect label="Vendor" allLabel="No Vendor" options={vendors.map((v) => ({ value: v.id, label: v.name }))} value={fields.vendorId} onChange={(v) => onChange({ vendorId: v })} testId="expense-vendor" />
        </Field>
        <Field label="Date" error={errors.incurredOn}>
          <DateField value={fields.incurredOn} onChange={(v) => onChange({ incurredOn: v })} invalid={!!errors.incurredOn} />
        </Field>
        <Field label="Amount" error={errors.amount}>
          <input inputMode="decimal" value={fields.amount} onChange={(e) => onChange({ amount: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" aria-label="Amount" data-testid="expense-amount" className={`${INPUT} ${border("amount")} tabular-nums`} />
        </Field>
        <Field label="Method">
          <SearchableSelect label="Method" allLabel="Not Set" searchable={false} options={EXPENSE_METHOD_OPTIONS} value={fields.paymentMethod} onChange={(v) => onChange({ paymentMethod: v })} testId="expense-method" />
        </Field>
        <Field label="Reference">
          <input value={fields.reference} onChange={(e) => onChange({ reference: e.target.value })} placeholder="Invoice Or Receipt Number" aria-label="Reference" maxLength={120} className={`${INPUT} border-[#EDEDF0]`} />
        </Field>
        <Field label="Description" error={errors.description} full>
          <input value={fields.description} onChange={(e) => onChange({ description: e.target.value })} placeholder="Oil Change" aria-label="Description" maxLength={300} data-testid="expense-description" className={`${INPUT} ${border("description")}`} />
        </Field>
        <Field label="Notes" full>
          <textarea value={fields.notes} onChange={(e) => onChange({ notes: e.target.value })} rows={2} aria-label="Notes" maxLength={2000} className="w-full rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm text-[#111114] focus:outline-none focus:ring-2 focus:ring-[#D03020]/20" />
        </Field>
      </div>
    </div>
  );
}
