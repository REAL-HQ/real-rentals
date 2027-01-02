import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ModalShell, ModalHeader, ModalBody, ModalFooter, ModalButton, inputCls } from "./modal";
import { AddPaymentDriverSelect } from "./AddPaymentDriverSelect";
import { recordQuickPayment } from "@/lib/quick-payment.functions";
import { fmtDate } from "@/lib/date-format";
import {
  QUICK_PAYMENT_METHODS,
  QUICK_PAYMENT_METHOD_LABEL,
  QUICK_PAYMENT_TYPES,
  QUICK_PAYMENT_TYPE_LABEL,
  fmtQuickMoney,
  openQuickCharges,
  quickChargeOwed,
  quickPaymentProblem,
  quickPaymentTypeOf,
  type QuickChargeRow,
  type QuickPaymentMethod,
  type QuickPaymentType,
} from "@/lib/quick-payment";
import { DatePickerInput } from "@/components/ui/date-picker-input";

type DriverOption = { id: string; full_name: string | null; vehicle_id?: string | null; weekly_rent?: number | null; status?: string | null; email?: string | null; phone?: string | null };

const chip = (on: boolean) =>
  `whitespace-nowrap rounded-full border px-3 py-1 text-[12px] font-medium ${on ? "border-[#111114] bg-[#111114] text-white" : "border-[#E5E7EB] bg-white text-[#111114]"}`;

/**
 * Record Payment: staff pick the renter, type, charge, amount, method and date,
 * then confirm on a second screen. Records only; never charges a card or messages anyone.
 */
export function QuickPaymentDialog({
  drivers,
  charges,
  today,
  initialDriverId,
  initialPaymentId,
  onClose,
  onRecorded,
}: {
  drivers: readonly DriverOption[];
  /** Open rows as the Payments Due tab sees them (superseded and covered rows already removed). */
  charges: readonly QuickChargeRow[];
  today: string;
  initialDriverId?: string | null;
  initialPaymentId?: string | null;
  onClose: () => void;
  onRecorded: (paymentId: string) => void;
}) {
  const initialCharge = initialPaymentId ? charges.find((c) => c.id === initialPaymentId) ?? null : null;
  const [driverId, setDriverId] = useState<string | null>(initialCharge?.driver_id ?? initialDriverId ?? null);
  const [type, setType] = useState<QuickPaymentType | null>(initialCharge ? quickPaymentTypeOf(initialCharge) : "rent");
  const [paymentId, setPaymentId] = useState<string | null>(initialCharge?.id ?? null);
  const [amount, setAmount] = useState<string>(initialCharge ? quickChargeOwed(initialCharge).toFixed(2) : "");
  const [method, setMethod] = useState<QuickPaymentMethod | null>(null);
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState("");
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [busy, setBusy] = useState(false);

  const list = useMemo(() => openQuickCharges(charges, driverId, type), [charges, driverId, type]);
  const charge = paymentId ? charges.find((c) => c.id === paymentId) ?? null : null;
  const driver = driverId ? drivers.find((d) => d.id === driverId) ?? null : null;
  const draft = { driverId, paymentId, type, method, amount: amount === "" ? null : Number(amount), paidOn, reference };
  const problem = quickPaymentProblem(draft, charge, today);

  function pickCharge(c: QuickChargeRow) {
    setPaymentId(c.id);
    setAmount(quickChargeOwed(c).toFixed(2));
  }

  async function save() {
    if (problem || !charge || !method || !type) return;
    setBusy(true);
    try {
      const res = await recordQuickPayment({
        data: {
          paymentId: charge.id,
          type,
          method,
          amount: Math.round(Number(amount) * 100) / 100,
          paidOn,
          expectedStatus: String(charge.status ?? ""),
          expectedBalance: quickChargeOwed(charge),
          reference: reference.trim() || null,
        },
      });
      if ("error" in res) {
        toast.error(res.error);
        setStep("form");
        return;
      }
      toast.success(`Recorded ${fmtQuickMoney(res.amount)}`);
      onRecorded(charge.id);
    } catch {
      toast.error("Could not reach the server. Reload Payments before trying again.");
    } finally {
      setBusy(false);
    }
  }

  const renterName = driver?.full_name || "Renter";

  return (
    <ModalShell onClose={onClose} size="md" label="Record Payment">
      <ModalHeader title={step === "form" ? "Record Payment" : "Confirm Payment"} onClose={onClose} onBack={step === "confirm" ? () => setStep("form") : undefined} />
      <ModalBody>
        {step === "form" ? (
          <div className="space-y-4 text-sm" data-testid="quick-payment-form">
            <div className="text-xs">
              <div className="mb-1.5">Renter</div>
              <AddPaymentDriverSelect
                drivers={drivers as any}
                value={driverId}
                onChange={(id) => {
                  setDriverId(id);
                  setPaymentId(null);
                  setAmount("");
                }}
              />
            </div>
            <div className="text-xs">
              <div className="mb-1.5">Type</div>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Type">
                {QUICK_PAYMENT_TYPES.map((t) => (
                  <button key={t} type="button" role="radio" aria-checked={type === t} className={chip(type === t)} onClick={() => { setType(t); setPaymentId(null); setAmount(""); }}>
                    {QUICK_PAYMENT_TYPE_LABEL[t]}
                  </button>
                ))}
              </div>
            </div>
            <div className="text-xs">
              <div className="mb-1.5">Charge</div>
              {!driverId ? (
                <p className="rounded-md border border-dashed border-[#E5E7EB] px-3 py-2 text-[12px] text-[#55555E]">Choose A Renter</p>
              ) : list.length === 0 ? (
                <p className="rounded-md border border-dashed border-[#E5E7EB] px-3 py-2 text-[12px] text-[#55555E]" data-testid="quick-payment-none">No Open Charges</p>
              ) : (
                <div className="max-h-56 space-y-1.5 overflow-y-auto" role="radiogroup" aria-label="Charge" data-testid="quick-payment-charges">
                  {list.map((c) => {
                    const on = c.id === paymentId;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => pickCharge(c)}
                        className={`flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left ${on ? "border-[#111114] bg-[#F4F4F5]" : "border-[#E5E7EB] bg-white"}`}
                      >
                        <span className="min-w-0 truncate whitespace-nowrap">
                          <span className="font-medium">{QUICK_PAYMENT_TYPE_LABEL[quickPaymentTypeOf(c)]}</span>
                          <span className="text-[#55555E]">{c.due_date ? ` · Due ${fmtDate(c.due_date)}` : ""}</span>
                        </span>
                        <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">{fmtQuickMoney(quickChargeOwed(c))}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs">
                Amount
                <input type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputCls} mt-1.5 tabular-nums`} data-testid="quick-payment-amount" />
              </label>
              <label className="text-xs">
                Date
                <DatePickerInput type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={`${inputCls} mt-1.5`} data-testid="quick-payment-date" />
              </label>
            </div>
            <div className="text-xs">
              <div className="mb-1.5">Method</div>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Method">
                {QUICK_PAYMENT_METHODS.map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={method === m} className={chip(method === m)} onClick={() => setMethod(m)}>
                    {QUICK_PAYMENT_METHOD_LABEL[m]}
                  </button>
                ))}
              </div>
            </div>
            <label className="block text-xs">
              Reference
              <input maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} className={`${inputCls} mt-1.5`} data-testid="quick-payment-reference" />
            </label>
          </div>
        ) : (
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 text-sm" data-testid="quick-payment-confirm">
            <dt className="text-[#55555E]">Renter</dt>
            <dd className="text-right font-medium">{renterName}</dd>
            <dt className="text-[#55555E]">Type</dt>
            <dd className="text-right">{type ? QUICK_PAYMENT_TYPE_LABEL[type] : ""}</dd>
            <dt className="text-[#55555E]">Charge</dt>
            <dd className="text-right whitespace-nowrap">{charge?.due_date ? `Due ${fmtDate(charge.due_date)}` : "Open"} · {charge ? fmtQuickMoney(quickChargeOwed(charge)) : ""}</dd>
            <dt className="text-[#55555E]">Method</dt>
            <dd className="text-right">{method ? QUICK_PAYMENT_METHOD_LABEL[method] : ""}</dd>
            <dt className="text-[#55555E]">Date</dt>
            <dd className="text-right">{fmtDate(paidOn)}</dd>
            {reference.trim() ? (<><dt className="text-[#55555E]">Reference</dt><dd className="text-right">{reference.trim()}</dd></>) : null}
            <dt className="text-[#55555E]">Amount</dt>
            <dd className="text-right text-lg font-bold tabular-nums whitespace-nowrap">{fmtQuickMoney(Number(amount))}</dd>
            {charge && Number(amount) + 0.009 < quickChargeOwed(charge) ? (
              <>
                <dt className="text-[#55555E]">Still Owed</dt>
                <dd className="text-right tabular-nums whitespace-nowrap text-[#DC2626]">{fmtQuickMoney(quickChargeOwed(charge) - Number(amount))}</dd>
              </>
            ) : null}
          </dl>
        )}
      </ModalBody>
      <ModalFooter left={step === "form" && problem && driverId ? <span className="text-[12px] text-[#55555E]" data-testid="quick-payment-problem">{problem}</span> : null}>
        {step === "form" ? (
          <>
            <ModalButton onClick={onClose}>Cancel</ModalButton>
            <ModalButton variant="primary" disabled={!!problem} onClick={() => setStep("confirm")}>Review</ModalButton>
          </>
        ) : (
          <>
            <ModalButton onClick={() => setStep("form")} disabled={busy}>Back</ModalButton>
            <ModalButton variant="primary" disabled={busy || !!problem} onClick={() => void save()}>{busy ? "Recording" : `Record ${fmtQuickMoney(Number(amount))}`}</ModalButton>
          </>
        )}
      </ModalFooter>
    </ModalShell>
  );
}
