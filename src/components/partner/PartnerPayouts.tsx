/**
 * Owner portal Payments tab: a simple monthly table (cards on small screens)
 * and a details drawer on row click.
 */
import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { SortableColumnHeader } from "@/components/admin/SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatVehicleIdentityLine, vinLast6 } from "@/lib/vehicle-label";
import { resolvePhotoUrl } from "@/lib/photoUrl";
import {
  expensesInPeriod,
  feeLabel,
  payoutDateLabel,
  payoutMethodLabel,
  payoutMoney,
  payoutMonthLabel,
  payoutRowAmounts,
  payoutStatusLabel,
  type PayoutExpenseItem,
  type PayoutVehicleEarning,
} from "@/lib/partner-payouts";
import type { PartnerFinancials } from "@/lib/partner-portal.functions";
import type { PartnerPortalVehicle } from "@/lib/partner-portal";

export function PartnerPayouts({
  financials,
  vehicles,
  onOpenReceipt,
}: {
  financials: PartnerFinancials;
  vehicles: PartnerPortalVehicle[];
  onOpenReceipt: (payoutId: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const payouts = financials.payouts;
  const sorted = useTableSort(payouts, {
    month: { kind: "date", get: (p) => p.periodStart },
    gross: { kind: "number", firstDir: "desc", get: (p) => payoutRowAmounts(p, financials.splitPct).gross },
    expenses: { kind: "number", firstDir: "desc", get: (p) => payoutRowAmounts(p, financials.splitPct).expenses },
    net: { kind: "number", firstDir: "desc", get: (p) => payoutRowAmounts(p, financials.splitPct).net },
    fee: { kind: "number", firstDir: "desc", get: (p) => payoutRowAmounts(p, financials.splitPct).feePct },
    payout: { kind: "number", firstDir: "desc", get: (p) => payoutRowAmounts(p, financials.splitPct).payout },
    status: { kind: "status", get: (p) => payoutStatusLabel(p.status) },
  });
  const open = payouts.find((p) => p.id === openId) ?? null;
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));

  if (!payouts.length) {
    return (
      <div className="rounded-xl bg-soft p-5 text-sm text-muted-foreground" data-testid="partner-payouts">
        No payments yet. Payments are sent monthly after your car's first full month on rent.
      </div>
    );
  }

  function receiptClick(e: MouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    onOpenReceipt(id);
  }

  function rowKey(e: KeyboardEvent, id: string) {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setOpenId(id);
    }
  }

  return (
    <div data-testid="partner-payouts">
      <div className="space-y-3 md:hidden" data-testid="partner-payouts-cards">
        {payouts.map((p) => {
          const amounts = payoutRowAmounts(p, financials.splitPct);
          const status = payoutStatusLabel(p.status);
          return (
            <div
              key={p.id}
              role="button"
              tabIndex={0}
              aria-label={`${payoutMonthLabel(p.periodStart)} payment`}
              className="rounded-xl border border-border bg-white p-4 text-sm text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
              data-testid="partner-payout-card"
              onClick={() => setOpenId(p.id)}
              onKeyDown={(e) => rowKey(e, p.id)}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="font-medium">{payoutMonthLabel(p.periodStart)}</div>
                <StatusBadge status={status} />
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                <Row label="Gross" value={payoutMoney(amounts.gross)} />
                <Row label="Expenses" value={payoutMoney(amounts.expenses)} />
                <Row label="Net" value={payoutMoney(amounts.net)} />
                <Row label="Fee" value={feeLabel(amounts.feePct)} />
                <Row label="Payout" value={payoutMoney(amounts.payout)} strong />
              </dl>
              {p.hasReceipt ? (
                <button
                  type="button"
                  className="mt-3 text-xs text-real-red underline"
                  data-testid="partner-payout-receipt"
                  onClick={(e) => receiptClick(e, p.id)}
                >
                  Receipt
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="hidden md:block rounded-xl bg-soft overflow-x-auto">
        <table className="w-full text-sm" data-testid="partner-payouts-table">
          <thead className="bg-white text-[11px] tracking-wider text-muted-foreground">
            <tr>
              <SortableColumnHeader label="Month" className="text-left p-3" {...sorted.header("month")} />
              <SortableColumnHeader label="Gross" align="right" className="text-right p-3" {...sorted.header("gross")} />
              <SortableColumnHeader label="Expenses" align="right" className="text-right p-3" {...sorted.header("expenses")} />
              <SortableColumnHeader label="Net" align="right" className="text-right p-3" {...sorted.header("net")} />
              <SortableColumnHeader label="Fee" align="right" className="text-right p-3" {...sorted.header("fee")} />
              <SortableColumnHeader label="Payout" align="right" className="text-right p-3" {...sorted.header("payout")} />
              <SortableColumnHeader label="Status" className="text-left p-3" {...sorted.header("status")} />
              <th className="p-3">Receipt</th>
            </tr>
          </thead>
          <tbody>
            {sorted.rows.map((p) => {
              const amounts = payoutRowAmounts(p, financials.splitPct);
              const status = payoutStatusLabel(p.status);
              return (
                <tr
                  key={p.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`${payoutMonthLabel(p.periodStart)} payment`}
                  className="border-t border-border cursor-pointer hover:bg-white/70 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-inset"
                  data-testid="partner-payout-row"
                  onClick={() => setOpenId(p.id)}
                  onKeyDown={(e) => rowKey(e, p.id)}
                >
                  <td className="p-3 font-medium">{payoutMonthLabel(p.periodStart)}</td>
                  <td className="p-3 text-right tabular-nums">{payoutMoney(amounts.gross)}</td>
                  <td className="p-3 text-right tabular-nums text-muted-foreground">{payoutMoney(amounts.expenses)}</td>
                  <td className="p-3 text-right tabular-nums">{payoutMoney(amounts.net)}</td>
                  <td className="p-3 text-right tabular-nums">{feeLabel(amounts.feePct)}</td>
                  <td className="p-3 text-right tabular-nums font-medium">{payoutMoney(amounts.payout)}</td>
                  <td className="p-3"><StatusBadge status={status} /></td>
                  <td className="p-3 text-right">
                    {p.hasReceipt ? (
                      <button
                        type="button"
                        className="text-xs text-real-red underline"
                        data-testid="partner-payout-receipt"
                        onClick={(e) => receiptClick(e, p.id)}
                      >
                        Receipt
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Sheet open={!!open} onOpenChange={(next) => { if (!next) setOpenId(null); }}>
        <SheetContent
          side="right"
          className="w-full sm:max-w-md overflow-y-auto bg-white"
          data-testid="partner-payout-drawer"
        >
          {open ? (
            <PayoutDrawer
              payout={open}
              financials={financials}
              vehicleById={vehicleById}
              onOpenReceipt={onOpenReceipt}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const variant = status === "Paid" ? "success" : status === "Pending" ? "pending" : "white";
  return (
    <Badge variant={variant} data-testid="partner-payout-status" className="font-medium">
      {status}
    </Badge>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={`text-right tabular-nums ${strong ? "font-medium" : ""}`}>{value}</dd>
    </>
  );
}

function PayoutDrawer({
  payout,
  financials,
  vehicleById,
  onOpenReceipt,
}: {
  payout: PartnerFinancials["payouts"][number];
  financials: PartnerFinancials;
  vehicleById: Map<string, PartnerPortalVehicle>;
  onOpenReceipt: (payoutId: string) => void;
}) {
  const amounts = payoutRowAmounts(payout, financials.splitPct);
  const month = payoutMonthLabel(payout.periodStart);
  const method = payoutMethodLabel(payout.method);
  const status = payoutStatusLabel(payout.status);
  const earnings: PayoutVehicleEarning[] = payout.vehicleEarnings ?? [];
  const items: PayoutExpenseItem[] = payout.expenseItems ?? expensesInPeriod(financials.expenses, payout.periodStart, payout.periodEnd);

  return (
    <>
      <SheetHeader className="text-left pr-8">
        <SheetTitle>{month}</SheetTitle>
        <SheetDescription asChild>
          <div className="flex items-center gap-2">
            <StatusBadge status={status} />
            <span>Payment Details</span>
          </div>
        </SheetDescription>
      </SheetHeader>

      <div className="mt-6 space-y-6 text-sm">
        <section>
          <h3 className="text-[11px] tracking-wider text-muted-foreground mb-2">Period</h3>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5">
            <dt className="text-muted-foreground">Date Range</dt>
            <dd className="text-right">{payoutDateLabel(payout.periodStart)} to {payoutDateLabel(payout.periodEnd)}</dd>
            <dt className="text-muted-foreground">Paid Date</dt>
            <dd className="text-right">{status === "Paid" ? payoutDateLabel(payout.paidAt) : "Not Paid Yet"}</dd>
            {method ? (
              <>
                <dt className="text-muted-foreground">Payout Method</dt>
                <dd className="text-right">{method}</dd>
              </>
            ) : null}
          </dl>
        </section>

        <section>
          <h3 className="text-[11px] tracking-wider text-muted-foreground mb-2">Breakdown</h3>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5">
            <dt className="text-muted-foreground">Gross</dt>
            <dd className="text-right tabular-nums">{payoutMoney(amounts.gross)}</dd>
            <dt className="text-muted-foreground">Expenses</dt>
            <dd className="text-right tabular-nums">{payoutMoney(amounts.expenses)}</dd>
            <dt className="text-muted-foreground">Net</dt>
            <dd className="text-right tabular-nums">{payoutMoney(amounts.net)}</dd>
            <dt className="text-muted-foreground">Fee</dt>
            <dd className="text-right tabular-nums">{feeLabel(amounts.feePct)}</dd>
            <dt className="font-medium">Payout</dt>
            <dd className="text-right tabular-nums font-medium">{payoutMoney(amounts.payout)}</dd>
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">
            {amounts.model === "after_expenses"
              ? "Fee is the management percentage applied to Net (Gross minus Expenses)."
              : "Amounts are from the payout statement. The receipt is the final record."}
          </p>
        </section>

        {earnings.length > 0 && (
          <section>
            <h3 className="text-[11px] tracking-wider text-muted-foreground mb-2">Earnings Per Vehicle</h3>
            <ul className="space-y-2">
              {earnings.map((e) => {
                const v = vehicleById.get(e.vehicleId);
                const photo = resolvePhotoUrl(v?.photoPath ?? null);
                const identity = formatVehicleIdentityLine({
                  license_plate: e.plate ?? v?.plate,
                  vin: e.vin ?? v?.vin,
                });
                const last6 = vinLast6(e.vin ?? v?.vin);
                return (
                  <li key={e.vehicleId} className="rounded-lg border border-border bg-soft p-3 flex items-center gap-3" data-testid="partner-payout-vehicle">
                    <div className="h-12 w-16 rounded bg-white overflow-hidden shrink-0">
                      {photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium truncate">{e.label}</div>
                      <div className="text-xs text-muted-foreground">
                        {identity || (last6 ? `VIN …${last6}` : "")}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="tabular-nums font-medium">{payoutMoney(e.grossRent)}</div>
                      <div className="text-xs text-muted-foreground">Gross</div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section>
          <h3 className="text-[11px] tracking-wider text-muted-foreground mb-2">Expense Line Items</h3>
          {items.length === 0 ? (
            <p className="text-muted-foreground">No expense line items are listed for this period.</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border overflow-hidden">
              {items.map((item) => (
                <li key={item.id} className="bg-white px-3 py-2 flex items-start justify-between gap-3" data-testid="partner-payout-expense">
                  <div className="min-w-0">
                    <div className="font-medium">{item.label}</div>
                    <div className="text-xs text-muted-foreground">
                      {payoutDateLabel(item.date)}
                      {item.vehicleLabel ? ` · ${item.vehicleLabel}` : ""}
                    </div>
                  </div>
                  <div className="text-right tabular-nums shrink-0">{payoutMoney(item.amount)}</div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {payout.hasReceipt ? (
          <button
            type="button"
            className="rounded-lg bg-real-red px-4 py-2.5 text-sm font-medium text-white"
            data-testid="partner-payout-receipt-download"
            onClick={() => onOpenReceipt(payout.id)}
          >
            Download Receipt
          </button>
        ) : null}
      </div>
    </>
  );
}
