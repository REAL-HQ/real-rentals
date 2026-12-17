import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Lock, StickyNote } from "lucide-react";
import { setInternalNote } from "@/lib/internal-notes.functions";
import { INTERNAL_NOTE_MAX } from "@/lib/internal-notes";

/**
 * Team-only Internal Notes on one Pickup / Return photo or one profile
 * document. Add Note opens a small box in place; the saved note shows under the
 * item with a Team Only tag. The renter never sees it: it is stored apart from
 * the photo and the document (see src/lib/internal-notes.ts).
 */
export function InternalNoteEditor({
  photoId,
  documentId,
  note,
  tone = "light",
}: {
  photoId?: string;
  documentId?: string;
  /** The note on file when the list loaded. */
  note: string | null;
  tone?: "light" | "tint";
}) {
  const save = useServerFn(setInternalNote);
  const [value, setValue] = useState<string | null>(note);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  // A fresh list (after an upload or a refresh) is the truth.
  useEffect(() => {
    setValue(note);
  }, [note]);

  async function commit(next: string | null) {
    setBusy(true);
    try {
      const res = await save({ data: { photoId, documentId, note: next } });
      setValue(res.internal_notes);
      setEditing(false);
      toast.success(res.internal_notes ? "Note saved" : "Note cleared");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the note");
    } finally {
      setBusy(false);
    }
  }

  const id = photoId ?? documentId;
  if (editing) {
    return (
      <div className="mt-1.5 space-y-1.5" data-testid={`internal-note-editor-${id}`}>
        <label className="flex items-center gap-1 text-[10px] font-semibold text-[#55555E]">
          <Lock className="h-3 w-3" /> Internal Notes · Team Only
        </label>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={INTERNAL_NOTE_MAX}
          rows={3}
          autoFocus
          aria-label="Internal Notes"
          className="w-full rounded-md border border-[#EDEDF0] bg-white px-2 py-1 text-[12px] text-[#111114] outline-none focus:border-[#C4C4CB]"
        />
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void commit(draft)}
            disabled={busy || (!draft.trim() && !value)}
            className="inline-flex items-center gap-1 rounded-md bg-[#111114] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null} Save
          </button>
          <button
            type="button"
            onClick={() => setEditing(false)}
            disabled={busy}
            className="rounded-md border border-[#EDEDF0] px-2 py-1 text-[11px] font-medium text-[#55555E] hover:border-[#C4C4CB] disabled:opacity-50"
          >
            Cancel
          </button>
          {value ? (
            <button
              type="button"
              onClick={() => void commit(null)}
              disabled={busy}
              className="rounded-md border border-[rgba(255,59,48,0.30)] px-2 py-1 text-[11px] font-medium text-[#D70015] hover:bg-[rgba(255,59,48,0.10)] disabled:opacity-50"
            >
              Clear
            </button>
          ) : null}
          <span className="ml-auto text-[10px] text-[#9A9AA3]">
            {draft.length}/{INTERNAL_NOTE_MAX}
          </span>
        </div>
      </div>
    );
  }

  if (!value) {
    return (
      <button
        type="button"
        onClick={() => {
          setDraft("");
          setEditing(true);
        }}
        data-testid={`internal-note-add-${id}`}
        className="mt-1 inline-flex items-center gap-1 rounded-md border border-[#EDEDF0] bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#55555E] hover:border-[#C4C4CB]"
      >
        <StickyNote className="h-3 w-3" /> Add Note
      </button>
    );
  }

  return (
    <div
      data-testid={`internal-note-${id}`}
      className={`mt-1.5 rounded-md border border-[#EDEDF0] px-2 py-1.5 ${tone === "tint" ? "bg-[#FAFAFB]" : "bg-[#FFFBEB]"}`}
    >
      <div className="flex items-center gap-1 text-[10px] font-semibold text-[#55555E]">
        <Lock className="h-3 w-3" aria-label="Team Only" /> Internal Notes
        <button
          type="button"
          onClick={() => {
            setDraft(value);
            setEditing(true);
          }}
          className="ml-auto font-medium text-[#55555E] underline hover:text-[#111114]"
        >
          Edit Note
        </button>
      </div>
      <p className="mt-0.5 whitespace-pre-wrap break-words text-[11px] leading-snug text-[#111114]">{value}</p>
    </div>
  );
}
