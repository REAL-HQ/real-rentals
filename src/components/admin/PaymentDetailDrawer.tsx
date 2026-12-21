import type { ReactNode } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { fmtDate } from "@/lib/date-format";
import { paymentMethodLabel } from "@/lib/stripe-payment-method";
import { paymentCategoryLabel } from "@/lib/payment-category";
import { StatusPill, paymentStatusTone, paymentStatusPillStyle } from "./ui";
import { LinkedVehicleCell } from "./VehicleCell";
import type { Payment } from "./types";

const usd = (v: number) => `$${Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;

function moneyOrDash(v: unknown): string {
  if (v == null || v === "") return "–";
  const n = Number(v);
  return Number.isFinite(n) ? usd(n) : "–";
}

export function PaymentDetailDrawer({
  payment,
  renterName,
  vehicleId,
  vehicle,
  statusLabel,
  duration,
  actions,
  onClose,
}: {
  payment: Payment | null;
  renterName: string;
  vehicleId: string | null;
  vehicle?: { year?: number | string | null; make?: string | null; model?: string | null; license_plate?: string | null; vin?: string | null } | null;
  statusLabel: string;
  duration?: string | null;
  actions?: ReactNode;
  onClose: () => void;
}) {
  const amount = Number(payment?.amount ?? 0);
  const fees = Number((payment as { stripe_fee?: number | null } | null)?.stripe_fee ?? 0);
  const net = payment?.net_collected == null ? amount - fees : Number(payment.net_collected);
  const reference = payment?.stripe_invoice_number || payment?.stripe_charge_id || payment?.stripe_payment_intent_id || payment?.id || "–";
  return (
    <Sheet open={!!payment} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-y-auto bg-white p-0 sm:max-w-md" data-testid="payment-detail-drawer">
        {payment ? (
          <>
            <SheetHeader className="space-y-1 border-b border-[#EDEDF0] px-5 py-4 text-left">
              <div className="flex items-start justify-between gap-3 pr-6">
                <div className="min-w-0">
                  <SheetTitle className="truncate text-[16px] font-semibold text-[#111114]">{renterName}</SheetTitle>
                  <SheetDescription className="text-[12px] text-[#55555E]">{paymentCategoryLabel(payment)}{duration ? ` · ${duration}` : ""}</SheetDescription>
                </div>
                <div className="shrink-0 whitespace-nowrap text-right text-[20px] font-semibold tabular-nums text-[#111114]">{usd(amount)}</div>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <StatusPill status={statusLabel} tone={paymentStatusTone(statusLabel)} style={paymentStatusPillStyle(statusLabel)}>{statusLabel}</StatusPill>
                <span className="rounded-full bg-[#F0F0F2] px-2 py-0.5 text-[11px] font-medium text-[#55555E]">{paymentCategoryLabel(payment)}</span>
              </div>
            </SheetHeader>
            <div className="space-y-4 px-5 py-4">
              {vehicleId ? <LinkedVehicleCell vehicleId={vehicleId} compactPlateVin fallback={vehicle ? { year: vehicle.year, make: vehicle.make, model: vehicle.model, plate: vehicle.license_plate, vin: vehicle.vin } : undefined} /> : null}
              <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#FAFAFB] px-3 py-3" data-testid="payment-detail-mini">
                <Mini label="Due" value={payment.due_date ? fmtDate(payment.due_date) : "–"} />
                <Mini label="Paid" value={payment.paid_date ? fmtDate(payment.paid_date) : "–"} />
                <Mini label="Method" value={paymentMethodLabel(payment.payment_method, payment)} />
              </div>
              <dl className="space-y-2 text-[13px]">
                <Row label="Reference" value={String(reference)} />
                <Row label="Late Fees" value={usd(Number(payment.late_fees || 0))} />
                <Row label="Balance" value={moneyOrDash(payment.balance_due)} />
                <Row label="Stripe Fees" value={fees ? usd(fees) : "–"} />
                <Row label="Net Deposited" value={usd(net)} />
                <Row label="Notes" value={payment.notes?.trim() || "–"} />
              </dl>
              {actions ? <div className="flex flex-wrap gap-2 border-t border-[#EDEDF0] pt-4">{actions}</div> : null}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 text-center">
      <div className="text-[11px] font-medium text-[#8A8A93]">{label}</div>
      <div className="mt-0.5 truncate text-[13px] font-semibold text-[#111114]">{value}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-[#8A8A93]">{label}</dt>
      <dd className="max-w-[60%] text-right text-[#111114]">{value}</dd>
    </div>
  );
}
