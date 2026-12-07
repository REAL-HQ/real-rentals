import { SectionCard } from "@/components/admin/ui";
import { fmtActivityStamp } from "@/lib/date-format";
import {
  applicantContactNoteError,
  type ApplicantContactNote,
} from "@/lib/applicant-contact-notes";

/**
 * Contact history as staff see it. Append-only: there is no edit or delete control.
 * The previous applications.notes text is shown in full and is not rewritten here.
 */
export function ApplicantContactHistoryView({
  legacyNotes,
  showPreviousNotes,
  entries,
  draft,
  saving,
  onDraft,
  onAdd,
}: {
  legacyNotes: string | null;
  showPreviousNotes: boolean;
  entries: ApplicantContactNote[];
  draft: string;
  saving: boolean;
  onDraft: (value: string) => void;
  onAdd: () => void;
}) {
  const noteError = draft.trim() ? applicantContactNoteError(draft) : null;
  const canAdd = !saving && !applicantContactNoteError(draft);
  return (
    <SectionCard
      title="Contact History"
      right={
        <button
          type="button"
          data-contact-history-add
          disabled={!canAdd}
          onClick={onAdd}
          className="inline-flex h-8 items-center rounded-md bg-[#111114] px-3 text-[12px] font-medium text-white disabled:opacity-50"
        >
          {saving ? "Saving" : "Add"}
        </button>
      }
    >
      <div data-applicant-contact-history>
        <textarea
          value={draft}
          onChange={(e) => onDraft(e.target.value)}
          rows={4}
          aria-label="Contact Note"
          data-contact-history-input
          className="w-full rounded-md border border-[#EDEDF0] bg-white px-3 py-2 text-sm text-[#111114] focus:outline-none focus:ring-2 focus:ring-[#111114]/15"
        />
        {noteError ? (
          <p role="alert" className="mt-2 text-[12px] text-[#9B2C2C]">
            {noteError}
          </p>
        ) : null}
        {entries.length === 0 ? (
          <p className="mt-4 text-[13px] text-[#55555E]">No Notes Yet</p>
        ) : (
          <ul className="mt-4">
            {entries.map((entry) => (
              <li key={entry.id} data-contact-history-entry className="border-t border-[#EDEDF0] py-3 first:border-t-0">
                <div className="text-[11px] font-medium text-[#55555E]" data-contact-history-meta>
                  {[fmtActivityStamp(entry.createdAt), entry.authorLabel, entry.label].filter(Boolean).join(" · ")}
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[#111114]" data-contact-history-body>
                  {entry.body}
                </p>
              </li>
            ))}
          </ul>
        )}
        {showPreviousNotes && legacyNotes ? (
          <div className="mt-4 border-t border-[#EDEDF0] pt-4" data-previous-notes>
            <div className="text-[12px] font-semibold text-[#111114]">Previous Notes</div>
            <p className="mt-2 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[#111114]">{legacyNotes}</p>
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}
