import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ApplicantContactHistoryView } from "@/components/admin/ApplicantContactHistoryView";
import { addApplicantContactNote, listApplicantContactNotes } from "@/lib/applicant-contact-notes.functions";
import { applicantContactNoteError, type ApplicantContactNote } from "@/lib/applicant-contact-notes";

/**
 * Loads contact history for one applicant. When the table is not installed,
 * this renders nothing and the profile keeps the legacy notes box.
 */
export function ApplicantContactHistory({
  applicationId,
  legacyNotes,
  showPreviousNotes,
  onInstalled,
}: {
  applicationId: string;
  legacyNotes: string | null;
  showPreviousNotes: boolean;
  onInstalled: (installed: boolean) => void;
}) {
  const load = useServerFn(listApplicantContactNotes);
  const save = useServerFn(addApplicantContactNote);
  const [installed, setInstalled] = useState(false);
  const [entries, setEntries] = useState<ApplicantContactNote[]>([]);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const onInstalledRef = useRef(onInstalled);
  onInstalledRef.current = onInstalled;

  useEffect(() => {
    let live = true;
    setInstalled(false);
    onInstalledRef.current(false);
    setEntries([]);
    setDraft("");
    void load({ data: { applicationId } })
      .then((res) => {
        if (!live) return;
        setInstalled(res.installed);
        onInstalledRef.current(res.installed);
        if (res.installed) setEntries(res.entries);
      })
      .catch((e) => {
        if (!live) return;
        setInstalled(false);
        onInstalledRef.current(false);
        toast.error(e instanceof Error ? e.message : "Could Not Load Contact History");
      });
    return () => {
      live = false;
    };
  }, [applicationId, load]);

  async function add() {
    const why = applicantContactNoteError(draft);
    if (why || saving) {
      if (why && draft.trim()) toast.error(why);
      return;
    }
    setSaving(true);
    try {
      const entry = await save({ data: { applicationId, body: draft } });
      setEntries((rows) => [entry, ...rows.filter((row) => row.id !== entry.id)]);
      setDraft("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save The Note");
    } finally {
      setSaving(false);
    }
  }

  if (!installed) return null;
  return (
    <ApplicantContactHistoryView
      legacyNotes={legacyNotes}
      showPreviousNotes={showPreviousNotes}
      entries={entries}
      draft={draft}
      saving={saving}
      onDraft={setDraft}
      onAdd={() => void add()}
    />
  );
}
