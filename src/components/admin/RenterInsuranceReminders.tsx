import { FIXED_COSTS_COPY } from "@/lib/fixed-costs";
import { followUpLine, INSURANCE_COPY as IC, type InsuranceFollowUp } from "@/lib/insurance-cost-sync";

/** Fixed Costs > Renter Insurance: rentals whose insurance cost needs a look. */
export function RenterInsuranceReminders({ items, busy, disabled, onAdd, onAct }: {
  items: { followUp: InsuranceFollowUp; plate: string | null }[];
  busy: boolean;
  disabled: boolean;
  onAdd: (f: InsuranceFollowUp) => void;
  onAct: (rentalId: string, action: "dismiss" | "no_insurance") => void;
}) {
  if (!items.length) return null;
  return (
    <div className="border-t border-[#F0F0F2] px-4 py-3" data-testid="fixed-costs-reminders">
      <p className="text-[12px] font-medium text-[#55555E]">{IC.reminders} ({items.length})</p>
      <ul className="mt-2 space-y-2">
        {items.map(({ followUp: f, plate }) => (
          <li key={f.rentalId} data-testid="fixed-costs-reminder" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F2C94C] bg-[#FFF8E1] px-3 py-2 text-[13px] text-[#5C4A00]">
            <span><span className="font-semibold">{f.renter ?? FIXED_COSTS_COPY.unnamed}</span>{plate ? ` · ${plate}` : ""} · {followUpLine(f)}</span>
            <span className="flex flex-wrap gap-2">
              <button type="button" disabled={disabled || busy} onClick={() => onAdd(f)} className="h-7 rounded-full bg-[#D03020] px-3 text-[12px] font-semibold text-white hover:bg-[#B5281A] disabled:opacity-50">{IC.addCost}</button>
              <button type="button" disabled={busy} onClick={() => onAct(f.rentalId, "dismiss")} data-testid="fixed-costs-reminder-dismiss" className="h-7 rounded-full border border-[#E4E4E8] bg-white px-3 text-[12px] hover:bg-[#F4F4F6] disabled:opacity-50">{IC.dismiss}</button>
              <button type="button" disabled={busy} onClick={() => onAct(f.rentalId, "no_insurance")} data-testid="fixed-costs-reminder-none" className="h-7 rounded-full border border-[#E4E4E8] bg-white px-3 text-[12px] hover:bg-[#F4F4F6] disabled:opacity-50">{IC.noInsurance}</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
