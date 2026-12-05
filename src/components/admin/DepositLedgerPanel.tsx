import { useEffect, useState } from "react";
import { rowNav } from "@/lib/row-click";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { AdminTableScroll } from "./AdminTableScroll";
import { LinkedVehicleCell } from "./VehicleCell";
import { getDepositLedger } from "@/lib/deposit-ledger.functions";
import { DEPOSIT_LEDGER_OFF, DEPOSIT_RETURNS_DUE_ENABLED, DEPOSIT_RETURNS_DUE_OFF } from "@/lib/deposit-ledger-flag";
import { DEPOSIT_STATE_LABEL, STRIPE_CHECK_UNAVAILABLE, depositLedgerToCsv, type DepositLedgerReport } from "@/lib/deposit-ledger";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";

/**
 * Read-only. Download CSV is built in the browser from the rows on screen.
 * Mounted only while DEPOSIT_LEDGER_ENABLED is true.
 */

type Load = { kind: "loading" } | { kind: "unavailable"; reason: string } | { kind: "ready"; report: DepositLedgerReport };

const money = (cents: number | null) => (cents == null ? "—" : (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" }));

export function DepositLedgerPanel() {
  const read = useServerFn(getDepositLedger);
  const [closedOnly, setClosedOnly] = useState(false);
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  useEffect(() => {
    let cancelled = false;
    const data = DEPOSIT_RETURNS_DUE_ENABLED && closedOnly ? { closedOnly: true } : undefined;
    void read({ data })
      .then((result) => {
        if (cancelled) return;
        if (result.status === "unavailable") setLoad({ kind: "unavailable", reason: result.reason });
        else setLoad({ kind: "ready", report: result.report });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : "";
        const reason = message === DEPOSIT_LEDGER_OFF || message === DEPOSIT_RETURNS_DUE_OFF ? message : "Fee Ledger could not be loaded";
        setLoad({ kind: "unavailable", reason });
      });
    return () => {
      cancelled = true;
    };
  }, [read, closedOnly]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Fee Ledger</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Reservation fees by renter. Reservation fees held and refunds due in the next 7 days are Eastern Time totals of what remains. Stripe captured and Stripe refunded are a read-only cross-check. A difference is evidence only. This screen does not refund a reservation fee.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {DEPOSIT_RETURNS_DUE_ENABLED && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={closedOnly}
                onChange={(event) => {
                  setLoad({ kind: "loading" });
                  setClosedOnly(event.target.checked);
                }}
              />
              Closed Rentals Only
            </label>
          )}
          {load.kind === "ready" && load.report.warnings.length === 0 && load.report.heldCents != null && (
            <button type="button" onClick={() => downloadCsv(load.report)} className="rounded-md border px-3 py-1.5 text-[12px] font-medium">
              Download CSV
            </button>
          )}
        </div>
      </div>
      {load.kind === "loading" && <p className="text-sm text-muted-foreground">Loading Fee Ledger…</p>}
      {load.kind === "unavailable" && <p className="text-sm text-muted-foreground">{load.reason}</p>}
      {load.kind === "ready" && <Report report={load.report} />}
    </div>
  );
}

function Report({ report }: { report: DepositLedgerReport }) {
  const navigate = useNavigate();
  const sorted = useTableSort(report.rows, {
    renter: { kind: "text", get: (row) => row.renter },
    vehicle: { kind: "text", get: (row) => vehicleSortText({ label: row.vehicle === "—" || row.vehicle === "Unknown" ? null : row.vehicle }) },
    rental: { kind: "status", get: (row) => row.rentalStatus },
    expected: { kind: "number", get: (row) => row.expectedCents, firstDir: "desc" },
    collected: { kind: "number", get: (row) => row.collectedCents, firstDir: "desc" },
    state: { kind: "status", get: (row) => (row.state === "unknown" ? null : DEPOSIT_STATE_LABEL[row.state]) },
    days: { kind: "number", get: (row) => row.daysSinceClose, firstDir: "desc" },
    captured: { kind: "number", get: (row) => row.stripeCapturedCents, firstDir: "desc" },
    refunded: { kind: "number", get: (row) => row.stripeRefundedCents, firstDir: "desc" },
    evidence: { kind: "text", get: (row) => (row.evidence.length ? row.evidence.join(" ") : null) },
  });
  const stripeDown = report.stripeCheck === "unavailable";
  if (report.warnings.length > 0 || report.heldCents == null || report.dueBackCents == null) {
    return (
      <div className="space-y-2">
        {report.warnings.map((warning) => (
          <p key={warning} className="text-sm text-[#D03020]">{warning}</p>
        ))}
        {stripeDown && <p className="text-sm text-[#D03020]">{STRIPE_CHECK_UNAVAILABLE}</p>}
      </div>
    );
  }
  return (
    <div className="space-y-6">
      {stripeDown && <p className="text-sm text-[#D03020]">{STRIPE_CHECK_UNAVAILABLE}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Total label="Reservation Fees Held" cents={report.heldCents} />
        <Total label="Refunds Due In The Next 7 Days" cents={report.dueBackCents} detail={`Through ${report.dueThrough}, Eastern Time`} />
      </div>
      {report.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No Reservation Fees.</p>
      ) : (
        <AdminTableScroll>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <SortableColumnHeader label="Renter" className="py-2 pr-3 font-medium" {...sorted.header("renter")} />
                <SortableColumnHeader label="Vehicle" className="py-2 pr-3 font-medium" {...sorted.header("vehicle")} />
                <SortableColumnHeader label="Rental Status" className="py-2 pr-3 font-medium" {...sorted.header("rental")} />
                <SortableColumnHeader label="Expected" className="py-2 pr-3 font-medium" {...sorted.header("expected")} />
                <SortableColumnHeader label="Collected" className="py-2 pr-3 font-medium" {...sorted.header("collected")} />
                <SortableColumnHeader label="State" className="py-2 pr-3 font-medium" {...sorted.header("state")} />
                {DEPOSIT_RETURNS_DUE_ENABLED && <SortableColumnHeader label="Days Since Close" className="py-2 pr-3 font-medium" {...sorted.header("days")} />}
                <SortableColumnHeader label="Stripe Captured" className="py-2 pr-3 font-medium" {...sorted.header("captured")} />
                <SortableColumnHeader label="Stripe Refunded" className="py-2 pr-3 font-medium" {...sorted.header("refunded")} />
                <SortableColumnHeader label="Evidence" className="py-2 pr-3 font-medium" {...sorted.header("evidence")} />
              </tr>
            </thead>
            <tbody>
              {sorted.rows.map((row, index) => (
                <tr key={`${row.rentalId ?? "none"}-${row.applicationId ?? index}`} {...rowNav(navigate, row.applicationId ? { tab: "drivers", id: row.applicationId } : row.vehicleId ? { tab: "vehicles", id: row.vehicleId } : null, "border-b align-top")}>
                  <td className="py-2 pr-3">{row.applicationId ? <Link to="/admin" search={{ tab: "drivers", id: row.applicationId }} className="underline">{row.renter}</Link> : row.renter}</td>
                  <td className="py-2 pr-3 align-middle">{row.vehicleId ? <LinkedVehicleCell vehicleId={row.vehicleId} fallback={{ label: row.vehicle === "—" ? null : row.vehicle }} /> : row.vehicle}</td>
                  <td className="py-2 pr-3">{row.rentalId ? <Link to="/admin" search={{ tab: "bookings", view: "past", id: row.rentalId }} className="underline">{row.rentalStatus}</Link> : row.rentalStatus}</td>
                  <td className="py-2 pr-3">{money(row.expectedCents)}</td>
                  <td className="py-2 pr-3">{money(row.collectedCents)}</td>
                  <td className="py-2 pr-3">{DEPOSIT_STATE_LABEL[row.state]}</td>
                  {DEPOSIT_RETURNS_DUE_ENABLED && <td className="py-2 pr-3">{row.daysSinceClose == null ? "—" : String(row.daysSinceClose)}</td>}
                  <td className="py-2 pr-3">{money(row.stripeCapturedCents)}</td>
                  <td className="py-2 pr-3">{money(row.stripeRefundedCents)}</td>
                  <td className="py-2 pr-3">{row.evidence.length ? row.evidence.join(" ") : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminTableScroll>
      )}
      <section className="space-y-1">
        <h2 className="text-lg font-semibold">Not Included</h2>
        {report.omitted.map((line) => (
          <p key={line} className="text-sm text-muted-foreground">{line}</p>
        ))}
      </section>
    </div>
  );
}

function Total({ label, cents, detail }: { label: string; cents: number; detail?: string }) {
  return (
    <section className="rounded-md border px-4 py-3">
      <h2 className="text-sm font-medium text-muted-foreground">{label}</h2>
      <p className="mt-1 text-2xl font-semibold">{money(cents)}</p>
      {detail && <p className="mt-1 text-sm text-muted-foreground">{detail}</p>}
    </section>
  );
}

function downloadCsv(report: DepositLedgerReport) {
  const blob = new Blob([depositLedgerToCsv(report, DEPOSIT_RETURNS_DUE_ENABLED)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "reservation-fee-ledger.csv";
  link.click();
  URL.revokeObjectURL(url);
}
