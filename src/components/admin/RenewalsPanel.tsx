import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, CalendarClock, CalendarRange, CircleDollarSign, FileWarning } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useActiveVehicleRenters, type VehicleRenterInfo } from "@/lib/use-active-vehicle-renters";
import { getRenewals, setRegistrationEstimate, setVehicleRegistrationDate } from "@/lib/renewals.functions";
import {
  daysLeftText,
  formatCents,
  formatDueDate,
  formatMiles,
  inWindow,
  parseEstimateInput,
  RENEWAL_KIND_LABEL,
  RENEWAL_KIND_ORDER,
  RENEWAL_STATUS_LABEL,
  RENEWAL_WINDOWS,
  type RenewalItem,
  type RenewalKind,
  type RenewalsReport,
  type RenewalStatus,
  type RenewalVehicle,
} from "@/lib/renewals";
import { KpiCard } from "./KpiCard";
import { VehicleRenterCell } from "./VehicleRenterCell";
import { DatePickerInput } from "@/components/ui/date-picker-input";

/** Status pills: red Expired, true yellow Due Soon, white OK. */
export const RENEWAL_PILL: Record<RenewalStatus, { bg: string; border: string; text: string }> = {
  expired: { bg: "#FEE2E2", border: "#FCA5A5", text: "#DC2626" },
  due: { bg: "#FEF9C3", border: "#FDE047", text: "#A16207" },
  ok: { bg: "#FFFFFF", border: "#E5E7EB", text: "#374151" },
};

export function RenewalStatusPill({ status, label }: { status: RenewalStatus; label?: string }) {
  const c = RENEWAL_PILL[status];
  return (
    <span
      data-testid="renewal-status"
      data-status={status}
      className="inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[12px] font-medium leading-5"
      style={{ backgroundColor: c.bg, borderColor: c.border, color: c.text }}
    >
      {label ?? RENEWAL_STATUS_LABEL[status]}
    </span>
  );
}

type WindowFilter = "all" | "expired" | (typeof RENEWAL_WINDOWS)[number];
type KindFilter = "all" | RenewalKind;

const TH = "px-3 py-2 font-medium whitespace-nowrap";
const TD = "px-3 py-2.5 align-top whitespace-nowrap text-center tabular-nums";

function itemsLabel(n: number) {
  return n + (n === 1 ? " Item" : " Items");
}

export function RenewalsPanel({ preview, previewRenters }: { preview?: RenewalsReport; previewRenters?: Map<string, VehicleRenterInfo> } = {}) {
  const load = useServerFn(getRenewals);
  const q = useQuery({ queryKey: ["renewals"], queryFn: () => load(), staleTime: 60_000, enabled: !preview });
  const liveRenters = useActiveVehicleRenters(!preview);
  const renters = previewRenters ?? liveRenters;
  const report = preview ?? q.data;
  const [windowFilter, setWindowFilter] = useState<WindowFilter>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const estimateRef = useRef<HTMLInputElement>(null);

  const vehicles = useMemo(() => new Map((report?.vehicles ?? []).map((v) => [v.id, v])), [report]);
  const rows = useMemo(
    () =>
      (report?.items ?? []).filter(
        (i) => (kindFilter === "all" || i.kind === kindFilter) && (windowFilter === "all" || (windowFilter === "expired" ? i.status === "expired" : inWindow(i, windowFilter))),
      ),
    [report, kindFilter, windowFilter],
  );
  const focusEstimate = () => {
    estimateRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    estimateRef.current?.focus();
  };

  if (!report) {
    return (
      <section data-testid="renewals">
        {q.isError ? <p className="text-sm text-[#D03020]">Could Not Load Renewals.</p> : <p className="text-sm text-[#55555E]">Loading</p>}
      </section>
    );
  }

  return (
    <section className="space-y-5" data-testid="renewals">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="renewals-cards">
        <KpiCard title="Expired" value={formatCents(report.expired.costCents)} hint={itemsLabel(report.expired.count)} icon={AlertTriangle} tone="red" testId="renewals-expired" active={windowFilter === "expired"} onClick={() => setWindowFilter(windowFilter === "expired" ? "all" : "expired")} />
        {report.windows.map((w) => (
          <KpiCard
            key={w.days}
            title={"Due In " + w.days + " Days"}
            value={formatCents(w.costCents)}
            hint={itemsLabel(w.count)}
            icon={w.days === 30 ? CalendarClock : CalendarRange}
            tone={w.days === 30 ? "yellow" : "blue"}
            testId={"renewals-window-" + w.days}
            active={windowFilter === w.days}
            onClick={() => setWindowFilter(windowFilter === w.days ? "all" : w.days)}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2" data-testid="renewals-filters">
        <div className="inline-flex rounded-lg border border-border bg-white p-0.5" role="group" aria-label="Window">
          {(["all", "expired", ...RENEWAL_WINDOWS] as WindowFilter[]).map((w) => (
            <button
              key={String(w)}
              type="button"
              data-testid={"renewals-window-filter-" + w}
              onClick={() => setWindowFilter(w)}
              className={"rounded-md px-3 py-1.5 text-[13px] font-medium whitespace-nowrap " + (windowFilter === w ? "bg-[#111114] text-white" : "text-[#55555E] hover:bg-[#F4F4F6]")}
            >
              {w === "all" ? "All" : w === "expired" ? "Expired" : w + " Days"}
            </button>
          ))}
        </div>
        <Select value={kindFilter} onValueChange={(v) => setKindFilter(v as KindFilter)}>
          <SelectTrigger className="h-9 w-[190px] bg-white text-[13px]" data-testid="renewals-kind-filter" aria-label="Item">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Items</SelectItem>
            {RENEWAL_KIND_ORDER.map((k) => (
              <SelectItem key={k} value={k}>{RENEWAL_KIND_LABEL[k]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-border bg-white p-6 text-center text-sm text-[#55555E]">Nothing Due</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <table className="w-full text-[13px]" data-testid="renewals-table">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                <th className={TH + " text-left"}>Vehicle</th>
                <th className={TH + " text-center"}>Item</th>
                <th className={TH + " text-center"}>Due</th>
                <th className={TH + " text-center"}>Days Left</th>
                <th className={TH + " text-center min-w-[7.5rem]"}>Est. Cost</th>
                <th className={TH + " text-center"}>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <RenewalRow key={item.key} item={item} vehicle={item.vehicleId ? vehicles.get(item.vehicleId) : undefined} renter={item.vehicleId ? renters.get(item.vehicleId) : undefined} preview={!!preview} onSetEstimate={focusEstimate} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <RegistrationSection report={report} vehicles={vehicles} renters={renters} preview={!!preview} estimateRef={estimateRef} />
      <MissingRegistration report={report} renters={renters} preview={!!preview} />
    </section>
  );
}

function vehicleInput(v: RenewalVehicle | undefined) {
  if (!v) return undefined;
  return { year: v.year, make: v.make, model: v.model, plate: v.plate, vin: v.vin };
}

function Cell({ vehicleId, vehicle, renter, preview, renterName, renterId }: { vehicleId: string | null; vehicle?: RenewalVehicle; renter?: VehicleRenterInfo; preview: boolean; renterName?: string | null; renterId?: string | null }) {
  const name = renterName ?? renter?.name ?? null;
  const sameRenter = !renterId || renter?.renterId === renterId;
  return (
    <VehicleRenterCell
      vehicleId={preview ? null : vehicleId}
      vehicle={vehicleInput(vehicle)}
      renterName={name}
      renterId={renterId ?? renter?.renterId ?? null}
      duration={sameRenter ? renter?.duration ?? null : null}
    />
  );
}

function RenewalRow({ item, vehicle, renter, preview, onSetEstimate }: { item: RenewalItem; vehicle?: RenewalVehicle; renter?: VehicleRenterInfo; preview: boolean; onSetEstimate: () => void }) {
  const both = item.dueOn && item.dueMiles != null;
  return (
    <tr className="border-b border-[#F1F1F4] last:border-0" data-testid="renewal-row" data-kind={item.kind}>
      <td className="px-3 py-2.5 align-top text-left min-w-[14rem] max-w-[20rem]">
        <Cell vehicleId={item.vehicleId} vehicle={vehicle} renter={renter} preview={preview} renterName={item.renterName} renterId={item.renterId} />
      </td>
      <td className={TD + " font-medium text-foreground"} data-testid="renewal-item">{item.label}</td>
      <td className={TD} data-testid="renewal-due">
        {item.dueOn ? formatDueDate(item.dueOn) : item.dueMiles != null ? formatMiles(item.dueMiles) : "–"}
        {both ? <span className="block text-[12px] leading-tight text-[#8A8A93]">{formatMiles(item.dueMiles!)}</span> : null}
      </td>
      <td className={TD} data-testid="renewal-days">
        {daysLeftText(item)}
        {both && item.milesLeft != null ? <span className="block text-[12px] leading-tight text-[#8A8A93]">{daysLeftText({ daysLeft: null, milesLeft: item.milesLeft })}</span> : null}
      </td>
      <td className={TD + " min-w-[7.5rem]"} data-testid="renewal-cost">
        {item.estCostCents != null ? formatCents(item.estCostCents) : item.costSource === "set_estimate" ? (
          <button type="button" onClick={onSetEstimate} className="text-[13px] font-medium text-[#1D4ED8] underline underline-offset-2">Set Estimate</button>
        ) : <span className="text-muted-foreground">–</span>}
      </td>
      <td className={TD}><RenewalStatusPill status={item.status} /></td>
    </tr>
  );
}

const SOURCE_LABEL: Record<string, string> = { last_renewal: "Last Renewal", estimate: "Estimate" };

function RegistrationSection({ report, vehicles, renters, preview, estimateRef }: { report: RenewalsReport; vehicles: Map<string, RenewalVehicle>; renters: Map<string, VehicleRenterInfo>; preview: boolean; estimateRef: React.RefObject<HTMLInputElement | null> }) {
  const reg = report.registration;
  const save = useServerFn(setRegistrationEstimate);
  const qc = useQueryClient();
  const [text, setText] = useState(reg.estimateCents != null ? (reg.estimateCents / 100).toFixed(2) : "");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    let cents: number | null;
    try {
      cents = parseEstimateInput(text);
    } catch (e) {
      toast.error((e as Error).message);
      return;
    }
    if (preview) return;
    setBusy(true);
    try {
      const r = await save({ data: { cents } });
      if (!r.ok) toast.error(r.error ?? "Could Not Save");
      else {
        toast.success("Estimate Saved");
        await qc.invalidateQueries({ queryKey: ["renewals"] });
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3" data-testid="renewals-registration">
      <h2 className="text-[15px] font-semibold text-foreground">Registration</h2>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        <KpiCard title="Registration Total" value={formatCents(reg.totalCents)} hint={reg.lines.length + (reg.lines.length === 1 ? " Car" : " Cars")} icon={CircleDollarSign} tone="blue" testId="renewals-registration-total" />
        <KpiCard
          title="Registration Estimate"
          icon={CircleDollarSign}
          tone="neutral"
          testId="renewals-registration-estimate"
          valueNode={
            <form
              className="mt-1.5 flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <div className="relative w-[9.5rem]">
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[14px] text-muted-foreground">$</span>
                <Input ref={estimateRef} value={text} onChange={(e) => setText(e.target.value)} inputMode="decimal" placeholder="Set Estimate" aria-label="Registration Estimate" className="h-9 pl-6 tabular-nums" data-testid="renewals-estimate-input" />
              </div>
              <Button type="submit" size="sm" disabled={busy} data-testid="renewals-estimate-save">Save</Button>
            </form>
          }
        />
      </div>
      {reg.lines.length ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <table className="w-full text-[13px]" data-testid="renewals-registration-table">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                <th className={TH + " text-left"}>Vehicle</th>
                <th className={TH + " text-center"}>Expires</th>
                <th className={TH + " text-center"}>Days Left</th>
                <th className={TH + " text-center min-w-[7.5rem]"}>Est. Cost</th>
                <th className={TH + " text-center"}>Source</th>
              </tr>
            </thead>
            <tbody>
              {reg.lines.map((l) => (
                <tr key={l.vehicleId} className="border-b border-[#F1F1F4] last:border-0" data-testid="renewals-registration-row">
                  <td className="px-3 py-2.5 align-top text-left min-w-[14rem] max-w-[20rem]">
                    <Cell vehicleId={l.vehicleId} vehicle={vehicles.get(l.vehicleId)} renter={renters.get(l.vehicleId)} preview={preview} />
                  </td>
                  <td className={TD}>{formatDueDate(l.dueOn)}</td>
                  <td className={TD}>{daysLeftText({ daysLeft: l.daysLeft, milesLeft: null })}</td>
                  <td className={TD + " min-w-[7.5rem]"}>{l.estCostCents != null ? formatCents(l.estCostCents) : <span className="text-muted-foreground">Set Estimate</span>}</td>
                  <td className={TD}>{SOURCE_LABEL[l.costSource] ?? <span className="text-muted-foreground">–</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function MissingRegistration({ report, renters, preview }: { report: RenewalsReport; renters: Map<string, VehicleRenterInfo>; preview: boolean }) {
  const list = report.missingRegistration;
  if (!list.length) return null;
  return (
    <div className="space-y-3" data-testid="renewals-missing">
      <div className="flex items-center gap-2">
        <FileWarning className="h-4 w-4 text-[#DC2626]" aria-hidden />
        <h2 className="text-[15px] font-semibold text-foreground">Missing Registration Date</h2>
        <span className="rounded-full border border-[#FCA5A5] bg-[#FEE2E2] px-2 py-0.5 text-[12px] font-semibold tabular-nums text-[#DC2626]" data-testid="renewals-missing-count">{list.length}</span>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-white">
        <table className="w-full text-[13px]" data-testid="renewals-missing-table">
          <thead>
            <tr className="border-b border-border text-[12px] text-muted-foreground">
              <th className={TH + " text-left"}>Vehicle</th>
              <th className={TH + " text-center"}>Expires</th>
            </tr>
          </thead>
          <tbody>
            {list.map((v) => (
              <MissingRow key={v.id} v={v} renter={renters.get(v.id)} preview={preview} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MissingRow({ v, renter, preview }: { v: RenewalVehicle; renter?: VehicleRenterInfo; preview: boolean }) {
  const save = useServerFn(setVehicleRegistrationDate);
  const qc = useQueryClient();
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!date || preview) return;
    setBusy(true);
    try {
      const r = await save({ data: { vehicleId: v.id, date } });
      if (!r.ok) toast.error(r.error ?? "Could Not Save");
      else {
        toast.success("Registration Date Saved");
        await qc.invalidateQueries({ queryKey: ["renewals"] });
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <tr className="border-b border-[#F1F1F4] last:border-0" data-testid="renewals-missing-row">
      <td className="px-3 py-2.5 align-top text-left min-w-[14rem] max-w-[20rem]">
        <Cell vehicleId={v.id} vehicle={v} renter={renter} preview={preview} />
      </td>
      <td className="px-3 py-2.5 align-top text-center">
        <form
          className="inline-flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <DatePickerInput type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Registration Expires" className="h-9 w-[10.5rem]" data-testid="renewals-missing-date" />
          <Button type="submit" size="sm" disabled={!date || busy}>Save</Button>
        </form>
      </td>
    </tr>
  );
}
