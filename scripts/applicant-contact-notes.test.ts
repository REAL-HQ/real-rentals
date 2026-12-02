// Applicant contact notes: the 2,000 cap is gone, and history is append-only.
// Fixture data only. No database and no network.
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { ApplicantContactHistoryView } from "../src/components/admin/ApplicantContactHistoryView";
import {
  APPLICANT_CONTACT_NOTE_MAX,
  applicantContactNoteError,
  applicantContactNotesMissing,
  legacyApplicantNotesError,
} from "../src/lib/applicant-contact-notes";
import { addApplicantContactNote, listApplicantContactNotes } from "../src/lib/applicant-contact-notes.server";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const LONG = `Saved note, ${2400} characters.\n` + "Called the applicant and left the verification result. ".repeat(50);
const actor = { userId: "11111111-1111-4111-8111-111111111111", email: "rosa@drivereal.com", role: "coordinator", tier: "coordinator" as const };

function fakeAdmin(state: {
  app?: { id: string; full_name: string } | null;
  rows?: Record<string, unknown>[];
  listError?: { code?: string; message?: string } | null;
  insertError?: { code?: string; message?: string } | null;
}) {
  const calls: { table: string; kind: string; payload: Record<string, unknown> | null }[] = [];
  const admin = {
    calls,
    from(table: string) {
      const op = { table, kind: "select", payload: null as Record<string, unknown> | null };
      calls.push(op);
      const done = () => {
        if (table === "applications") return { data: state.app === undefined ? { id: "app", full_name: "Pat Sample" } : state.app, error: null };
        if (op.kind === "insert") {
          if (state.insertError) return { data: null, error: state.insertError };
          return {
            data: {
              id: "note-new",
              body: op.payload?.body,
              author_label: op.payload?.author_label,
              created_at: "2026-12-02T19:30:00.000Z",
            },
            error: null,
          };
        }
        return { data: state.rows ?? [], error: state.listError ?? null };
      };
      const q: Record<string, unknown> = {};
      for (const name of ["select", "eq", "is", "order", "limit"]) q[name] = () => q;
      q.insert = (payload: Record<string, unknown>) => {
        op.kind = "insert";
        op.payload = payload;
        return q;
      };
      q.single = () => Promise.resolve(done());
      q.maybeSingle = () => Promise.resolve(done());
      q.then = (ok: (v: unknown) => unknown, err: (v: unknown) => unknown) => Promise.resolve(done()).then(ok, err);
      return q;
    },
  };
  return admin;
}

describe("note length", () => {
  test("a note over 2,000 characters is accepted, and 50,000 is the safety cap", () => {
    expect(LONG.length).toBeGreaterThan(2000);
    expect(LONG.length).toBeLessThan(APPLICANT_CONTACT_NOTE_MAX);
    expect(applicantContactNoteError(LONG)).toBeNull();
    expect(applicantContactNoteError("n".repeat(APPLICANT_CONTACT_NOTE_MAX))).toBeNull();
    expect(applicantContactNoteError("n".repeat(APPLICANT_CONTACT_NOTE_MAX + 1))).toMatch(/50,000/);
    expect(applicantContactNoteError("   ")).toMatch(/Required/);
    expect(legacyApplicantNotesError("n".repeat(2400))).toBeNull();
    expect(legacyApplicantNotesError("")).toBeNull();
    expect(legacyApplicantNotesError("n".repeat(APPLICANT_CONTACT_NOTE_MAX + 1))).toMatch(/50,000/);
  });

  test("a missing history table is recognized, and other errors are not", () => {
    expect(applicantContactNotesMissing({ code: "42P01", message: 'relation "public.applicant_contact_notes" does not exist' })).toBe(true);
    expect(applicantContactNotesMissing({ code: "PGRST205", message: "Could not find the table applicant_contact_notes in the schema cache" })).toBe(true);
    expect(applicantContactNotesMissing({ code: "42501", message: "permission denied" })).toBe(false);
  });
});

describe("history reads and writes", () => {
  test("a missing table hides history and does not throw", async () => {
    const admin = fakeAdmin({ listError: { code: "42P01", message: 'relation "public.applicant_contact_notes" does not exist' } });
    await expect(listApplicantContactNotes(admin as never, "app")).resolves.toEqual({ installed: false, entries: [] });
    expect(admin.calls.some((c) => c.table === "applications" && c.kind === "insert")).toBe(false);
  });

  test("entries come back newest first", async () => {
    const admin = fakeAdmin({
      rows: [
        { id: "old", body: "First call", author_label: "Rosa", created_at: "2026-12-01T15:00:00.000Z" },
        { id: "new", body: "Second call", author_label: "Dolmar Cross", created_at: "2026-12-02T19:30:00.000Z" },
      ],
    });
    const res = await listApplicantContactNotes(admin as never, "app");
    expect(res.installed).toBe(true);
    expect(res.entries.map((e) => e.id)).toEqual(["new", "old"]);
  });

  test("a long note saves with the staff author and does not rewrite applications.notes", async () => {
    const admin = fakeAdmin({});
    const audits: unknown[] = [];
    const entry = await addApplicantContactNote(admin as never, actor, "app-1", `  ${LONG}  `, async (_actor, audit) => {
      audits.push(audit);
    });
    expect(entry.body).toBe(LONG.trim());
    expect(entry.body.length).toBeGreaterThan(2000);
    expect(entry.authorLabel).toBe("Rosa");
    const insert = admin.calls.find((c) => c.kind === "insert");
    expect(insert?.table).toBe("applicant_contact_notes");
    expect(insert?.payload).toMatchObject({ application_id: "app-1", body: LONG.trim(), author_label: "Rosa" });
    expect(admin.calls.some((c) => c.table === "applications" && c.kind !== "select")).toBe(false);
    expect(JSON.stringify(audits)).not.toContain(LONG);
    expect(audits[0]).toMatchObject({ action: "application.contact_note_added", metadata: { characters: LONG.trim().length } });
  });

  test("an oversized note is refused before any query", async () => {
    const admin = fakeAdmin({});
    await expect(addApplicantContactNote(admin as never, actor, "app-1", "n".repeat(50_001), async () => {})).rejects.toThrow(/50,000/);
    expect(admin.calls).toHaveLength(0);
  });

  test("a missing applicant is refused", async () => {
    const admin = fakeAdmin({ app: null });
    await expect(addApplicantContactNote(admin as never, actor, "app-1", "Called back.", async () => {})).rejects.toThrow(/No Longer Exists/);
    expect(admin.calls.some((c) => c.kind === "insert")).toBe(false);
  });
});

describe("schema and screen", () => {
  const sql = read("supabase/migrations/20261202193000_applicant_contact_notes.sql");
  const fn = read("src/lib/applicant-contact-notes.functions.ts");
  const view = read("src/components/admin/ApplicantContactHistoryView.tsx");
  const panel = read("src/components/admin/DriversPanel.tsx");
  const life = read("src/lib/application-lifecycle.functions.ts");

  test("the migration is staff-only, append-only, and does not move existing notes", () => {
    expect(sql).toContain("NOT APPLIED");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("private.is_staff()");
    expect(sql).toContain("REVOKE ALL ON public.applicant_contact_notes FROM PUBLIC, anon, authenticated");
    expect(sql).toContain("GRANT SELECT ON public.applicant_contact_notes TO authenticated");
    expect(sql).toContain("GRANT ALL ON public.applicant_contact_notes TO service_role");
    expect(sql).not.toMatch(/CREATE POLICY[\s\S]*FOR (INSERT|UPDATE|DELETE)/);
    expect(sql).not.toMatch(/TO anon/);
    expect(sql).not.toMatch(/UPDATE public\.applications|applications\.notes\s*=/);
    expect(sql).not.toMatch(/INSERT INTO public\.applicant_contact_notes/);
    expect(sql).toContain("length(body) <= 50000");
  });

  test("staff are checked before the service-role client, and the old 2000 cap is only gone for applicant notes", () => {
    expect(fn.indexOf("requireStaff")).toBeLessThan(fn.indexOf("supabaseAdmin"));
    expect(fn).toContain(`.max(APPLICANT_CONTACT_NOTE_MAX)`);
    expect(fn).not.toContain(".max(2000)");
    expect(life).toContain("const text = z.string().max(2000).nullable()");
    expect(life).toContain("notes: applicantNotes.optional()");
    expect(life).toContain("APPLICANT_CONTACT_NOTE_MAX");
    expect(panel).toContain("ApplicantContactHistory");
    expect(panel).toContain("legacyApplicantNotesError");
    expect(panel).not.toMatch(/aria-label="Internal Notes"[\s\S]{0,400}maxLength/);
  });

  test("the history screen is append-only and keeps the old notes visible", () => {
    const previous = "Nov 2, 2026 4:10 PM ET: Called, no answer.";
    const html = renderToStaticMarkup(
      createElement(ApplicantContactHistoryView, {
        legacyNotes: previous,
        showPreviousNotes: true,
        draft: "",
        saving: false,
        onDraft: () => {},
        onAdd: () => {},
        entries: [
          { id: "new", body: LONG, authorLabel: "Rosa", createdAt: "2026-12-02T19:30:00.000Z" },
          { id: "old", body: "Left a voicemail about the license.", authorLabel: "Dolmar Cross", createdAt: "2026-12-01T16:04:00.000Z" },
        ],
      }),
    );
    expect(html).toContain("Contact History");
    expect(html).toContain(">Add<");
    expect(html).toContain("Previous Notes");
    expect(html).toContain(previous);
    expect(html).toContain(LONG);
    expect(html).toContain("Rosa");
    expect(html).toContain("ET");
    expect(html.indexOf(LONG)).toBeLessThan(html.indexOf("Left a voicemail"));
    expect(html).not.toMatch(/Delete|Edit Note|maxLength/);
    expect(view).not.toMatch(/gradient|border-l-|border-r-/);
  });
});
