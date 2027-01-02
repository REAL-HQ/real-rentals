import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Pin, ListTodo } from "lucide-react";
import { SectionCard } from "./ui";
import { getProfileTasksNotes, createTeamTaskAdmin, setTeamTaskStatusAdmin, pinNoteAdmin, unpinNoteAdmin } from "@/lib/team-tasks.functions";
import { TASK_DUE_LABEL, sortTasks, taskDue, type PinnedNote, type TeamTask } from "@/lib/team-tasks";
import { etToday } from "@/lib/money-rules";
import { fmtDate } from "@/lib/date-format";
import { DatePickerInput } from "@/components/ui/date-picker-input";

export const DUE_PILL: Record<string, string> = {
  overdue: "bg-[#FEE2E2] border-[#FCA5A5] text-[#DC2626]",
  today: "bg-[#FEF9C3] border-[#FDE047] text-[#A16207]",
  upcoming: "bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]",
  none: "bg-white border-[#E5E7EB] text-[#55555E]",
  closed: "bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]",
};

/**
 * Pinned Notes and Tasks on a vehicle or renter profile. Team only.
 * Until the team_tasks migration is applied this shows "Not Turned On" and saves nothing.
 */
export function ProfileTasksNotes({ vehicleId, applicationId }: { vehicleId?: string; applicationId?: string }) {
  const load = useServerFn(getProfileTasksNotes);
  const addTask = useServerFn(createTeamTaskAdmin);
  const setStatus = useServerFn(setTeamTaskStatusAdmin);
  const pin = useServerFn(pinNoteAdmin);
  const unpin = useServerFn(unpinNoteAdmin);
  const [data, setData] = useState<{ enabled: boolean; tasks: TeamTask[]; notes: PinnedNote[] } | null>(null);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const today = etToday();
  const subject = vehicleId ? { vehicleId } : { applicationId: applicationId! };

  const refresh = useCallback(async () => {
    try {
      const res = await load({ data: subject } as any);
      if ("error" in res) return toast.error(res.error);
      setData(res);
    } catch {
      setData({ enabled: false, tasks: [], notes: [] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, vehicleId, applicationId]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function run(fn: () => Promise<any>) {
    setBusy(true);
    try {
      const res = await fn();
      if (res && "error" in res) toast.error(res.error);
      else await refresh();
      return res;
    } finally {
      setBusy(false);
    }
  }

  const open = data ? sortTasks(data.tasks.filter((t) => t.status === "open"), today) : [];
  const doneCount = data ? data.tasks.filter((t) => t.status === "done").length : 0;

  return (
    <SectionCard title="Tasks & Notes" icon={<ListTodo className="w-4 h-4" strokeWidth={1.75} />}>
      <div className="space-y-3" data-testid="profile-tasks-notes">
        {data && !data.enabled ? <div className="text-[13px] text-[#9A9AA3]">Not Turned On</div> : null}
        {data?.notes.map((n) => (
          <div key={n.id} className="flex items-start gap-2 rounded-lg border border-[#FDE047] bg-[#FEF9C3] px-3 py-2" data-testid="pinned-note">
            <Pin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#A16207]" strokeWidth={2} />
            <div className="min-w-0 flex-1">
              <div className="whitespace-pre-wrap break-words text-[13px] text-[#111114]">{n.body}</div>
              <div className="mt-0.5 text-[11px] text-[#854D0E]">{n.created_by_label} · {fmtDate(n.created_at)}</div>
            </div>
            <button type="button" disabled={busy} className="shrink-0 text-[11px] font-medium text-[#854D0E] underline" onClick={() => void run(() => unpin({ data: { id: n.id } }))}>Unpin</button>
          </div>
        ))}
        {open.map((t) => {
          const d = taskDue(t, today);
          return (
            <div key={t.id} className="flex items-start gap-2 rounded-lg border border-[#EDEDF0] px-3 py-2" data-testid="profile-task">
              <div className="min-w-0 flex-1">
                <div className="break-words text-[13px] font-medium text-[#111114]">{t.title}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#55555E]">
                  <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 font-medium ${DUE_PILL[d]}`}>{t.due_on ? `${TASK_DUE_LABEL[d]} · ${fmtDate(t.due_on)}` : TASK_DUE_LABEL[d]}</span>
                  {t.assignee_label ? <span className="whitespace-nowrap">{t.assignee_label}</span> : null}
                </div>
              </div>
              <button type="button" disabled={busy} className="shrink-0 rounded-md border border-[#86EFAC] bg-[#DCFCE7] px-2.5 py-1 text-[12px] font-medium text-[#15803D]" onClick={() => void run(() => setStatus({ data: { id: t.id, status: "done" } }))}>Done</button>
            </div>
          );
        })}
        {data?.enabled && !open.length && !data.notes.length ? <div className="text-[13px] text-[#9A9AA3]">Nothing Open</div> : null}
        {doneCount ? <div className="text-[12px] text-[#55555E]">{doneCount} Done</div> : null}
        {data?.enabled ? (
          <div className="space-y-2 border-t border-[#EDEDF0] pt-3">
            <div className="flex gap-2">
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="New Task" className="h-8 min-w-0 flex-1 rounded-md border border-[#E5E7EB] px-2 text-[13px]" data-testid="profile-task-title" />
              <DatePickerInput type="date" value={due} onChange={(e) => setDue(e.target.value)} className="h-8 w-[136px] shrink-0 rounded-md border border-[#E5E7EB] px-2 text-[12px]" aria-label="Due Date" />
              <button type="button" disabled={busy || !title.trim()} className="h-8 shrink-0 rounded-md bg-[#111114] px-3 text-[12px] font-medium text-white disabled:opacity-40" onClick={async () => {
                const res = await run(() => addTask({ data: { title, due_on: due || null, ...(vehicleId ? { vehicle_id: vehicleId } : { application_id: applicationId }) } }));
                if (res && !("error" in res)) { setTitle(""); setDue(""); }
              }}>Add</button>
            </div>
            <div className="flex gap-2">
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Pin A Note" className="h-8 min-w-0 flex-1 rounded-md border border-[#E5E7EB] px-2 text-[13px]" data-testid="profile-note-input" />
              <button type="button" disabled={busy || !note.trim()} className="h-8 shrink-0 rounded-md border border-[#E5E7EB] bg-white px-3 text-[12px] font-medium disabled:opacity-40" onClick={async () => {
                const res = await run(() => pin({ data: { body: note, ...subject } as any }));
                if (res && !("error" in res)) setNote("");
              }}>Pin</button>
            </div>
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}
