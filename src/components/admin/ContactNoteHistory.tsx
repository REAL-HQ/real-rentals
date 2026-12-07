import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CalendarDays, Loader2 } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { fmtActivityStamp, fmtDate } from "@/lib/date-format";
import {
  contactAuthorLabel,
  contactHistoryAuthor,
  contactStatusBlockers,
  contactStatusForm,
  contactStatusLabel,
  readContactStatus,
  type ContactStatusState,
} from "@/lib/contact-status";
import { getContactStatusHistory, setContactStatus, type ContactStatusEvent } from "@/lib/contact-status.functions";

/** Shared width for the Contact and Status popups, so the Latest Note line and history fit. */
export const CONTACT_NOTE_POPOVER_CLASS =
  "w-[min(44rem,calc(100vw-2rem))] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-0";

/** Display-only preview of the stored note: clamps to about 5 lines, never alters the text. */
export function NotePreview({ note }: { note: string | null | undefined }) {
  const [expanded, setExpanded] = useState(false);
  if (!note) return <div className="mt-1 text-[12px] text-muted-foreground">No Note</div>;
  const long = note.length > 220 || note.split("\n").length > 5;
  return (
    <div className="mt-1">
      <p
        className={`whitespace-pre-wrap break-words text-[12px] leading-[1.45] text-foreground ${
          expanded ? "max-h-48 overflow-y-auto" : "line-clamp-5"
        }`}
        data-contact-status-note
      >
        {note}
      </p>
      {long && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 text-[11px] font-medium text-muted-foreground underline-offset-2 hover:underline"
        >
          {expanded ? "View Less" : "View More"}
        </button>
      )}
    </div>
  );
}

/**
 * Right-hand notes panel shared by the Contact Status and Application Status
 * popups: Latest Note with date, time and author on one line, then a
 * scrollable history of every staff and FLEET note from the audit log.
 */
export function ContactNotePanel({
  applicationId,
  row,
  open,
  allowAddNote = true,
  onSaved,
}: {
  applicationId: string;
  row: unknown;
  /** Load history only while the popup is open, not for every row in the list. */
  open: boolean;
  allowAddNote?: boolean;
  onSaved?: (state: ContactStatusState) => void;
}) {
  const { state } = readContactStatus(row);
  const loadHistory = useServerFn(getContactStatusHistory);
  const save = useServerFn(setContactStatus);
  const [history, setHistory] = useState<ContactStatusEvent[] | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!open) {
      setHistory(null);
      setNote("");
      return;
    }
    let live = true;
    setHistory(null);
    void loadHistory({ data: { applicationId } })
      .then((rows) => {
        if (live) setHistory(rows);
      })
      .catch(() => {
        if (live) setHistory([]);
      });
    return () => {
      live = false;
    };
  }, [open, applicationId, loadHistory, tick]);

  const form = contactStatusForm(state.status);
  const canAddNote = allowAddNote && form.note !== "off";
  async function addNote() {
    const text = note.trim();
    if (!text || saving || !canAddNote) return;
    const draft = {
      status: state.status,
      note: text,
      followUpOn: form.followUp === "off" ? "" : (state.followUpOn ?? ""),
    };
    const why = contactStatusBlockers(draft, { existingFollowUpOn: state.followUpOn });
    if (why.length) {
      toast.error(why.map((b) => b.why).join(" "));
      return;
    }
    setSaving(true);
    try {
      const res = await save({
        data: {
          applicationId,
          status: draft.status,
          note: text,
          followUpOn: draft.followUpOn || undefined,
        },
      });
      onSaved?.(res.state);
      setNote("");
      setTick((n) => n + 1);
      toast.success("Note saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the note");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ContactNoteDetails
      state={state}
      history={history}
      canAddNote={canAddNote}
      note={note}
      saving={saving}
      onNote={setNote}
      onSave={() => void addNote()}
    />
  );
}

/** The name on a history row: the server's full name, else the mailbox fallback. */
export function contactNoteAuthor(event: Pick<ContactStatusEvent, "actor" | "author" | "byFleet">): string {
  const given = event.author?.trim();
  if (given) return given;
  return contactHistoryAuthor(event.actor, event.byFleet);
}

/**
 * The notes column of the Contact Status and Application Status popovers.
 * Presentational: the panel above owns loading and saving.
 */
export function ContactNoteDetails({
  state,
  history,
  canAddNote,
  note,
  saving,
  onNote,
  onSave,
}: {
  state: ContactStatusState;
  history: ContactStatusEvent[] | null;
  canAddNote: boolean;
  note: string;
  saving: boolean;
  onNote: (value: string) => void;
  onSave: () => void;
}) {
  const latest = history?.[0];
  const headerAt = latest?.at ?? state.changedAt;
  // The Contact Status row holds only its own note. When the newest line is
  // FLEET's or a staff contact note, that line is the latest note.
  const latestFromOtherSource = !!latest?.source && latest.source !== "contact_status" && !!latest.note;
  const headerAuthor = latest ? contactNoteAuthor(latest) : contactAuthorLabel(state.changedBy);
  return (
    <div
      className="min-w-0 flex-1 border-t border-border px-3 py-2 sm:border-l sm:border-t-0"
      data-contact-status-details
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="py-0.5 text-[10px] font-medium tracking-wider text-muted-foreground">Next Follow-Up</div>
      <div className="mt-1 text-[12px] text-foreground">
        {state.followUpOn ? (
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="h-3 w-3 text-muted-foreground" />
            {fmtDate(state.followUpOn)}
          </span>
        ) : (
          <span className="text-muted-foreground">Not Set</span>
        )}
      </div>

      <div
        className="mt-4 text-[10px] font-medium tracking-wider text-muted-foreground"
        data-contact-status-latest-head
      >
        <span className="inline-flex flex-wrap items-baseline gap-x-1.5 whitespace-nowrap">
          <span>Latest Note</span>
          {headerAt ? <span>· {fmtActivityStamp(headerAt)}</span> : null}
          {headerAuthor ? (
            <span>
              · <span data-contact-status-note-author>{headerAuthor}</span>
            </span>
          ) : null}
        </span>
      </div>
      <NotePreview note={latestFromOtherSource ? latest?.note : state.note} />

      <div className="mt-4" data-contact-status-history>
        <div className="text-[10px] font-medium tracking-wider text-muted-foreground">Note History</div>
        {history == null ? (
          <div className="mt-2 flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" /> Loading notes…
          </div>
        ) : history.length === 0 ? (
          <div className="mt-1 text-[12px] text-muted-foreground">No Earlier Notes</div>
        ) : (
          <ul className="mt-1 max-h-56 overflow-y-auto divide-y divide-border">
            {history.map((event, i) => {
              const author = contactNoteAuthor(event);
              const when = event.at ? fmtActivityStamp(event.at) : "";
              const status = event.to ? contactStatusLabel(event.to) : (event.label ?? null);
              return (
                <li key={event.id ?? `${event.at}-${i}`} className="py-2" data-contact-history-row>
                  <div className="text-[10px] font-medium text-muted-foreground">
                    {[when, author, status].filter(Boolean).join(" · ")}
                  </div>
                  {event.note ? (
                    <p className="mt-0.5 whitespace-pre-wrap break-words text-[12px] leading-[1.45] text-foreground">
                      {event.note}
                    </p>
                  ) : (
                    <p className="mt-0.5 text-[12px] text-muted-foreground">No Note</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {canAddNote ? (
        <div className="mt-3 border-t border-border pt-3" data-contact-add-note>
          <label className="block">
            <span className="text-[11px] font-medium text-muted-foreground">Add A Note</span>
            <Textarea
              value={note}
              onChange={(e) => onNote(e.target.value)}
              rows={2}
              maxLength={1000}
              className="mt-1 text-[13px]"
              placeholder="Visible to staff and FLEET"
            />
          </label>
          <button
            type="button"
            data-contact-add-note-save
            disabled={saving || !note.trim()}
            onClick={onSave}
            className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-black px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {saving ? "Saving…" : "Save Note"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
