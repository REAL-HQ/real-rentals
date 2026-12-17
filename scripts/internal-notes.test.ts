// Internal Notes: team-only notes on Pickup / Return photos and driver profile
// documents. FLEET + staff save path, validation, Owner Only guard, graceful
// "table not there yet", and the renter boundary. Network refused; fake database.
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: any) => { throw new Error(`network refused in test: ${url}`); }) as any;
const N = await import("@/lib/internal-notes.server");
const P = await import("@/lib/internal-notes");

type Row = Record<string, any>;
function fakeDb(seed: Record<string, Row[]>, opts: { noNotesTable?: boolean; failNotesWrite?: boolean } = {}) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  let n = 1;
  function from(table: string) {
    state[table] ??= [];
    let op = "select"; let payload: any = null; let single = false; let lim: number | null = null;
    const f: ((r: Row) => boolean)[] = [];
    const q: any = {
      select: () => q,
      insert: (r: Row) => { op = "insert"; payload = r; return q; },
      update: (r: Row) => { op = "update"; payload = r; return q; },
      delete: () => { op = "delete"; return q; },
      eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
      order: () => q,
      limit: (x: number) => { lim = x; return q; },
      maybeSingle: () => { single = true; return q; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    function run() {
      if (table === "internal_notes" && opts.noNotesTable)
        return { data: null, error: { code: "42P01", message: 'relation "public.internal_notes" does not exist' } };
      if (table === "internal_notes" && opts.failNotesWrite && op !== "select") return { data: null, error: { message: "boom" } };
      const rows = state[table];
      if (op === "insert") { rows.push({ id: `${table}-${n++}`, ...payload }); return { data: null, error: null }; }
      let m = rows.filter((r) => f.every((x) => x(r)));
      if (op === "update") { for (const r of m) Object.assign(r, payload); return { data: null, error: null }; }
      if (op === "delete") { state[table] = rows.filter((r) => !m.includes(r)); return { data: null, error: null }; }
      if (lim != null) m = m.slice(0, lim);
      return { data: single ? m[0] ?? null : m, error: null };
    }
    return q;
  }
  return { from, state };
}

const KEY = "k".repeat(40);
const ENV = { FLEET_API_KEY: KEY };
const RENTAL = "36973513-480e-4423-8129-2e37324ac455";
const LEAD = "f85939d0-9e81-4cff-9492-9f7f4358d117";
const PH1 = "8f3f3c4a-6cd4-450c-b749-a7be91526260";
const PH2 = "0b9da6d6-dc17-49e3-a776-f67c008792ad";
const PH3 = "e20e1867-4807-4ca9-a128-e00f0fb9897d";
const DOC = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DOC_OO = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DOC_REC = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MISSING = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const photo = (id: string, extra: Row = {}) => ({ id, rental_id: RENTAL, application_id: LEAD, phase: "checkin", caption: "Repo Photo", file_name: "a.jpg", media_type: "photo", captured_by_role: "staff", created_at: "2026-12-01T00:00:00Z", storage_bucket: "condition-media", storage_path: "SECRET/PATH.jpg", share_path: "SECRET/PATH.jpg.share", ...extra });
const seed = () => ({
  condition_media: [photo(PH1), photo(PH2), photo(PH3), photo("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", { rental_id: "other", application_id: "other" })],
  documents: [
    { id: DOC, driver_id: LEAD, category: "license_front", label: "License", file_name: "l.jpg", is_current: true, created_at: "2026-12-01T00:00:00Z", owner_only: false },
    { id: DOC_OO, driver_id: null, category: "other", label: "Loan", file_name: "loan.pdf", is_current: true, created_at: "2026-12-01T00:00:00Z", owner_only: true },
    { id: DOC_REC, driver_id: LEAD, category: "verification_recording", label: "Call", file_name: "c.mp3", is_current: true, created_at: "2026-12-01T00:00:00Z", owner_only: false },
  ],
  internal_notes: [] as Row[],
  audit_log: [] as Row[],
});

function call(db: any, body: any, o: { method?: string; key?: string; env?: any; raw?: string } = {}) {
  const audits: any[] = [];
  const method = o.method ?? "POST";
  const req = new Request("https://x/api/public/fleet/internal-notes", {
    method,
    headers: { authorization: `Bearer ${o.key ?? KEY}`, "content-type": "application/json" },
    body: o.raw ?? JSON.stringify(body),
  });
  return N.handleFleetInternalNote(req, { admin: db, env: o.env ?? ENV, audit: async (e) => { audits.push(e); } })
    .then(async (r) => ({ status: r.status, json: (await r.json()) as any, audits }));
}
function get(db: any, qs: string, key = KEY) {
  const req = new Request(`https://x/api/public/fleet/internal-notes?${qs}`, { method: "GET", headers: { authorization: `Bearer ${key}` } });
  return N.handleFleetInternalNote(req, { admin: db, env: ENV }).then(async (r) => ({ status: r.status, json: (await r.json()) as any }));
}

describe("parseInternalNote", () => {
  test("keeps text and line breaks, clears on null or blank, refuses non-text and over the limit", () => {
    expect(P.parseInternalNote("  Taken late \r\n because the car was parked  ")).toBe("Taken late \n because the car was parked");
    expect(P.parseInternalNote("")).toBe(null);
    expect(P.parseInternalNote("   \n ")).toBe(null);
    expect(P.parseInternalNote(null)).toBe(null);
    expect(P.parseInternalNote(5)).toBe("invalid");
    expect(P.parseInternalNote({})).toBe("invalid");
    expect(P.parseInternalNote(undefined)).toBe("invalid");
    expect(P.parseInternalNote("x".repeat(P.INTERNAL_NOTE_MAX))).toHaveLength(P.INTERNAL_NOTE_MAX);
    expect(P.parseInternalNote("x".repeat(P.INTERNAL_NOTE_MAX + 1))).toBe("invalid");
    expect(P.parseInternalNote("a\u0000b")).toBe("ab");
  });
});

describe("FLEET internal-notes: write", () => {
  test("Bearer key required (401), not configured (503), wrong method (405), bad JSON (400)", async () => {
    const db = fakeDb(seed());
    expect((await call(db, { photo_id: PH1, note: "x" }, { key: "wrong".repeat(10) })).status).toBe(401);
    expect((await call(db, { photo_id: PH1, note: "x" }, { env: { FLEET_API_KEY: "short" } })).status).toBe(503);
    expect((await call(db, {}, { method: "PUT" })).status).toBe(405);
    expect((await call(db, {}, { raw: "{nope" })).status).toBe(400);
    expect((await get(db, `rental_id=${RENTAL}`, "wrong".repeat(10))).status).toBe(401);
    expect(db.state.internal_notes.length).toBe(0);
  });

  test("adds, updates and clears a Return photo note; audits each change, not a repeat", async () => {
    const db = fakeDb(seed());
    const a = await call(db, { photo_id: PH1, note: "Taken late: car was recovered Nov 19." });
    expect(a.status).toBe(200);
    expect(a.json).toMatchObject({ ok: true, target: "photo", id: PH1, internal_notes: "Taken late: car was recovered Nov 19.", changed: true, cleared: false });
    expect(db.state.internal_notes).toHaveLength(1);
    expect(db.state.internal_notes[0]).toMatchObject({ media_id: PH1, updated_by_label: "FLEET (automated)", updated_by: null });
    expect(a.audits[0]).toMatchObject({ action: "photo.internal_note", entityType: "condition_media", entityId: PH1 });
    expect(a.audits[0].metadata).toMatchObject({ change: "added", rental_id: RENTAL, stage: "return", actor: "FLEET (automated)" });

    const again = await call(db, { photo_id: PH1, note: "Taken late: car was recovered Nov 19." }, { method: "PATCH" });
    expect(again.json).toMatchObject({ ok: true, changed: false });
    expect(again.audits).toHaveLength(0);

    const up = await call(db, { photo_id: PH1, note: "Taken late, see profile notes." }, { method: "PATCH" });
    expect(up.json.changed).toBe(true);
    expect(up.audits[0].metadata).toMatchObject({ change: "updated", previous_note: "Taken late: car was recovered Nov 19." });
    expect(db.state.internal_notes).toHaveLength(1);

    const clr = await call(db, { photo_id: PH1, note: "" });
    expect(clr.json).toMatchObject({ ok: true, internal_notes: null, changed: true, cleared: true });
    expect(clr.audits[0].metadata.change).toBe("cleared");
    expect(db.state.internal_notes).toHaveLength(0);
    const clr2 = await call(db, { photo_id: PH1, note: null });
    expect(clr2.json).toMatchObject({ ok: true, changed: false, cleared: false });
    expect(clr2.audits).toHaveLength(0);
  });

  test("notes the three Heather Return photos independently", async () => {
    const db = fakeDb(seed());
    for (const id of [PH1, PH2, PH3]) expect((await call(db, { photo_id: id, note: `note for ${id.slice(0, 4)}` })).status).toBe(200);
    expect(db.state.internal_notes.map((r: Row) => r.media_id).sort()).toEqual([PH1, PH2, PH3].sort());
  });

  test("documents: add, update and clear; the photo and document tables are never written", async () => {
    const db = fakeDb(seed());
    const before = JSON.stringify([db.state.condition_media, db.state.documents]);
    const a = await call(db, { document_id: DOC, note: "Renter sent a new license Dec 2." });
    expect(a.json).toMatchObject({ ok: true, target: "document", id: DOC, changed: true });
    expect(db.state.internal_notes[0]).toMatchObject({ document_id: DOC });
    expect(a.audits[0]).toMatchObject({ action: "document.internal_note", entityType: "document", entityId: DOC });
    expect((await call(db, { document_id: DOC, note: "" })).json.cleared).toBe(true);
    expect(JSON.stringify([db.state.condition_media, db.state.documents])).toBe(before);
  });

  test("validation: exactly one id, UUIDs, note required, 2000 max", async () => {
    const db = fakeDb(seed());
    for (const body of [
      { note: "x" },
      { photo_id: PH1, document_id: DOC, note: "x" },
      { photo_id: "not-a-uuid", note: "x" },
      { document_id: "nope", note: "x" },
      { photo_id: PH1 },
      { photo_id: PH1, note: 42 },
      { photo_id: PH1, note: ["x"] },
      { photo_id: PH1, note: "x".repeat(2001) },
      { photo_id: PH1, note: "x", action: "bogus" },
    ]) {
      const r = await call(db, body);
      expect([r.status, JSON.stringify(body).slice(0, 60)]).toEqual([400, JSON.stringify(body).slice(0, 60)]);
      expect(r.json.ok).toBe(false);
    }
    expect((await call(db, { photo_id: PH1, note: "x".repeat(2000) })).status).toBe(200);
    expect(db.state.internal_notes).toHaveLength(1);
  });

  test("404 for a photo or document that does not exist", async () => {
    const db = fakeDb(seed());
    expect((await call(db, { photo_id: MISSING, note: "x" })).status).toBe(404);
    expect((await call(db, { document_id: MISSING, note: "x" })).status).toBe(404);
    expect(db.state.internal_notes).toHaveLength(0);
  });

  test("Owner Only documents read as not found and a restricted category is refused for FLEET", async () => {
    const db = fakeDb(seed());
    expect((await call(db, { document_id: DOC_OO, note: "x" })).status).toBe(404);
    const rec = await call(db, { document_id: DOC_REC, note: "x" });
    expect(rec.status).toBe(403);
    expect(rec.json.reason).toBe("restricted_document");
    expect(db.state.internal_notes).toHaveLength(0);
    // An Owner (staff path) may.
    const asOwner = await N.saveInternalNote(db, { subject: "document", id: DOC_OO, note: "private", actor: { userId: "u1", label: "owner@x" }, allowRestricted: true });
    expect(asOwner.ok).toBe(true);
    const asManager = await N.saveInternalNote(db, { subject: "document", id: DOC_REC, note: "x", actor: { userId: "u2", label: "m@x" }, allowRestricted: false });
    expect(asManager).toMatchObject({ ok: false, status: 403 });
    expect(db.state.internal_notes[0]).toMatchObject({ document_id: DOC_OO, updated_by: "u1", updated_by_label: "owner@x" });
  });

  test("staff save carries who wrote it", async () => {
    const db = fakeDb(seed());
    const r = await N.saveInternalNote(db, { subject: "photo", id: PH2, note: "Late: see FLEET note", actor: { userId: "11111111-1111-4111-8111-111111111111", label: "rosa@team" }, allowRestricted: false });
    expect(r).toMatchObject({ ok: true, changed: true, internal_notes: "Late: see FLEET note" });
    expect(db.state.internal_notes[0]).toMatchObject({ media_id: PH2, updated_by_label: "rosa@team" });
  });
});

describe("Internal Notes before the table exists", () => {
  test("a save says so and changes nothing; reads show no notes", async () => {
    const db = fakeDb(seed(), { noNotesTable: true });
    const w = await call(db, { photo_id: PH1, note: "x" });
    expect(w.status).toBe(503);
    expect(w.json.reason).toBe("notes_not_enabled");
    expect(w.json.error).toBe(P.NOTES_NOT_ON_YET);
    expect(w.audits).toHaveLength(0);
    const l = await get(db, `rental_id=${RENTAL}`);
    expect(l.status).toBe(200);
    expect(l.json.photos).toHaveLength(3);
    expect(l.json.photos.every((p: any) => p.internal_notes === null)).toBe(true);
    expect((await N.loadInternalNotes(db, "photo", [PH1])).size).toBe(0);
  });
  test("a failed write reports nothing saved", async () => {
    const db = fakeDb(seed(), { failNotesWrite: true });
    const w = await call(db, { photo_id: PH1, note: "x" });
    expect(w.status).toBe(503);
    expect(w.audits).toHaveLength(0);
  });
});

describe("FLEET internal-notes: read", () => {
  test("GET by rental lists its photos with internal_notes, and never a file path or link", async () => {
    const db = fakeDb(seed());
    await call(db, { photo_id: PH1, note: "late" });
    const r = await get(db, `rental_id=${RENTAL}`);
    expect(r.status).toBe(200);
    expect(r.json.photos.map((p: any) => p.id).sort()).toEqual([PH1, PH2, PH3].sort());
    expect(r.json.photos.find((p: any) => p.id === PH1)).toMatchObject({ stage: "return", internal_notes: "late", rental_id: RENTAL });
    expect(r.json.photos.find((p: any) => p.id === PH2).internal_notes).toBe(null);
    expect(r.json.documents).toEqual([]);
    expect(JSON.stringify(r.json)).not.toMatch(/SECRET|storage_path|share_path|signed|url/i);
  });
  test("GET by lead lists photos and documents, but not Owner Only or Owner-tier documents", async () => {
    const db = fakeDb(seed());
    await call(db, { document_id: DOC, note: "doc note" });
    const r = await get(db, `lead_id=${LEAD}`);
    expect(r.json.documents.map((d: any) => d.id)).toEqual([DOC]);
    expect(r.json.documents[0].internal_notes).toBe("doc note");
    expect(r.json.photos).toHaveLength(3);
    const viaPost = await call(db, { action: "list", lead_id: LEAD });
    expect(viaPost.status).toBe(200);
    expect(viaPost.json.documents[0].internal_notes).toBe("doc note");
  });
  test("one photo, one document, 404 and bad filters", async () => {
    const db = fakeDb(seed());
    expect((await get(db, `photo_id=${PH3}`)).json.photos).toHaveLength(1);
    expect((await get(db, `document_id=${DOC}`)).json.documents).toHaveLength(1);
    expect((await get(db, `photo_id=${MISSING}`)).status).toBe(404);
    expect((await get(db, `document_id=${DOC_OO}`)).status).toBe(404);
    expect((await get(db, "")).status).toBe(400);
    expect((await get(db, `photo_id=${PH1}&rental_id=${RENTAL}`)).status).toBe(400);
    expect((await get(db, "rental_id=nope")).status).toBe(400);
  });
});

// ------------------------------------------------------------ renter boundary

const ROOT = join(import.meta.dir, "..");
function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e)) out.push(p);
  }
  return out;
}
const rel = (p: string) => p.slice(ROOT.length + 1);
const NOTE_WORDS = /internal_notes|internal-notes|InternalNote|loadInternalNotes|saveInternalNote|setInternalNote/;
// vehicles.internal_notes is an older, unrelated vehicle column; the rest are this feature.
const FEATURE_WORDS = /internal-notes|InternalNote|loadInternalNotes|saveInternalNote|setInternalNote|AdminVaultDocument|from\("internal_notes"\)/;

describe("team-only: renters can never reach an Internal Note", () => {
  const src = walk(join(ROOT, "src")).map((p) => [rel(p), readFileSync(p, "utf8")] as const);

  test("only the staff and FLEET files below mention Internal Notes", () => {
    const allowed = new Set([
      "src/lib/internal-notes.ts",
      "src/lib/internal-notes.server.ts",
      "src/lib/internal-notes.functions.ts",
      "src/routes/api/public/fleet/internal-notes.ts",
      "src/components/admin/InternalNoteEditor.tsx",
      "src/components/admin/TripMediaPanel.tsx",
      "src/components/admin/ApplicantDocuments.tsx",
      "src/lib/trip-media.functions.ts",
      "src/lib/documents.functions.ts",
      "src/components/admin/DriversPanel.tsx",
      "src/routeTree.gen.ts",
    ]);
    const hits = src.filter(([, t]) => FEATURE_WORDS.test(t)).map(([f]) => f).filter((f) => !allowed.has(f));
    expect(hits).toEqual([]);
  });

  test("no renter portal, renter server file or renter route touches them", () => {
    const renterFiles = src.filter(([f]) =>
      /^src\/components\/portal\//.test(f) ||
      /^src\/routes\/portal/.test(f) ||
      /(^|\/)renter-portal/.test(f) ||
      /driver-staff-photos/.test(f) ||
      /driver-portal-documents/.test(f) ||
      /swap-pickup-photos/.test(f) ||
      /pickup-photos/.test(f) ||
      /driver-documents-page/.test(f) ||
      /driver-agreement-view/.test(f),
    );
    expect(renterFiles.length).toBeGreaterThan(8);
    expect(renterFiles.filter(([, t]) => NOTE_WORDS.test(t)).map(([f]) => f)).toEqual([]);
  });

  test("in documents.functions.ts only the admin vault list reads notes; the driver vault and portal list never do", () => {
    const full = readFileSync(join(ROOT, "src/lib/documents.functions.ts"), "utf8");
    // The one type that names the field (the admin list's return type).
    const t = full.replace(/export type AdminVaultDocument = [^;]*;/, "");
    const parts = t.split(/\n(?=export (?:async )?(?:function|const) )/);
    const touching = parts.filter((p) => /loadInternalNotes|internal_notes/.test(p)).map((p) => /^export (?:async )?(?:function|const) (\w+)/.exec(p)?.[1] ?? "(header)");
    expect(touching).toEqual(["adminListDriverDocuments"]);
    for (const name of ["getMyVault", "listStoredDriverDocuments", "withUrls", "createDocumentUploadUrl"]) {
      const p = parts.find((x) => new RegExp(`^export (?:async )?(?:function|const) ${name}\\b`).test(x));
      expect(p).toBeDefined();
      expect(/internal_notes|loadInternalNotes/.test(p!)).toBe(false);
    }
    expect(/export type VaultDocument = \{[^}]*internal_notes/.test(t)).toBe(false);
  });

  test("the photo list that feeds the notes is the staff one (Coordinator and above)", () => {
    const t = readFileSync(join(ROOT, "src/lib/trip-media.functions.ts"), "utf8");
    const i = t.indexOf("export const listTripMedia");
    const block = t.slice(i, t.indexOf("export const backfillShareCopies"));
    expect(block).toContain("requireInspector");
    expect(block).toContain("loadInternalNotes");
    // The renter-facing share copy never goes through this module.
    expect(t.slice(0, i)).not.toMatch(NOTE_WORDS);
  });

  test("staff save: photos need Coordinator, documents need Manager, restricted needs Owner", () => {
    const t = readFileSync(join(ROOT, "src/lib/internal-notes.functions.ts"), "utf8");
    expect(t).toContain("requireSupabaseAuth");
    expect(t).toMatch(/isDoc \? await requireManager\(context\.userId\) : await requireStaff\(context\.userId\)/);
    expect(t).toContain('allowRestricted: actor.tier === "owner"');
  });

  test("the notes table: service role only, no policy, no change to the photo or document tables", () => {
    const sql = readFileSync(join(ROOT, "supabase/migrations/20261216230000_internal_notes.sql"), "utf8").replace(/^--.*$/gm, "");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.internal_notes/);
    expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/REVOKE ALL ON public\.internal_notes FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/GRANT ALL ON public\.internal_notes TO service_role/);
    expect(sql).not.toMatch(/CREATE POLICY/i);
    expect(sql).not.toMatch(/GRANT[^;]*(anon|authenticated)/i);
    expect(sql).not.toMatch(/ALTER TABLE public\.(condition_media|documents)/i);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)/i);
    expect(sql).toMatch(/length\(body\) <= 2000/);
  });

  test("the FLEET route is wired and the endpoint never returns file paths", () => {
    const route = readFileSync(join(ROOT, "src/routes/api/public/fleet/internal-notes.ts"), "utf8");
    for (const m of ["GET", "POST", "PATCH"]) expect(route).toContain(`${m}: async`);
    expect(route).toContain("handleFleetInternalNote");
    const server = readFileSync(join(ROOT, "src/lib/internal-notes.server.ts"), "utf8");
    expect(server).not.toMatch(/storage_path|share_path|createSignedUrl/);
  });
});
