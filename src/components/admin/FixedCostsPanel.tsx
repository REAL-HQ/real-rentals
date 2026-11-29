import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AppSelect } from "@/components/ui/app-select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { rowOpenProps } from "@/lib/row-click";
import { FIXED_COSTS_ENABLED } from "@/lib/fixed-costs-flag";
import { endFixedCost, getFixedCosts, getFixedCostsNet, saveCarOverride, saveFixedCost, type FixedCostsNetResponse, type FixedCostsResponse } from "@/lib/fixed-costs.functions";
import { currentEtMonth, previousMonth } from "@/lib/owner-pnl";
import { FIXED_COSTS_SINCE } from "@/lib/owner-pnl-fixed";
import {
  FIXED_COST_FREQUENCIES,
  FIXED_COSTS_COPY as C,
  FREQUENCY_LABELS,
  KIND_LABELS,
  formatDateUs,
  NET_GOAL_PER_CAR,
  type CarNetRow,
  type CarNetStatus,
  ROW_STATUS_LABELS,
  type FixedCostFrequency,
  type FixedCostItem,
  type FixedCostKind,
  type FixedCostRow,
  type FixedCostScope,
  gpsCarsLabel,
} from "@/lib/fixed-costs";
import { LinkedVehicleCell } from "./VehicleCell";

const money = (n: number | null | undefined) =>
  n == null ? "-" : n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Draft = {
  id: string | null;
  kind: FixedCostKind;
  scope: FixedCostScope;
  vehicleId: string | null;
  rentalId: string | null;
  title: string;
  label: string;
  provider: string;
  amount: string;
  frequency: FixedCostFrequency;
  nextDueOn: string;
  notes: string;
};

function draftFromRow(row: FixedCostRow): Draft {
  // A row priced by the default is filled with its own line, not by editing the default.
  const own = row.status !== "default" && row.status !== "missing" && row.status !== "fleet";
  return {
    id: own ? row.itemId : null,
    kind: row.kind,
    scope: row.target.scope,
    vehicleId: row.target.vehicleId,
    rentalId: row.target.rentalId,
    title: own ? C.editCost : C.addCost,
    label: own ? row.label ?? "" : "",
    provider: own ? row.provider ?? "" : "",
    amount: own && row.amount != null ? String(row.amount) : "",
    frequency: own && row.frequency ? row.frequency : "monthly",
    nextDueOn: own ? row.nextDueOn ?? "" : "",
    notes: "",
  };
}

function draftFromDefault(kind: FixedCostKind, item: FixedCostItem | null): Draft {
  return {
    id: item?.id ?? null,
    kind,
    scope: "default",
    vehicleId: null,
    rentalId: null,
    title: kind === "gps" ? C.defaultGps : C.defaultInsurance,
    label: item?.label ?? "",
    provider: item?.provider ?? "",
    amount: item ? String(item.amount) : "",
    frequency: item?.frequency ?? "monthly",
    nextDueOn: item?.next_due_on ?? "",
    notes: item?.notes ?? "",
  };
}

function fleetDraft(kind: FixedCostKind): Draft {
  return { id: null, kind, scope: "fleet", vehicleId: null, rentalId: null, title: C.fleetLine, label: "", provider: "", amount: "", frequency: "monthly", nextDueOn: "", notes: "" };
}

export function FixedCostsPanel() {
  const load = useServerFn(getFixedCosts);
  const save = useServerFn(saveFixedCost);
  const end = useServerFn(endFixedCost);
  const [res, setRes] = useState<FixedCostsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const loadNet = useServerFn(getFixedCostsNet);
  const saveOverride = useServerFn(saveCarOverride);
  const [ov, setOv] = useState<{ vehicleId: string; label: string; reserve: string; goal: string } | null>(null);
  const thisMonth = currentEtMonth(new Date()) ?? "";
  // This month and the three before it, newest first.
  const months = useMemo(() => {
    const out: string[] = [];
    let m: string | null = thisMonth;
    while (m && out.length < 4 && (out.length === 0 || m >= FIXED_COSTS_SINCE.slice(0, 7))) { out.push(m); m = previousMonth(m); }
    return out;
  }, [thisMonth]);
  const [month, setMonth] = useState(thisMonth);
  const [net, setNet] = useState<FixedCostsNetResponse | null>(null);
  const [netKey, setNetKey] = useState(0);

  useEffect(() => {
    if (!months.length) return;
    let cancelled = false;
    setNet(null);
    loadNet({ data: { months } })
      .then((r) => { if (!cancelled) setNet(r); })
      .catch(() => { if (!cancelled) setNet(null); });
    return () => { cancelled = true; };
  }, [loadNet, months, netKey]);
  const netMonths = net?.status === "ok" ? net.months : [];
  const selected = netMonths.find((m) => m.month === month) ?? null;
  const netByCar = useMemo(() => new Map((selected?.rows ?? []).map((r) => [r.vehicleId, r])), [selected]);

  const refresh = useCallback(() => {
    setError(null);
    load()
      .then(setRes)
      .catch((e) => setError(e instanceof Error ? e.message : "Could Not Load Fixed Costs"));
  }, [load]);
  useEffect(() => { refresh(); }, [refresh]);

  const report = res?.report ?? null;
  const groups = useMemo(() => {
    const rows = report?.rows ?? [];
    const byMissing = (a: FixedCostRow, b: FixedCostRow) => Number(b.status === "missing") - Number(a.status === "missing");
    return [
      { id: "commercial" as const, kind: "insurance" as const, title: C.commercial, rows: rows.filter((r) => r.kind === "insurance" && r.target.scope === "fleet") },
      { id: "renter" as const, kind: "insurance" as const, title: C.renterPolicy, rows: rows.filter((r) => r.kind === "insurance" && r.target.scope !== "fleet").sort(byMissing) },
      { id: "gps" as const, kind: "gps" as const, title: KIND_LABELS.gps, rows: rows.filter((r) => r.kind === "gps").sort(byMissing) },
    ];
  }, [report]);

  if (!FIXED_COSTS_ENABLED) return null;
  if (error) return <p className="text-[13px] text-[#D03020]">{error}</p>;
  if (!res || !report) return <p className="text-[13px] text-[#55555E]">Loading Fixed Costs</p>;
  const setupNeeded = res.status === "setup_needed";
  const t = report.totals;
  const missing = t.missingInsurance + t.missingGps;

  const submit = async () => {
    if (!draft) return;
    const amount = Number(draft.amount);
    if (draft.amount.trim() === "" || !Number.isFinite(amount) || amount < 0) {
      toast.error("Enter An Amount");
      return;
    }
    setBusy(true);
    try {
      await save({
        data: {
          id: draft.id,
          kind: draft.kind,
          scope: draft.scope,
          vehicleId: draft.vehicleId,
          rentalId: draft.rentalId,
          label: draft.label || null,
          provider: draft.provider || null,
          amount,
          frequency: draft.frequency,
          nextDueOn: draft.nextDueOn || null,
          notes: draft.notes || null,
        },
      });
      toast.success("Cost Saved");
      setDraft(null);
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save");
    } finally {
      setBusy(false);
    }
  };

  const submitOverride = async (clear: boolean) => {
    if (!ov) return;
    const parse = (v: string) => (v.trim() === "" ? null : Number(v));
    const reserve = clear ? null : parse(ov.reserve);
    const goal = clear ? null : parse(ov.goal);
    if ((reserve != null && (!Number.isFinite(reserve) || reserve < 0)) || (goal != null && (!Number.isFinite(goal) || goal < 0))) {
      toast.error("Enter An Amount");
      return;
    }
    setBusy(true);
    try {
      await saveOverride({ data: { vehicleId: ov.vehicleId, reserve, goal } });
      toast.success(clear ? "Override Cleared" : "Override Saved");
      setOv(null);
      refresh();
      setNetKey((k) => k + 1);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save");
    } finally {
      setBusy(false);
    }
  };

  const endLine = async () => {
    if (!draft?.id) return;
    setBusy(true);
    try {
      await end({ data: { id: draft.id } });
      toast.success("Cost Ended");
      setDraft(null);
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not End");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="fixed-costs-panel">
      {setupNeeded ? (
        <div role="status" className="rounded-xl border border-[#F2C94C] bg-[#FFF8E1] px-4 py-3 text-[13px] text-[#5C4A00]">
          <span className="font-semibold">{C.setupNeeded}.</span> {C.setupHint}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="fixed-costs-totals">
        <Total label={C.grandTotal} value={money(t.grandMonthly)} strong />
        <Total label={C.roamlyTotal} value={money(t.roamlyMonthly)} />
        <Total label={C.renterTotal} value={money(t.renterPolicyMonthly)} hint={t.missingInsurance ? `${t.missingInsurance} ${C.missingCost}` : undefined} />
        <Total label={C.gpsTotal} value={money(t.gpsMonthly)} hint={[gpsCarsLabel(t.gpsCars), t.missingGps ? `${t.missingGps} ${C.missingCost}` : ""].filter(Boolean).join(" · ")} />
        <Total label={C.spareTrackers} value={money(t.spareMonthly)} hint={C.spareHint} />
        <Total label={C.reserveTotal} value={money(t.reserveMonthly)} hint={`${t.carCount} cars at ${money(report.cars[0]?.reserve ?? 0)}`} />
        <Total label={C.withReserve} value={money(t.withReserveMonthly)} strong />
        <Total label={C.next30} value={money(t.next30)} hint={t.undatedLines ? `${t.undatedLines} ${C.undatedNote}` : undefined} />
      </div>

      {missing > 0 ? (
        <p className="text-[13px] text-[#D03020]" data-testid="fixed-costs-missing">
          {missing} {missing === 1 ? "row needs" : "rows need"} a cost before the total is complete.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#55555E]">{C.defaults}</span>
        {(["gps", "insurance"] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            disabled={setupNeeded}
            onClick={() => setDraft(draftFromDefault(kind, report.defaults[kind]))}
            className="h-8 rounded-full border border-[#E4E4E8] bg-white px-3 text-[13px] text-[#111114] hover:bg-[#F4F4F6] disabled:opacity-50"
          >
            {kind === "gps" ? C.defaultGps : C.defaultInsurance}: {report.defaults[kind] ? `${money(report.defaults[kind]!.amount)} ${FREQUENCY_LABELS[report.defaults[kind]!.frequency]}` : C.notSet}
          </button>
        ))}
      </div>

      <section className="rounded-xl border border-[#EDEDF0] bg-white" data-testid="fixed-costs-per-car">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EDEDF0] px-4 py-3">
          <div>
            <h2 className="text-[15px] font-semibold">{C.perCar}</h2>
            <p className="text-[12px] text-[#55555E]">{C.netGoal}: {money(NET_GOAL_PER_CAR)} Per Car. {C.perCarHint}.</p>
          </div>
          <div className="w-44">
            <AppSelect aria-label={C.month} value={month} onChange={(e) => setMonth(e.target.value)}>
              {months.map((m, i) => <option key={m} value={m}>{monthLabel(m)}{i === 0 ? " (So Far)" : ""}</option>)}
            </AppSelect>
          </div>
        </header>
        {report.cars.length === 0 ? (
          <p className="px-4 py-4 text-[13px] text-[#55555E]">No Cars</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="text-left text-[12px] text-[#55555E]">
                <tr>
                  <th className="px-4 py-2 font-medium">{C.vehicle}</th>
                  <th className="px-4 py-2 font-medium">{C.renter}</th>
                  <th className="px-4 py-2 text-right font-medium">{C.roamly}</th>
                  <th className="px-4 py-2 text-right font-medium">{C.renterPolicy}</th>
                  <th className="px-4 py-2 text-right font-medium">{C.gpsTotal}</th>
                  <th className="px-4 py-2 text-right font-medium">{C.reserve}</th>
                  <th className="px-4 py-2 text-right font-medium">{C.monthlyCost}</th>
                  <th className="px-4 py-2 text-right font-medium">{C.revenue}</th>
                  <th className="px-4 py-2 text-right font-medium">{C.expenses}</th>
                  <th className="px-4 py-2 text-right font-medium">{C.net}</th>
                  <th className="px-4 py-2 font-medium">{C.goal}</th>
                </tr>
              </thead>
              <tbody>
                {report.cars.map((car) => {
                  const n = netByCar.get(car.vehicleId);
                  return (
                    <tr key={car.vehicleId} data-testid="fixed-cost-car" data-goal={n?.status ?? "loading"} className="border-t border-[#F0F0F2]">
                      <td className="px-4 py-2">
                        <LinkedVehicleCell vehicleId={car.vehicleId} size="sm" fallback={car.vehicle ? { year: car.vehicle.year, make: car.vehicle.make, model: car.vehicle.model, plate: car.vehicle.plate, vin: car.vehicle.vin } : undefined} />
                      </td>
                      <td className="px-4 py-2">{car.renter ?? "-"}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(car.roamly)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(car.renterPolicy)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(car.gps)}</td>
                      <td className="px-4 py-2 text-right tabular-nums" data-testid="fixed-cost-reserve">
                        {money(n ? n.reserveApplied : car.reserve)}
                        {n && (n.reserveReduced || n.reserveApplied !== n.reserveTarget) ? <span className="block text-[12px] text-[#55555E]">{C.target} {money(n.reserveTarget)}</span> : null}
                        {n?.reserveReduced ? <span className="ml-1 inline-flex rounded-full bg-[#FFF8E1] px-2 py-0.5 text-[12px] font-medium text-[#5C4A00]">{C.reduced}</span> : null}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums font-medium">{money(n ? n.cost : car.total)}{car.complete ? "" : "+"}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(n?.revenue)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(n?.expenses)}</td>
                      <td className="px-4 py-2 text-right tabular-nums font-medium">{money(n?.net)}</td>
                      <td className="px-4 py-2">
                        <span className="inline-flex flex-wrap items-center gap-2">
                          <GoalPill row={n} />
                          {n?.goalOverridden || car.reserveOverridden ? <span className="inline-flex rounded-full bg-[#F0F0F2] px-2 py-0.5 text-[12px] font-medium text-[#55555E]">{C.override}</span> : null}
                          <button
                            type="button"
                            onClick={() => setOv({ vehicleId: car.vehicleId, label: car.vehicle?.plate ?? "Car", reserve: car.reserveOverridden ? String(car.reserve) : "", goal: car.goalOverride != null ? String(car.goalOverride) : "" })}
                            className="h-7 rounded-full border border-[#E4E4E8] bg-white px-2 text-[12px] hover:bg-[#F4F4F6]"
                          >
                            {C.override}
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              {selected ? (
                <tfoot>
                  <tr className="border-t border-[#EDEDF0] font-semibold" data-testid="fixed-cost-car-total">
                    <td className="px-4 py-2" colSpan={5}>{C.totalRow}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(selected.totals.reserveApplied)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(selected.totals.cost)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(selected.totals.revenue)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(selected.totals.expenses)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(selected.totals.net)}</td>
                    <td className="px-4 py-2 tabular-nums">{selected.totals.met} / {report.cars.length} {C.goalMet}</td>
                  </tr>
                  {selected.totals.overhead > 0 ? (
                    <tr className="font-semibold" data-testid="fixed-cost-overhead">
                      <td className="px-4 py-2" colSpan={9}>{C.spareTrackers}</td>
                      <td className="px-4 py-2 text-right tabular-nums">-{money(selected.totals.overhead)}</td>
                      <td className="px-4 py-2 text-[12px] font-normal text-[#55555E]">{C.afterOverhead} {money(selected.totals.netAfterOverhead)}</td>
                    </tr>
                  ) : null}
                </tfoot>
              ) : null}
            </table>
          </div>
        )}
        <p className="border-t border-[#F0F0F2] px-4 py-2 text-[12px] text-[#55555E]">{C.netNote}{selected?.note ? ` ${selected.note}.` : ""}</p>
      </section>

      <section className="rounded-xl border border-[#EDEDF0] bg-white" data-testid="fixed-costs-by-month">
        <header className="border-b border-[#EDEDF0] px-4 py-3">
          <h2 className="text-[15px] font-semibold">{C.byMonth}</h2>
          <p className="text-[12px] text-[#55555E]">{C.byMonthHint}. {C.netGoal}: {money(NET_GOAL_PER_CAR)}.</p>
        </header>
        {netMonths.length === 0 ? (
          <p className="px-4 py-4 text-[13px] text-[#55555E]">Loading {C.byMonth}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="text-left text-[12px] text-[#55555E]">
                <tr>
                  <th className="px-4 py-2 font-medium">{C.vehicle}</th>
                  {netMonths.map((m) => <th key={m.month} className="px-4 py-2 text-right font-medium">{monthLabel(m.month)}</th>)}
                </tr>
              </thead>
              <tbody>
                {report.cars.map((car) => (
                  <tr key={car.vehicleId} data-testid="fixed-cost-month-row" className="border-t border-[#F0F0F2]">
                    <td className="px-4 py-2">
                      <LinkedVehicleCell vehicleId={car.vehicleId} size="sm" fallback={car.vehicle ? { year: car.vehicle.year, make: car.vehicle.make, model: car.vehicle.model, plate: car.vehicle.plate, vin: car.vehicle.vin } : undefined} />
                    </td>
                    {netMonths.map((m) => {
                      const r = m.rows.find((x) => x.vehicleId === car.vehicleId);
                      return (
                        <td key={m.month} data-goal={r?.status ?? "unknown"} className="px-4 py-2 text-right">
                          <span className="tabular-nums font-medium">{money(r?.net)}</span>
                          <span className="ml-2 align-middle"><GoalPill row={r} compact /></span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#EDEDF0] font-semibold">
                  <td className="px-4 py-2">{C.totalRow}</td>
                  {netMonths.map((m) => (
                    <td key={m.month} className="px-4 py-2 text-right tabular-nums">
                      {money(m.totals.net)}
                      <span className="ml-2 text-[12px] font-medium text-[#55555E]">{m.totals.met} / {report.cars.length} {C.goalMet}</span>
                    </td>
                  ))}
                </tr>
                {t.spareMonthly > 0 ? (
                  <tr className="text-[12px] text-[#55555E]" data-testid="fixed-cost-overhead-month">
                    <td className="px-4 py-2">{C.spareTrackers}</td>
                    {netMonths.map((m) => (
                      <td key={m.month} className="px-4 py-2 text-right tabular-nums">{C.afterOverhead} {money(m.totals.netAfterOverhead)}</td>
                    ))}
                  </tr>
                ) : null}
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {groups.map(({ id, kind, title, rows }) => id === "commercial" ? (
        <section key={id} className="rounded-xl border border-[#EDEDF0] bg-white" data-testid="fixed-costs-commercial">
          <header className="flex items-center justify-between gap-2 border-b border-[#EDEDF0] px-4 py-3">
            <h2 className="text-[15px] font-semibold">{title}</h2>
            <div className="flex items-center gap-3">
              <span className="text-[13px] tabular-nums text-[#55555E]">{money(t.roamlyMonthly)} / mo</span>
              <button
                type="button"
                disabled={setupNeeded}
                onClick={() => (rows[0] ? setDraft(draftFromRow(rows[0])) : setDraft(fleetDraft("insurance")))}
                className="h-8 rounded-full bg-[#D03020] px-3 text-[13px] font-semibold text-white hover:bg-[#B5281A] disabled:opacity-50"
              >
                {rows[0] ? C.editCost : C.addFleetLine}
              </button>
            </div>
          </header>
          <p className="border-b border-[#F0F0F2] px-4 py-2 text-[12px] text-[#55555E]">{C.commercialHint}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="text-left text-[12px] text-[#55555E]">
                <tr>
                  <th className="px-4 py-2 font-medium">{C.vehicle}</th>
                  <th className="px-4 py-2 font-medium">{C.renter}</th>
                  <th className="px-4 py-2 text-right font-medium">{C.monthly}</th>
                  <th className="px-4 py-2 font-medium">{C.dueDate}</th>
                  <th className="px-4 py-2 font-medium">{C.status}</th>
                </tr>
              </thead>
              <tbody>
                {report.cars.map((car) => (
                  <tr
                    key={car.vehicleId}
                    {...(setupNeeded || !rows[0] ? {} : rowOpenProps(() => setDraft(draftFromRow(rows[0]))))}
                    data-testid="fixed-cost-commercial-row"
                    className={`border-t border-[#F0F0F2] ${setupNeeded || !rows[0] ? "" : "cursor-pointer hover:bg-[#FAFAFB]"}`}
                  >
                    <td className="px-4 py-2">
                      <LinkedVehicleCell vehicleId={car.vehicleId} size="sm" fallback={car.vehicle ? { year: car.vehicle.year, make: car.vehicle.make, model: car.vehicle.model, plate: car.vehicle.plate, vin: car.vehicle.vin } : undefined} />
                    </td>
                    <td className="px-4 py-2">{car.renter ?? "-"}</td>
                    <td className="px-4 py-2 text-right tabular-nums font-medium">{money(car.roamly)}</td>
                    <td className="px-4 py-2 tabular-nums">{rows[0]?.nextDueOn ? formatDateUs(rows[0].nextDueOn) : "-"}</td>
                    <td className="px-4 py-2">{car.roamly == null ? <StatusPill status="missing" /> : <span className="inline-flex rounded-full bg-[#F0F0F2] px-2 py-0.5 text-[12px] font-medium text-[#55555E]">{C.split}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section key={id} className="rounded-xl border border-[#EDEDF0] bg-white" data-testid={`fixed-costs-${id === "gps" ? "gps" : "renter"}`}>
          <header className="flex items-center justify-between gap-2 border-b border-[#EDEDF0] px-4 py-3">
            <h2 className="text-[15px] font-semibold">{title}</h2>
            <div className="flex items-center gap-3">
              <span className="text-[13px] tabular-nums text-[#55555E]">{money(id === "gps" ? t.gpsMonthly : t.renterPolicyMonthly)} / mo</span>
              {id === "gps" ? (
                <button
                  type="button"
                  disabled={setupNeeded}
                  onClick={() => setDraft(fleetDraft(kind))}
                  className="h-8 rounded-full bg-[#D03020] px-3 text-[13px] font-semibold text-white hover:bg-[#B5281A] disabled:opacity-50"
                >
                  {C.addFleetLine}
                </button>
              ) : null}
            </div>
          </header>
          {id === "gps" ? <p className="border-b border-[#F0F0F2] px-4 py-2 text-[12px] text-[#55555E]">{C.gpsHint}</p> : null}
          {rows.length === 0 ? (
            <p className="px-4 py-4 text-[13px] text-[#55555E]">{id === "renter" ? C.noRenterPolicies : `No ${title} Rows`}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="text-left text-[12px] text-[#55555E]">
                  <tr>
                    <th className="px-4 py-2 font-medium">{C.vehicle}</th>
                    <th className="px-4 py-2 font-medium">{C.renter}</th>
                    <th className="px-4 py-2 font-medium">{C.frequency}</th>
                    <th className="px-4 py-2 text-right font-medium">{C.amount}</th>
                    <th className="px-4 py-2 text-right font-medium">{C.monthly}</th>
                    <th className="px-4 py-2 font-medium">{C.dueDate}</th>
                    <th className="px-4 py-2 font-medium">{C.status}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.key}
                      {...(setupNeeded ? {} : rowOpenProps(() => setDraft(draftFromRow(row))))}
                      data-testid="fixed-cost-row"
                      data-status={row.status}
                      className={`border-t border-[#F0F0F2] ${setupNeeded ? "" : "cursor-pointer hover:bg-[#FAFAFB]"}`}
                    >
                      <td className="px-4 py-2">
                        {row.vehicleId ? (
                          <LinkedVehicleCell vehicleId={row.vehicleId} size="sm" fallback={row.vehicle ? { year: row.vehicle.year, make: row.vehicle.make, model: row.vehicle.model, plate: row.vehicle.plate, vin: row.vehicle.vin } : undefined} />
                        ) : (
                          <span className="font-medium">{row.label || C.fleetLine}</span>
                        )}
                      </td>
                      <td className="px-4 py-2">{row.renter ?? (row.target.scope === "rental" ? C.unnamed : "-")}</td>
                      <td className="px-4 py-2">{row.frequency ? FREQUENCY_LABELS[row.frequency] : "-"}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(row.amount)}</td>
                      <td className="px-4 py-2 text-right tabular-nums font-medium">{money(row.monthly)}</td>
                      <td className="px-4 py-2 tabular-nums">{row.nextDueOn ? formatDateUs(row.nextDueOn) : "-"}</td>
                      <td className="px-4 py-2">
                        <StatusPill status={row.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {id === "renter" && report.rentersWithoutPolicy.length > 0 ? (
            <div className="border-t border-[#F0F0F2] px-4 py-3" data-testid="fixed-costs-no-policy">
              <p className="text-[12px] font-medium text-[#55555E]">{C.noPolicyYet} ({report.rentersWithoutPolicy.length})</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {report.rentersWithoutPolicy.map((r) => (
                  <li key={r.rentalId} className="inline-flex items-center gap-2 rounded-full border border-[#EDEDF0] px-3 py-1 text-[13px]">
                    <span>{r.renter ?? C.unnamed}{r.vehicle?.plate ? ` · ${r.vehicle.plate}` : ""}</span>
                    <button
                      type="button"
                      disabled={setupNeeded}
                      onClick={() => setDraft({ id: null, kind: "insurance", scope: "rental", vehicleId: r.vehicleId, rentalId: r.rentalId, title: C.addCost, label: "", provider: "", amount: "", frequency: "monthly", nextDueOn: "", notes: "" })}
                      className="h-6 rounded-full border border-[#E4E4E8] bg-white px-2 text-[12px] hover:bg-[#F4F4F6] disabled:opacity-50"
                    >
                      {C.add}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ))}

      <Dialog open={!!ov} onOpenChange={(open) => { if (!open) setOv(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{C.override} · {ov?.label}</DialogTitle>
          </DialogHeader>
          {ov ? (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submitOverride(false); }}>
              <p className="text-[12px] text-[#55555E]">{C.overrideHint}</p>
              <Field label={C.overrideReserve}>
                <input className={inputCls} inputMode="decimal" value={ov.reserve} placeholder={`Rule: up to ${money(100)}`} onChange={(e) => setOv({ ...ov, reserve: e.target.value })} aria-label={C.overrideReserve} />
              </Field>
              <Field label={C.overrideGoal}>
                <input className={inputCls} inputMode="decimal" value={ov.goal} placeholder={`Default: ${money(NET_GOAL_PER_CAR)}`} onChange={(e) => setOv({ ...ov, goal: e.target.value })} aria-label={C.overrideGoal} />
              </Field>
              <div className="flex items-center justify-between gap-2 pt-2">
                <button type="button" disabled={busy} onClick={() => void submitOverride(true)} className="h-9 rounded-full border border-[#E4E4E8] px-3 text-[13px] text-[#D03020] hover:bg-[#FFF1EF] disabled:opacity-50">{C.clearOverride}</button>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setOv(null)} className="h-9 rounded-full border border-[#E4E4E8] px-3 text-[13px] hover:bg-[#F4F4F6]">{C.cancel}</button>
                  <button type="submit" disabled={busy} className="h-9 rounded-full bg-[#D03020] px-4 text-[13px] font-semibold text-white hover:bg-[#B5281A] disabled:opacity-50">{C.save}</button>
                </div>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={!!draft} onOpenChange={(open) => { if (!open) setDraft(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{draft?.title} · {draft ? KIND_LABELS[draft.kind] : ""}</DialogTitle>
          </DialogHeader>
          {draft ? (
            <form
              className="space-y-3"
              onSubmit={(e) => { e.preventDefault(); void submit(); }}
            >
              {draft.scope === "fleet" || draft.scope === "default" ? (
                <Field label="Name">
                  <input className={inputCls} value={draft.label} maxLength={80} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
                </Field>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                <Field label={C.amount}>
                  <input className={inputCls} inputMode="decimal" required value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} aria-label={C.amount} />
                </Field>
                <Field label={C.frequency}>
                  <AppSelect aria-label={C.frequency} value={draft.frequency} onChange={(e) => setDraft({ ...draft, frequency: e.target.value as FixedCostFrequency })}>
                    {FIXED_COST_FREQUENCIES.map((f) => <option key={f} value={f}>{FREQUENCY_LABELS[f]}</option>)}
                  </AppSelect>
                </Field>
              </div>
              <Field label={C.dueDate}>
                <input type="date" className={inputCls} value={draft.nextDueOn} onChange={(e) => setDraft({ ...draft, nextDueOn: e.target.value })} aria-label={C.dueDate} />
              </Field>
              <Field label={C.provider}>
                <input className={inputCls} value={draft.provider} maxLength={120} onChange={(e) => setDraft({ ...draft, provider: e.target.value })} aria-label={C.provider} />
              </Field>
              <Field label={C.notes}>
                <input className={inputCls} value={draft.notes} maxLength={500} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} aria-label={C.notes} />
              </Field>
              <div className="flex items-center justify-between gap-2 pt-2">
                {draft.id ? (
                  <button type="button" disabled={busy} onClick={() => void endLine()} className="h-9 rounded-full border border-[#E4E4E8] px-3 text-[13px] text-[#D03020] hover:bg-[#FFF1EF] disabled:opacity-50">
                    {C.endCost}
                  </button>
                ) : <span />}
                <div className="flex gap-2">
                  <button type="button" onClick={() => setDraft(null)} className="h-9 rounded-full border border-[#E4E4E8] px-3 text-[13px] hover:bg-[#F4F4F6]">{C.cancel}</button>
                  <button type="submit" disabled={busy} className="h-9 rounded-full bg-[#D03020] px-4 text-[13px] font-semibold text-white hover:bg-[#B5281A] disabled:opacity-50">{C.save}</button>
                </div>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const inputCls = "h-9 w-full rounded-lg border border-[#E4E4E8] bg-white px-3 text-[13px] focus:outline-none focus:ring-2 focus:ring-[#D03020]/30";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="block text-[12px] font-medium text-[#55555E]">{label}</span>
      {children}
    </label>
  );
}

function Total({ label, value, hint, strong = false }: { label: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className={`rounded-xl border px-4 py-3 ${strong ? "border-[#111114] bg-[#111114] text-white" : "border-[#EDEDF0] bg-white"}`}>
      <div className={`text-[12px] ${strong ? "text-white/70" : "text-[#55555E]"}`}>{label}</div>
      <div className="mt-1 text-[22px] font-semibold tabular-nums">{value}</div>
      {hint ? <div className={`mt-0.5 text-[12px] ${strong ? "text-white/70" : "text-[#D03020]"}`}>{hint}</div> : null}
    </div>
  );
}

function StatusPill({ status }: { status: FixedCostRow["status"] }) {
  const tone =
    status === "missing" ? "bg-[#FFF1EF] text-[#D03020]"
    : status === "rental_ended" || status === "archived" ? "bg-[#FFF8E1] text-[#5C4A00]"
    : status === "default" || status === "fleet" ? "bg-[#F0F0F2] text-[#55555E]"
    : "bg-[#EAF7EE] text-[#1E7A3C]";
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[12px] font-medium ${tone}`}>{ROW_STATUS_LABELS[status]}</span>;
}

function monthLabel(m: string): string {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, (mo || 1) - 1, 1, 12)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

const GOAL_LABEL: Record<CarNetStatus, string> = { met: C.goalMet, below: C.goalBelow, unknown: C.goalUnknown, incomplete: C.goalIncomplete };

function GoalPill({ row, compact = false }: { row: CarNetRow | undefined; compact?: boolean }) {
  if (!row) return <span className="text-[#55555E]">-</span>;
  const tone =
    row.status === "met" ? "bg-[#EAF7EE] text-[#1E7A3C]"
    : row.status === "below" ? "bg-[#FFF1EF] text-[#D03020]"
    : "bg-[#F0F0F2] text-[#55555E]";
  return (
    <span className="inline-flex items-center gap-2">
      <span className={`inline-flex rounded-full px-2 py-0.5 text-[12px] font-medium ${tone}`}>{GOAL_LABEL[row.status]}</span>
      {!compact && row.gap != null ? <span className="text-[12px] tabular-nums text-[#55555E]">{row.gap >= 0 ? "+" : "-"}{money(Math.abs(row.gap))}</span> : null}
    </span>
  );
}
