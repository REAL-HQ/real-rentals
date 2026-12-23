import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarClock, Landmark, PiggyBank, TrendingUp, Wallet } from "lucide-react";
import { formatEarnings } from "@/lib/earnings-hub";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { useTableSort } from "@/lib/use-table-sort";
import { getVehicleRoi } from "@/lib/vehicle-roi.functions";
import { paybackLabel, type VehicleRoiReport, type VehicleRoiRow, type VehicleRoiSpecialRow } from "@/lib/vehicle-roi";
import { estPaybackLabel, potentialLabel } from "@/lib/vehicle-earning-potential";
import { useActiveVehicleRenters, type VehicleRenterInfo } from "@/lib/use-active-vehicle-renters";
import { KpiCard } from "../KpiCard";
import { SortableColumnHeader } from "../SortableColumnHeader";
import { VehicleRenterCell } from "../VehicleRenterCell";

const money = (cents: number) => formatEarnings(cents, true);

type RoiPreview = VehicleRoiReport;

function SpecialRoiRow({ row }: { row: VehicleRoiSpecialRow }) {
  return (
    <tr className="border-b border-[#F1F1F4] last:border-0" data-testid={row.id === "company" ? "vehicle-roi-company" : "vehicle-roi-archived"}>
      <td className="px-3 py-2 align-middle font-medium">{row.label}</td>
      <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]">{money(row.purchaseCostCents)}</td>
      <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[12rem]">-</td>
      <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]">{money(row.lifetimeRevenueCents)}</td>
      <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]">{money(row.operatingCostsCents)}</td>
      <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]">{money(row.operatingNetCents)}</td>
      <td className={`px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem] ${row.netAfterPurchaseCents < 0 ? "text-[#DC2626]" : ""}`}>{money(row.netAfterPurchaseCents)}</td>
      <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap">-</td>
      <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap">{paybackLabel(row.payback)}</td>
    </tr>
  );
}

export function VehicleRoiPanel({ refreshKey = 0, preview, previewRenters }: {
  refreshKey?: number;
  preview?: RoiPreview;
  previewRenters?: Map<string, VehicleRenterInfo>;
}) {
  const load = useServerFn(getVehicleRoi);
  const liveRenters = useActiveVehicleRenters(!preview);
  const renters = previewRenters ?? liveRenters;
  const q = useQuery({
    queryKey: ["vehicle-roi", refreshKey],
    queryFn: () => load(),
    staleTime: 60_000,
    enabled: !preview,
  });
  const report = preview ?? (q.data?.status === "ready" ? q.data.report : undefined);
  const sorted = useTableSort<VehicleRoiRow, "vehicle" | "purchaseCostCents" | "potential" | "lifetimeRevenueCents" | "operatingCostsCents" | "operatingNetCents" | "netAfterPurchaseCents" | "estPayback" | "payback">(report?.rows ?? [], {
    vehicle: { kind: "text", get: (r) => vehicleSortText({ year: r.year, make: r.make, model: r.model, plate: r.plate, vinLast6: r.vinLast6, label: r.label }) },
    purchaseCostCents: { kind: "number", firstDir: "desc", get: (r) => r.purchaseCostCents },
    potential: { kind: "number", firstDir: "desc", get: (r) => r.potential?.annualCents ?? null },
    lifetimeRevenueCents: { kind: "number", firstDir: "desc", get: (r) => r.lifetimeRevenueCents },
    operatingCostsCents: { kind: "number", firstDir: "desc", get: (r) => r.operatingCostsCents },
    operatingNetCents: { kind: "number", firstDir: "desc", get: (r) => r.operatingNetCents },
    netAfterPurchaseCents: { kind: "number", firstDir: "desc", get: (r) => r.netAfterPurchaseCents },
    estPayback: { kind: "number", firstDir: "asc", get: (r) => r.potential?.monthlyCents ? r.purchaseCostCents / r.potential.monthlyCents : null },
    payback: { kind: "number", firstDir: "desc", get: (r) => r.payback.kind === "none" ? null : r.payback.kind === "paid" ? 1000 : r.payback.pct },
  }, { initial: { key: "purchaseCostCents", dir: "desc" } });
  const rows = sorted.rows;
  const totals = report?.totals;
  const netTone = (totals?.netAfterPurchaseCents ?? 0) >= 0 ? "green" as const : "red" as const;
  const operatingTone = (totals?.operatingNetCents ?? 0) >= 0 ? "green" as const : "red" as const;
  const paybackHint = totals?.purchaseCostCents
    ? `${Math.round((totals.operatingNetCents / totals.purchaseCostCents) * 1000) / 10}% Payback`
    : undefined;

  return (
    <section className="space-y-3" data-testid="vehicle-roi">
      {!preview && q.isError ? <p className="text-sm text-[#D03020]">Could Not Load ROI.</p> : null}
      {!preview && q.data?.status === "unavailable" ? <p className="text-sm text-[#D03020]">{q.data.reason}</p> : null}
      {!report && q.isLoading ? <p className="text-sm text-[#55555E]">Loading</p> : null}
      {report && totals ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="vehicle-roi-cards">
            <KpiCard title="Total Invested" value={money(totals.purchaseCostCents)} icon={Landmark} tone="blue" testId="vehicle-roi-invested" />
            <KpiCard title="Annual Potential" value={money(totals.annualPotentialCents)} icon={CalendarClock} tone="blue" testId="vehicle-roi-potential" />
            <KpiCard title="Lifetime Revenue" value={money(totals.lifetimeRevenueCents)} icon={Wallet} tone="green" testId="vehicle-roi-revenue" />
            <KpiCard title="Operating Net" value={money(totals.operatingNetCents)} icon={TrendingUp} tone={operatingTone} testId="vehicle-roi-operating" />
            <KpiCard title="Net Profit" value={money(totals.netAfterPurchaseCents)} hint={paybackHint === "-" ? undefined : paybackHint} icon={PiggyBank} tone={netTone} testId="vehicle-roi-net" />
          </div>
          {rows.length === 0 && !report.archived && !report.company ? <p className="rounded-xl border border-border bg-white p-6 text-center text-sm text-[#55555E]">No Vehicles Yet</p> : (
            <div className="overflow-x-auto rounded-xl border border-border bg-white">
              <table className="w-full min-w-[1280px] text-[13px]">
                <thead>
                  <tr className="border-b border-border text-left text-[12px] text-muted-foreground">
                    <SortableColumnHeader label="Vehicle" className="px-3 py-2 font-medium" {...sorted.header("vehicle")} />
                    <SortableColumnHeader label="Invested" align="center" className="px-3 py-2 text-center font-medium" {...sorted.header("purchaseCostCents")} />
                    <SortableColumnHeader label="Potential" align="center" className="px-3 py-2 text-center font-medium" {...sorted.header("potential")} />
                    <SortableColumnHeader label="Lifetime Revenue" align="center" className="px-3 py-2 text-center font-medium" {...sorted.header("lifetimeRevenueCents")} />
                    <SortableColumnHeader label="Operating Costs" align="center" className="px-3 py-2 text-center font-medium" {...sorted.header("operatingCostsCents")} />
                    <SortableColumnHeader label="Operating Net" align="center" className="px-3 py-2 text-center font-medium" {...sorted.header("operatingNetCents")} />
                    <SortableColumnHeader label="Net Profit" align="center" className="px-3 py-2 text-center font-medium" {...sorted.header("netAfterPurchaseCents")} />
                    <SortableColumnHeader label="Est. Payback" align="center" className="px-3 py-2 text-center font-medium" {...sorted.header("estPayback")} />
                    <SortableColumnHeader label="Payback" align="center" className="px-3 py-2 text-center font-medium" {...sorted.header("payback")} />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const renter = renters.get(r.id);
                    return (
                      <tr key={r.id} className="border-b border-[#F1F1F4] last:border-0" data-testid="vehicle-roi-row">
                        <td className="px-3 py-2 align-middle">
                          <VehicleRenterCell
                            vehicleId={preview ? null : r.id}
                            vehicle={{ year: r.year, make: r.make, model: r.model, plate: r.plate, vinLast6: r.vinLast6, label: r.label }}
                            thumbnailPath={r.thumbnailPath}
                            renterName={renter?.name ?? null}
                            renterId={renter?.renterId ?? null}
                            duration={renter?.duration ?? null}
                          />
                        </td>
                        <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]" data-testid="vehicle-roi-purchase">{money(r.purchaseCostCents)}</td>
                        <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[14rem]" data-testid="vehicle-roi-potential-cell">{potentialLabel(r.potential)}</td>
                        <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]">{money(r.lifetimeRevenueCents)}</td>
                        <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]">{money(r.operatingCostsCents)}</td>
                        <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]">{money(r.operatingNetCents)}</td>
                        <td className={`px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem] ${r.netAfterPurchaseCents < 0 ? "text-[#DC2626]" : ""}`}>{money(r.netAfterPurchaseCents)}</td>
                        <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap">{estPaybackLabel(r.purchaseCostCents, r.potential?.monthlyCents)}</td>
                        <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap">{paybackLabel(r.payback)}</td>
                      </tr>
                    );
                  })}
                  {report.archived ? <SpecialRoiRow row={report.archived} /> : null}
                  {report.company ? <SpecialRoiRow row={report.company} /> : null}
                </tbody>
                <tfoot>
                  <tr className="border-t border-border font-semibold" data-testid="vehicle-roi-total">
                    <td className="px-3 py-3">Total</td>
                    <td className="px-3 py-3 text-center tabular-nums whitespace-nowrap">{money(totals.purchaseCostCents)}</td>
                    <td className="px-3 py-3 text-center tabular-nums whitespace-nowrap">{money(totals.annualPotentialCents)}</td>
                    <td className="px-3 py-3 text-center tabular-nums whitespace-nowrap">{money(totals.lifetimeRevenueCents)}</td>
                    <td className="px-3 py-3 text-center tabular-nums whitespace-nowrap">{money(totals.operatingCostsCents)}</td>
                    <td className="px-3 py-3 text-center tabular-nums whitespace-nowrap">{money(totals.operatingNetCents)}</td>
                    <td className="px-3 py-3 text-center tabular-nums whitespace-nowrap">{money(totals.netAfterPurchaseCents)}</td>
                    <td className="px-3 py-3 text-center tabular-nums whitespace-nowrap">-</td>
                    <td className="px-3 py-3 text-center tabular-nums whitespace-nowrap">{paybackLabel(totals.payback)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
