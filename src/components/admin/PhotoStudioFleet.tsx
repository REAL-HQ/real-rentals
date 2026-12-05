import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  approveAndPublishStudio, approveAndPublishStudioReady, getStudioFleetProgress, runStudioNextCar,
} from "@/lib/photo-studio-fleet.functions";
import { FAILED_CHECK_ATTENTION, describeStudioRun, studioRunToast, type StudioLabelCounts, type StudioRunHold } from "@/lib/photo-studio-fleet";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { useTableSort } from "@/lib/use-table-sort";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { LinkedVehicleCell } from "./VehicleCell";

type Row = Awaited<ReturnType<typeof getStudioFleetProgress>>["rows"][number];

const btn = "rounded-md border border-[#EDEDF0] bg-white px-2.5 py-1 text-[12px] font-medium text-[#111114] hover:bg-[#F4F4F6] disabled:opacity-50";

/** Fleet-wide Photo Studio progress. One click runs cars until the cap; the Owner publishes ready sets. */
export function PhotoStudioFleet({ onChanged }: { onChanged?: () => void }) {
  const load = useServerFn(getStudioFleetProgress);
  const next = useServerFn(runStudioNextCar);
  const publishOne = useServerFn(approveAndPublishStudio);
  const publishAll = useServerFn(approveAndPublishStudioReady);
  const [rows, setRows] = useState<Row[]>([]);
  const [canRun, setCanRun] = useState(false);
  const [canPublish, setCanPublish] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const sorted = useTableSort(rows, {
    vehicle: { kind: "text", get: (row) => vehicleSortText({ year: row.year, make: row.make, model: row.model, label: row.label, plate: row.plate, vin: row.vin }) },
    labeled: { kind: "number", firstDir: "desc", get: (row) => row.labeled },
    unknown: { kind: "number", firstDir: "desc", get: (row) => row.unknown },
    generated: { kind: "number", firstDir: "desc", get: (row) => row.generated },
    approved: { kind: "number", firstDir: "desc", get: (row) => row.approved },
    published: { kind: "number", firstDir: "desc", get: (row) => row.published },
    state: { kind: "status", get: (row) => row.state },
  });

  const refresh = useCallback(async () => {
    try {
      const r = await load();
      setRows(r.rows);
      setCanRun(r.canRun);
      setCanPublish(r.canPublish);
      setEnabled(r.enabled);
    } catch {
      setRows([]);
    }
  }, [load]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function runAll() {
    if (busy) return;
    if (!window.confirm("Label unlabeled photos, then generate the missing shots for every car still in the fleet? For Sale, Archived, Retired, and Sold are skipped. The daily image limit and monthly cap still apply. Cars that do not fit today stay as Continues Tomorrow. The same button continues the next day.")) return;
    setBusy(true);
    const skip: string[] = [];
    let worked = 0;
    let held: StudioRunHold = null;
    const totals: StudioLabelCounts = { labeled: 0, lowConfidence: 0, failed: 0 };
    let reported = false;
    const showRun = () => {
      reported = true;
      const note = studioRunToast(worked, totals, held);
      if (note.level === "error") toast.error(note.text);
      else if (note.level === "message") toast.message(note.text);
      else toast.success(note.text);
    };
    try {
      for (let n = 0; n < 40; n++) {
        const r = await next({ data: { skipIds: skip } });
        totals.labeled += r.labels.labeled;
        totals.lowConfidence += r.labels.lowConfidence;
        totals.failed += r.labels.failed;
        if (!r.ok) {
          reported = true;
          const base = "error" in r ? r.error : "Could not run Photo Studio.";
          if (totals.failed > 0) toast.error(`${base} ${describeStudioRun(worked, totals, held)}`);
          else toast.error(base);
          break;
        }
        if (r.outcome === "continues_tomorrow" || r.outcome === "monthly_cap") {
          held = r.outcome;
          if (r.vehicleId) { skip.push(r.vehicleId); continue; }
          showRun();
          break;
        }
        if (r.outcome === "done") {
          showRun();
          break;
        }
        if (r.vehicleId) skip.push(r.vehicleId);
        worked++;
      }
      if (!reported && totals.failed > 0) showRun();
      await refresh();
      onChanged?.();
    } catch (e) {
      const base = e instanceof Error && e.message === "Forbidden" ? "Running Photo Studio is Manager-only." : "Could not run Photo Studio.";
      toast.error(!reported && totals.failed > 0 ? `${base} ${describeStudioRun(worked, totals, held)}` : base);
    } finally {
      setBusy(false);
    }
  }

  async function publishReady() {
    if (busy) return;
    const count = rows.filter((r) => r.ready && r.state !== "Published").length;
    if (!count) { toast.message("No Ready Sets"); return; }
    if (!window.confirm(`Approve and publish ${count} ready ${count === 1 ? "set" : "sets"}? Only complete sets that passed the identity check are included.`)) return;
    setBusy(true);
    try {
      const r = await publishAll();
      toast.success(`Published ${r.published} ${r.published === 1 ? "set" : "sets"}.`);
      await refresh();
      onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error && e.message === "Forbidden" ? "Publishing is Admin-only." : "Could not publish.");
    } finally { setBusy(false); }
  }

  async function publishCar(row: Row) {
    if (busy) return;
    if (!window.confirm(`Approve and publish the set for ${row.label}?`)) return;
    setBusy(true);
    try {
      const r = await publishOne({ data: { vehicleId: row.vehicleId } });
      if (!r.ok) toast.error(r.error);
      else toast.success(`Published ${row.label}.`);
      await refresh();
      onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error && e.message === "Forbidden" ? "Publishing is Admin-only." : "Could not publish.");
    } finally { setBusy(false); }
  }

  return (
    <div className="mb-4 rounded-xl border border-[#EDEDF0] bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-[#EDEDF0] px-3 py-2">
        <div className="min-w-0 flex-1 text-[13px] font-semibold text-[#111114]">Fleet Photo Studio</div>
        {canRun && <button type="button" className={btn} disabled={busy || !enabled} onClick={() => void runAll()}>Run All Cars</button>}
        {canPublish && <button type="button" className={btn} disabled={busy} onClick={() => void publishReady()}>Approve & Publish All Ready</button>}
      </div>
      <p className="px-3 pt-2 text-[11px] text-[#55555E]">For Sale, Archived, Retired, and Sold are not listed. A set is Ready only when every shot passed the identity check.</p>
      {rows.length === 0 ? <p className="px-3 py-3 text-[12px] text-[#55555E]">No Vehicles In The Working Fleet</p> : (
        <div className="overflow-x-auto px-3 py-2">
          <table className="w-full text-left text-[12px] text-[#111114]">
            <thead>
              <tr className="text-[10px] font-semibold text-[#9A9AA3]">
                <SortableColumnHeader label="Vehicle" className="py-1 pr-3 font-semibold" {...sorted.header("vehicle")} />
                <SortableColumnHeader label="Labeled" className="py-1 pr-3 font-semibold" {...sorted.header("labeled")} />
                <SortableColumnHeader label="Unknown" className="py-1 pr-3 font-semibold" {...sorted.header("unknown")} />
                <SortableColumnHeader label="Generated" className="py-1 pr-3 font-semibold" {...sorted.header("generated")} />
                <SortableColumnHeader label="Approved" className="py-1 pr-3 font-semibold" {...sorted.header("approved")} />
                <SortableColumnHeader label="Published" className="py-1 pr-3 font-semibold" {...sorted.header("published")} />
                <SortableColumnHeader label="State" className="py-1 pr-3 font-semibold" {...sorted.header("state")} />
                {canPublish && <th className="py-1 font-semibold"> </th>}
              </tr>
            </thead>
            <tbody>
              {sorted.rows.map((row) => (
                <tr key={row.vehicleId} className="border-t border-[#EDEDF0]">
                  <td className="min-w-0 max-w-[16rem] py-1.5 pr-3"><LinkedVehicleCell vehicleId={row.vehicleId} size="sm" fallback={{ label: row.label, year: row.year, make: row.make, model: row.model, plate: row.plate, vin: row.vin }} /></td>
                  <td className="py-1.5 pr-3">{row.labeled}</td>
                  <td className="py-1.5 pr-3">{row.unknown}</td>
                  <td className="py-1.5 pr-3">{row.generated}</td>
                  <td className="py-1.5 pr-3">{row.approved}</td>
                  <td className="py-1.5 pr-3">{row.published}</td>
                  <td className={`py-1.5 pr-3${row.state === FAILED_CHECK_ATTENTION ? " font-medium text-[#9A6A00]" : ""}`}>{row.state}</td>
                  {canPublish && (
                    <td className="py-1.5 text-right">
                      {row.ready && row.state !== "Published" && (
                        <button type="button" className={btn} disabled={busy} onClick={() => void publishCar(row)}>Approve & Publish</button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
