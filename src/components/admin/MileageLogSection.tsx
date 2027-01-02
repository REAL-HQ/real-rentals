import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Gauge, Route as RouteIcon, ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { FUEL_LEVELS, milesLabel, type MileageReport } from "@/lib/mileage-log";
import { getVehicleMileage, recordRentalOdometer, type MileageResponse } from "@/lib/mileage-log.functions";
import { fmtDate } from "@/lib/date-format";
import { KpiCard } from "./KpiCard";
import { SectionCard } from "./ui";
import { DatePickerInput } from "@/components/ui/date-picker-input";

const TH = "px-3 py-2 text-center text-[11px] font-medium uppercase tracking-wide text-[#6B6B75] whitespace-nowrap";
const TD = "px-3 py-2 text-center tabular-nums whitespace-nowrap align-top";
const num = (n: number | null | undefined) => (n == null ? "-" : Math.round(n).toLocaleString("en-US"));
const day = (d: string | null) => (d ? fmtDate(d) : "-");

/**
 * Mileage Log on the vehicle profile (Dolmar t1546u): odometer at purchase,
 * odometer and fuel at every pickup and return, miles per renter, per calendar
 * year and since purchase.
 */
export function MileageLogSection({ vehicleId, canEdit, preview }: { vehicleId: string; canEdit: boolean; preview?: MileageResponse }) {
  const load = useServerFn(getVehicleMileage);
  const q = useQuery({ queryKey: ["vehicle-mileage", vehicleId], queryFn: () => load({ data: { vehicleId } }), enabled: !preview, staleTime: 60_000 });
  const res = preview ?? q.data;
  const [logging, setLogging] = useState(false);
  return (
    <SectionCard title="Mileage" icon={<Gauge className="w-4 h-4" strokeWidth={1.75} />} right={canEdit && res?.status === "ready" && res.rentals.length ? (
      <button type="button" onClick={() => setLogging((x) => !x)} className="text-[12px] font-medium text-[#111114] underline-offset-2 hover:underline whitespace-nowrap" data-testid="mileage-log-reading">Log Reading</button>
    ) : null}>
      {!res ? <div className="text-[13px] text-[#9A9AA3]">Loading</div> : res.status !== "ready" ? (
        <div className="text-[13px] text-[#9A9AA3]">{res.reason}</div>
      ) : (
        <div data-testid="mileage-log" className="space-y-4">
          <MileageCards report={res.report} />
          {logging ? <LogReadingForm vehicleId={vehicleId} rentals={res.rentals} onDone={() => setLogging(false)} /> : null}
          <RentalMilesTable report={res.report} />
          <YearMilesTable report={res.report} />
        </div>
      )}
    </SectionCard>
  );
}

function MileageCards({ report }: { report: MileageReport }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <KpiCard title="At Purchase" tone="neutral" icon={ShoppingCart} value={milesLabel(report.purchaseOdometer)} testId="mileage-purchase" />
      <KpiCard title="Latest" tone="blue" icon={Gauge} value={milesLabel(report.latestOdometer)} testId="mileage-latest" />
      <KpiCard title="Since Purchase" tone="green" icon={RouteIcon} value={milesLabel(report.sincePurchase)} testId="mileage-since" />
    </div>
  );
}

function RentalMilesTable({ report }: { report: MileageReport }) {
  if (!report.stints.length) return <div className="text-[13px] text-[#9A9AA3]">No Rentals Yet</div>;
  return (
    <div className="overflow-x-auto rounded-lg border border-[#EDEDF0]">
      <table className="w-full text-[13px]" data-testid="mileage-rentals">
        <thead className="bg-[#FAFAFB]"><tr>
          <th className={TH}>Renter</th><th className={TH}>Start</th><th className={TH}>End</th>
          <th className={TH}>Pickup Odometer</th><th className={TH}>Return Odometer</th><th className={TH}>Fuel</th><th className={TH}>Miles</th>
        </tr></thead>
        <tbody>
          {report.stints.map((s) => (
            <tr key={s.rentalId + (s.start ?? "")} className="border-t border-[#F1F1F4]">
              <td className="px-3 py-2 text-center align-top whitespace-nowrap font-medium">{s.renter ?? "Unknown"}</td>
              <td className={TD}>{day(s.start)}</td>
              <td className={TD}>{s.end ? day(s.end) : "Current"}</td>
              <td className={TD}>{num(s.startOdometer)}</td>
              <td className={TD}>{s.soFar ? <>{num(s.endOdometer)}<div className="text-[11px] text-[#9A9AA3]">Latest</div></> : num(s.endOdometer)}</td>
              <td className={TD}>{s.startFuel || s.endFuel ? `${s.startFuel ?? "-"} / ${s.endFuel ?? "-"}` : "-"}</td>
              <td className={`${TD} font-medium`}>{s.soFar ? <>{num(s.miles)}<div className="text-[11px] font-normal text-[#9A9AA3]">So Far</div></> : num(s.miles)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function YearMilesTable({ report }: { report: MileageReport }) {
  const years = [...new Set([...report.years.map((y) => y.year), ...report.renterYears.map((r) => r.year)])].sort((a, b) => b - a);
  if (!years.length) return null;
  return (
    <div className="overflow-x-auto rounded-lg border border-[#EDEDF0]">
      <table className="w-full text-[13px]" data-testid="mileage-years">
        <thead className="bg-[#FAFAFB]"><tr>
          <th className={TH}>Year</th><th className={TH}>Miles</th><th className={TH}>Renter Miles</th><th className={TH}>Renters</th>
        </tr></thead>
        <tbody>
          {years.map((y) => {
            const row = report.years.find((x) => x.year === y);
            const renters = report.renterYears.filter((r) => r.year === y);
            const renterTotal = renters.reduce((n, r) => n + r.miles, 0);
            return (
              <tr key={y} className="border-t border-[#F1F1F4]">
                <td className={TD}>{y}</td>
                <td className={TD}>{row?.miles != null ? <>{num(row.miles)}{row.estimated ? <div className="text-[11px] text-[#9A9AA3]">Est.</div> : null}</> : "-"}</td>
                <td className={TD}>{renters.length ? num(renterTotal) : "-"}</td>
                <td className="px-3 py-2 text-center align-top">
                  {renters.length ? renters.map((r) => <div key={r.renter} className="whitespace-nowrap">{r.renter} <span className="tabular-nums text-[#6B6B75]">{num(r.miles)}</span></div>) : "-"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function LogReadingForm({ vehicleId, rentals, onDone }: { vehicleId: string; rentals: { id: string; renter: string | null; start: string | null }[]; onDone: () => void }) {
  const save = useServerFn(recordRentalOdometer);
  const qc = useQueryClient();
  const [rentalId, setRentalId] = useState(rentals[0]?.id ?? "");
  const [kind, setKind] = useState<"pickup" | "return">("pickup");
  const [mileage, setMileage] = useState("");
  const [fuel, setFuel] = useState<string>("");
  const [on, setOn] = useState(new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const miles = Number(mileage.replace(/[^0-9]/g, ""));
    if (!rentalId || !Number.isFinite(miles) || !mileage) { toast.error("Enter The Odometer"); return; }
    setBusy(true);
    try {
      const r = await save({ data: { rentalId, vehicleId, kind, mileage: miles, fuelLevel: (fuel || null) as never, observedOn: on } });
      if (!r.ok) { toast.error(r.error); return; }
      toast.success("Reading Saved");
      await qc.invalidateQueries({ queryKey: ["vehicle-mileage", vehicleId] });
      onDone();
    } finally { setBusy(false); }
  };
  const input = "h-9 rounded-md border border-[#E5E7EB] bg-white px-2 text-[13px]";
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border border-[#EDEDF0] bg-[#FAFAFB] p-3" data-testid="mileage-form">
      <label className="flex flex-col gap-1 text-[11px] text-[#6B6B75]">Rental
        <select className={input} value={rentalId} onChange={(e) => setRentalId(e.target.value)}>
          {rentals.map((r) => <option key={r.id} value={r.id}>{(r.renter ?? "Unknown") + (r.start ? " · " + fmtDate(r.start) : "")}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[11px] text-[#6B6B75]">Type
        <select className={input} value={kind} onChange={(e) => setKind(e.target.value as "pickup" | "return")}><option value="pickup">Pickup</option><option value="return">Return</option></select>
      </label>
      <label className="flex flex-col gap-1 text-[11px] text-[#6B6B75]">Odometer
        <input className={`${input} w-28 tabular-nums`} inputMode="numeric" value={mileage} onChange={(e) => setMileage(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-[11px] text-[#6B6B75]">Fuel
        <select className={input} value={fuel} onChange={(e) => setFuel(e.target.value)}><option value="">-</option>{FUEL_LEVELS.map((f) => <option key={f} value={f}>{f}</option>)}</select>
      </label>
      <label className="flex flex-col gap-1 text-[11px] text-[#6B6B75]">Date
        <DatePickerInput type="date" className={input} value={on} onChange={(e) => setOn(e.target.value)} />
      </label>
      <button type="button" disabled={busy} onClick={submit} className="h-9 rounded-md bg-[#111114] px-3 text-[13px] font-medium text-white disabled:opacity-50">Save</button>
    </div>
  );
}
