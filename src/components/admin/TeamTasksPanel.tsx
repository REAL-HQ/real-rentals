import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ListTodo, AlertTriangle, CalendarClock, CheckCircle2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { KpiCard } from "./KpiCard";
import { VehicleRenterCell } from "./VehicleRenterCell";
import { VehicleCombobox } from "./VehicleCombobox";
import { AddPaymentDriverSelect } from "./AddPaymentDriverSelect";
import { ModalShell, ModalHeader, ModalBody, ModalFooter, ModalButton, inputCls } from "./modal";
import { DUE_PILL } from "./ProfileTasksNotes";
import { listTeamTasksAdmin, createTeamTaskAdmin, setTeamTaskStatusAdmin, type TaskLinks } from "@/lib/team-tasks.functions";
import { TASK_DUE_LABEL, TEAM_TASK_STATUS_LABEL, sortTasks, taskCounts, taskDue, type TeamTask } from "@/lib/team-tasks";
import { etToday } from "@/lib/money-rules";
import { fmtDate } from "@/lib/date-format";
import { DatePickerInput } from "@/components/ui/date-picker-input";

type View = "open" | "done" | "all";
const VIEWS: { id: View; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "done", label: "Done" },
  { id: "all", label: "All" },
];

/** Admin Tasks: team to-dos with an optional vehicle, rental or renter. Team only. */
export function TeamTasksPanel() {
  const load = useServerFn(listTeamTasksAdmin);
  const setStatus = useServerFn(setTeamTaskStatusAdmin);
  const [data, setData] = useState<{ enabled: boolean; tasks: TeamTask[]; links: TaskLinks } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("open");
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const today = etToday();

  const refresh = useCallback(async () => {
    try {
      const res = await load({ data: { status: "all" } } as any);
      if ("error" in res) return setError(res.error);
      setError(null);
      setData(res);
    } catch {
      setError("Could Not Load Tasks");
    }
  }, [load]);
  useEffect(() => { void refresh(); }, [refresh]);

  const counts = useMemo(() => taskCounts(data?.tasks ?? [], today), [data, today]);
  const rows = useMemo(() => {
    const all = data?.tasks ?? [];
    const shown = view === "all" ? all : all.filter((t) => (view === "open" ? t.status === "open" : t.status === "done"));
    return sortTasks(shown, today);
  }, [data, view, today]);

  async function change(t: TeamTask, status: "open" | "done") {
    setBusyId(t.id);
    try {
      const res = await setStatus({ data: { id: t.id, status } });
      if ("error" in res) toast.error(res.error);
      else await refresh();
    } finally {
      setBusyId(null);
    }
  }

  if (error) return <p className="text-[13px] text-[#D03020]">{error}</p>;
  if (!data) return <p className="text-[13px] text-[#55555E]">Loading Tasks</p>;

  return (
    <div className="space-y-4" data-testid="team-tasks">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard title="Open" value={counts.open.toLocaleString()} icon={ListTodo} tone="blue" testId="tasks-kpi-open" />
        <KpiCard title="Overdue" value={counts.overdue.toLocaleString()} icon={AlertTriangle} tone="red" testId="tasks-kpi-overdue" />
        <KpiCard title="Due Today" value={counts.today.toLocaleString()} icon={CalendarClock} tone="yellow" testId="tasks-kpi-today" />
        <KpiCard title="Done" value={counts.done.toLocaleString()} icon={CheckCircle2} tone="green" testId="tasks-kpi-done" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" onClick={() => setView(v.id)} className={`whitespace-nowrap rounded-full border px-3 py-1 text-[12px] font-medium ${view === v.id ? "border-[#111114] bg-[#111114] text-white" : "border-[#E5E7EB] bg-white text-[#111114]"}`}>
            {v.label}
          </button>
        ))}
        <button type="button" disabled={!data.enabled} onClick={() => setAdding(true)} className="ml-auto rounded-md bg-[#D03020] px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40" data-testid="add-task-button">
          + Add Task
        </button>
      </div>
      {!data.enabled ? (
        <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-white px-4 py-6 text-center text-[13px] text-[#55555E]" data-testid="tasks-not-on">Not Turned On</div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#EDEDF0] bg-white">
          <table className="w-full min-w-[920px] text-[13px]">
            <thead>
              <tr className="border-b border-[#EDEDF0] text-[12px] text-[#55555E]">
                <th className="px-4 py-2.5 text-center font-medium">Task</th>
                <th className="px-3 py-2.5 text-center font-medium">Due</th>
                <th className="px-3 py-2.5 text-center font-medium">Assignee</th>
                <th className="px-3 py-2.5 text-left font-medium">Vehicle &amp; Renter</th>
                <th className="px-3 py-2.5 text-center font-medium">Status</th>
                <th className="px-3 py-2.5 text-center font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-[#55555E]">Nothing Here</td></tr>
              ) : rows.map((t) => {
                const d = taskDue(t, today);
                const rental = t.rental_id ? data.links.rentals[t.rental_id] : null;
                const vehicleId = t.vehicle_id ?? rental?.vehicle_id ?? null;
                const renterId = t.application_id ?? rental?.application_id ?? null;
                const v = vehicleId ? data.links.vehicles[vehicleId] : null;
                const renter = renterId ? data.links.renters[renterId] : null;
                return (
                  <tr key={t.id} className="border-b border-[#F4F4F5] align-top last:border-0" data-testid="task-row">
                    <td className="max-w-[320px] px-4 py-3 text-center">
                      <div className="break-words font-medium text-[#111114]">{t.title}</div>
                      <div className="mt-0.5 text-[12px] text-[#8A8A93]">{t.source === "fleet" ? "FLEET" : t.created_by_label} · {fmtDate(t.created_at)}</div>
                    </td>
                    <td className="px-3 py-3 text-center">
                      {d !== "closed" ? <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[12px] font-medium ${DUE_PILL[d]}`}>{TASK_DUE_LABEL[d]}</span> : null}
                      {t.due_on ? <div className="mt-0.5 whitespace-nowrap text-[12px] text-[#55555E]">{fmtDate(t.due_on)}</div> : null}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-center">{t.assignee_label || "Anyone"}</td>
                    <td className="px-3 py-3 text-left">
                      {v || renter ? (
                        <VehicleRenterCell
                          vehicleId={vehicleId}
                          vehicle={v ? { year: v.year, make: v.make, model: v.model, plate: v.license_plate, vin: v.vin } : undefined}
                          renterName={renter?.full_name ?? null}
                          renterId={renterId}
                        />
                      ) : <span className="text-[#9A9AA3]">None</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-center">
                      {TEAM_TASK_STATUS_LABEL[t.status]}
                      {t.completed_at ? <div className="mt-0.5 text-[12px] text-[#55555E]">{fmtDate(t.completed_at)}</div> : null}
                    </td>
                    <td className="px-3 py-3 text-center">
                      {t.status === "open" ? (
                        <button type="button" disabled={busyId === t.id} onClick={() => void change(t, "done")} className="whitespace-nowrap rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-2.5 py-1 text-[12px] font-medium text-[#15803D]">Done</button>
                      ) : (
                        <button type="button" disabled={busyId === t.id} onClick={() => void change(t, "open")} className="whitespace-nowrap rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-[12px] font-medium">Reopen</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {adding ? <AddTaskDialog onClose={() => setAdding(false)} onSaved={async () => { setAdding(false); await refresh(); }} /> : null}
    </div>
  );
}

function AddTaskDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const create = useServerFn(createTeamTaskAdmin);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [assignee, setAssignee] = useState("");
  const [details, setDetails] = useState("");
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [renterId, setRenterId] = useState<string | null>(null);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [renters, setRenters] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (supabase as any).from("vehicles").select("id,year,make,model,trim,license_plate,vin,unit_number,status").is("archived_at", null).limit(500).then(({ data }: any) => setVehicles(data ?? []));
    void (supabase as any).from("applications").select("id,full_name,status,vehicle_id,email,phone").is("deleted_at", null).order("full_name").limit(2000).then(({ data }: any) => setRenters(data ?? []));
  }, []);

  async function save() {
    setBusy(true);
    try {
      const res = await create({ data: { title, due_on: due || null, assignee: assignee || null, details: details || null, vehicle_id: vehicleId, application_id: renterId } });
      if ("error" in res) return toast.error(res.error);
      toast.success("Task Added");
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalShell onClose={onClose} size="md" label="Add Task">
      <ModalHeader title="Add Task" onClose={onClose} />
      <ModalBody>
        <div className="space-y-4 text-sm">
          <label className="block text-xs">Title<input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className={`${inputCls} mt-1.5`} data-testid="task-title" /></label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs">Due Date<DatePickerInput type="date" value={due} onChange={(e) => setDue(e.target.value)} className={`${inputCls} mt-1.5`} /></label>
            <label className="text-xs">Assignee<input value={assignee} maxLength={80} onChange={(e) => setAssignee(e.target.value)} className={`${inputCls} mt-1.5`} /></label>
          </div>
          <div className="text-xs"><div className="mb-1.5">Vehicle</div><VehicleCombobox vehicles={vehicles} value={vehicleId} onChange={setVehicleId} placeholder="None" aria-label="Vehicle" /></div>
          <div className="text-xs"><div className="mb-1.5">Renter</div><AddPaymentDriverSelect drivers={renters} value={renterId} onChange={(id) => setRenterId(id)} /></div>
          <label className="block text-xs">Details<textarea value={details} maxLength={2000} onChange={(e) => setDetails(e.target.value)} rows={3} className="mt-1.5 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm" /></label>
        </div>
      </ModalBody>
      <ModalFooter>
        <ModalButton onClick={onClose}>Cancel</ModalButton>
        <ModalButton variant="primary" disabled={busy || !title.trim()} onClick={() => void save()}>Add Task</ModalButton>
      </ModalFooter>
    </ModalShell>
  );
}
