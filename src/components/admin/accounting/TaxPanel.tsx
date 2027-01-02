import { useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, Landmark, PiggyBank, Receipt, Settings2, Wallet } from "lucide-react";
import { toast } from "sonner";
import {
  DEPRECIATION_METHODS,
  METHOD_LABELS,
  taxCsvRows,
  taxRow,
  taxTotals,
  taxYearsFor,
  type DepreciationMethod,
  type DepreciationSettings,
} from "@/lib/depreciation";
import { getDepreciation, saveCarDepreciation, saveDepreciationSettings, type DepreciationResponse, type TaxCar } from "@/lib/depreciation.functions";
import { useActiveVehicleRenters, type VehicleRenterInfo } from "@/lib/use-active-vehicle-renters";
import { fmtDate } from "@/lib/date-format";
import { KpiCard } from "../KpiCard";
import { VehicleRenterCell } from "../VehicleRenterCell";
import { downloadText, toCsv } from "./TableBits";
import { DatePickerInput } from "@/components/ui/date-picker-input";

const usd = (n: number | null | undefined) => (n == null ? "-" : n.toLocaleString("en-US", { style: "currency", currency: "USD" }));
const TH = "px-3 py-2.5 text-center text-[11px] font-medium uppercase tracking-wide text-[#6B6B75] whitespace-nowrap";
const TD = "px-3 py-2.5 text-center tabular-nums whitespace-nowrap align-top min-w-[8.5rem]";

/**
 * Earnings > Tax (Dolmar t1546u): depreciation estimate per car for the CPA.
 * Cost basis = purchase + onboarding (same rows as ROI). Figures are estimates.
 */
export function TaxPanel({ preview, previewRenters, today }: { preview?: DepreciationResponse; previewRenters?: Map<string, VehicleRenterInfo>; today?: string }) {
  const load = useServerFn(getDepreciation);
  const q = useQuery({ queryKey: ["depreciation"], queryFn: () => load(), enabled: !preview, staleTime: 60_000 });
  const liveRenters = useActiveVehicleRenters(!preview);
  const renters = previewRenters ?? liveRenters;
  const res = preview ?? q.data;
  const thisYear = Number((today ?? new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })).slice(0, 4));
  const [year, setYear] = useState<number | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const ready = res?.status === "ready" ? res : null;
  const years = useMemo(() => (ready ? taxYearsFor(ready.cars, thisYear) : [thisYear]), [ready, thisYear]);
  // Through January the default is last year, the return being filed.
  const defaultYear = years.includes(thisYear - 1) && (today ?? new Date().toISOString()).slice(5, 7) === "01" ? thisYear - 1 : thisYear;
  const taxYear = year ?? defaultYear;
  const rows = useMemo(() => (ready ? ready.cars.map((c) => ({ car: c, row: taxRow(c, taxYear, ready.settings) })) : []), [ready, taxYear]);
  const totals = taxTotals(rows.map((r) => r.row));

  if (!res) return <div className="py-10 text-center text-[13px] text-[#9A9AA3]">Loading</div>;
  if (res.status !== "ready") return <div className="py-10 text-center text-[13px] text-[#9A9AA3]">{res.reason}</div>;

  const exportCsv = () => downloadText(`depreciation-estimate-${taxYear}.csv`, toCsv(taxCsvRows(rows.map((r) => r.row), taxYear, res.settings)));

  return (
    <section className="space-y-5" data-testid="tax-panel">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard title="Cost Basis" tone="blue" icon={Landmark} value={usd(totals.basis)} testId="tax-basis" />
        <KpiCard title={`${taxYear} Depreciation`} tone="green" icon={Receipt} value={usd(totals.deduction)} testId="tax-deduction" />
        <KpiCard title="Accumulated" tone="blue" icon={PiggyBank} value={usd(totals.accumulated)} testId="tax-accumulated" />
        <KpiCard title="Remaining Basis" tone="neutral" icon={Wallet} value={usd(totals.remaining)} testId="tax-remaining" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select value={taxYear} onChange={(e) => setYear(Number(e.target.value))} className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 text-[13px]" data-testid="tax-year">
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <span className="rounded-full border border-[#FDE047] bg-[#FEF9C3] px-2.5 py-1 text-[11px] font-medium text-[#A16207] whitespace-nowrap" data-testid="tax-estimate">Estimate</span>
        <div className="ml-auto flex items-center gap-2">
          {res.canEditSettings ? (
            <button type="button" onClick={() => setShowSettings((x) => !x)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-[13px] whitespace-nowrap" data-testid="tax-settings-toggle">
              <Settings2 className="h-3.5 w-3.5" /> Settings
            </button>
          ) : null}
          <button type="button" onClick={exportCsv} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-[13px] whitespace-nowrap" data-testid="tax-export">
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
        </div>
      </div>

      {showSettings ? <TaxSettings settings={res.settings} /> : null}

      <div className="overflow-x-auto rounded-xl border border-[#EDEDF0] bg-white">
        <table className="w-full text-[13px]" data-testid="tax-table">
          <thead className="bg-[#FAFAFB]"><tr>
            <th className={`${TH} text-left`}>Vehicle</th>
            <th className={TH}>In Service</th>
            <th className={TH}>Method</th>
            <th className={TH}>Cost Basis</th>
            <th className={TH}>{taxYear}</th>
            <th className={TH}>Accumulated</th>
            <th className={TH}>Remaining</th>
          </tr></thead>
          <tbody>
            {rows.map(({ car, row }) => {
              const renter = renters.get(car.vehicleId);
              return (
                <tr key={car.vehicleId} className="border-t border-[#F1F1F4]" data-testid="tax-row">
                  <td className="px-3 py-2.5 align-top min-w-[16rem]">
                    <VehicleRenterCell
                      vehicleId={preview ? null : car.vehicleId}
                      vehicle={{ year: car.year, make: car.make, model: car.model, plate: car.plate, vinLast6: car.vinLast6, label: car.label }}
                      thumbnailPath={car.thumbnailPath}
                      renterName={renter?.name ?? null}
                      renterId={renter?.renterId ?? null}
                      duration={renter?.duration ?? null}
                    />
                  </td>
                  <td className={TD}>
                    <InServiceCell car={car} editable={res.migrated} />
                  </td>
                  <td className={TD}>
                    <MethodCell car={car} editable={res.migrated} />
                  </td>
                  <td className={TD}>
                    {usd(row.basis)}
                    {car.onboarding > 0 ? <div className="text-[11px] text-[#9A9AA3]">Incl. {usd(car.onboarding)} Onboarding</div> : null}
                  </td>
                  <td className={`${TD} font-medium text-[#15803D]`}>{row.missing ? <span className="text-[#A16207] font-normal">Needs {row.missing}</span> : usd(row.deduction)}</td>
                  <td className={TD}>{usd(row.accumulated)}</td>
                  <td className={TD}>{usd(row.remaining)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot><tr className="border-t border-[#EDEDF0] bg-[#FAFAFB] font-semibold">
            <td className="px-3 py-2.5 text-left">Total</td><td className={TD} /><td className={TD} />
            <td className={TD}>{usd(totals.basis)}</td><td className={`${TD} text-[#15803D]`}>{usd(totals.deduction)}</td><td className={TD}>{usd(totals.accumulated)}</td><td className={TD}>{usd(totals.remaining)}</td>
          </tr></tfoot>
        </table>
      </div>
    </section>
  );
}

function useSaveCar() {
  const save = useServerFn(saveCarDepreciation);
  const qc = useQueryClient();
  return async (vehicleId: string, method: DepreciationMethod, inServiceOn: string | null) => {
    const r = await save({ data: { vehicleId, method, inServiceOn } });
    if (!r.ok) { toast.error(r.error); return; }
    await qc.invalidateQueries({ queryKey: ["depreciation"] });
  };
}

function InServiceCell({ car, editable }: { car: TaxCar; editable: boolean }) {
  const save = useSaveCar();
  const sub = car.inServiceSource === "first_rental" ? "First Rental" : car.inServiceSource === "set" ? "Entered" : null;
  if (!editable) return <>{car.inServiceOn ? fmtDate(car.inServiceOn) : "-"}{sub ? <div className="text-[11px] text-[#9A9AA3]">{sub}</div> : null}</>;
  return (
    <>
      <DatePickerInput type="date" defaultValue={car.inServiceSource === "set" ? car.inServiceOn ?? "" : ""} placeholder={car.inServiceOn ?? ""} onChange={(e) => void save(car.vehicleId, car.method, e.target.value || null)} className="h-8 rounded-md border border-[#E5E7EB] px-2 text-[13px]" aria-label="In Service" />
      {sub === "First Rental" ? <div className="text-[11px] text-[#9A9AA3]">First Rental {car.inServiceOn ? fmtDate(car.inServiceOn) : ""}</div> : null}
    </>
  );
}

function MethodCell({ car, editable }: { car: { vehicleId: string; method: DepreciationMethod; inServiceOn: string | null; inServiceSource: string | null }; editable: boolean }) {
  const save = useSaveCar();
  if (!editable) return <>{METHOD_LABELS[car.method]}</>;
  return (
    <select value={car.method} onChange={(e) => void save(car.vehicleId, e.target.value as DepreciationMethod, car.inServiceSource === "set" ? car.inServiceOn : null)} className="h-8 rounded-md border border-[#E5E7EB] bg-white px-2 text-[13px]" aria-label="Method">
      {DEPRECIATION_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
    </select>
  );
}

function TaxSettings({ settings }: { settings: DepreciationSettings }) {
  const save = useServerFn(saveDepreciationSettings);
  const qc = useQueryClient();
  const s = (n: number | null) => (n == null ? "" : String(n));
  const [bonus, setBonus] = useState(s(settings.bonusPct));
  const [caps, setCaps] = useState({ year1: s(settings.caps.year1), year2: s(settings.caps.year2), year3: s(settings.caps.year3), later: s(settings.caps.later) });
  const n = (x: string) => (x.trim() === "" ? null : Number(x.replace(/[^0-9.]/g, "")));
  const submit = async () => {
    const r = await save({ data: { bonusPct: n(bonus), caps: { year1: n(caps.year1), year2: n(caps.year2), year3: n(caps.year3), later: n(caps.later) } } });
    if (!r.ok) { toast.error(r.error); return; }
    toast.success("Saved");
    await qc.invalidateQueries({ queryKey: ["depreciation"] });
  };
  const field = "h-9 w-32 rounded-md border border-[#E5E7EB] bg-white px-2 text-[13px] tabular-nums";
  const L = ({ label, children }: { label: string; children: ReactNode }) => <label className="flex flex-col gap-1 text-[11px] text-[#6B6B75] whitespace-nowrap">{label}{children}</label>;
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[#EDEDF0] bg-[#FAFAFB] p-4" data-testid="tax-settings">
      <L label="Bonus %"><input className={field} value={bonus} onChange={(e) => setBonus(e.target.value)} inputMode="decimal" /></L>
      <L label="Year 1 Cap"><input className={field} value={caps.year1} onChange={(e) => setCaps({ ...caps, year1: e.target.value })} inputMode="decimal" /></L>
      <L label="Year 2 Cap"><input className={field} value={caps.year2} onChange={(e) => setCaps({ ...caps, year2: e.target.value })} inputMode="decimal" /></L>
      <L label="Year 3 Cap"><input className={field} value={caps.year3} onChange={(e) => setCaps({ ...caps, year3: e.target.value })} inputMode="decimal" /></L>
      <L label="Later Cap"><input className={field} value={caps.later} onChange={(e) => setCaps({ ...caps, later: e.target.value })} inputMode="decimal" /></L>
      <button type="button" onClick={() => void submit()} className="h-9 rounded-md bg-[#111114] px-4 text-[13px] font-medium text-white">Save</button>
    </div>
  );
}
