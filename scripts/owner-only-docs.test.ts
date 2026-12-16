/**
 * Owner Only e-sign documents: visibility, signed-copy recipients, company boxes.
 * No hosted database and no email is sent.
 * Run: bun test scripts/owner-only-docs.test.ts
 */
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
import { describe, expect, test, mock } from "bun:test";
import { readFileSync } from "node:fs";

process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "test-anon";
process.env.RESEND_API_KEY ??= "test-resend";
globalThis.fetch = (async (url: unknown) => { throw new Error("network refused in test: " + String(url)); }) as typeof fetch;

const audits: any[] = [];
mock.module("@/lib/audit.server", () => ({ logAudit: async (_a: unknown, e: unknown) => { audits.push(e); } }));
mock.module("@/lib/signed-agreement-pdf.server", () => ({ loadSignedAgreementAttachment: async () => ({ filename: "x.pdf", content: "AA==", contentType: "application/pdf" }) }));
mock.module("@/lib/blacklist.server", () => ({ isBlacklistSuppressed: async () => false, BLACKLIST_SUPPRESSED_ERROR: "blocked" }));
mock.module("@/lib/email-suppression.server", () => ({ badEmailForAddress: async () => false }));

const O = await import("@/lib/owner-only-docs");
const { TEAM_CC, deliverTo } = await import("@/lib/standalone-doc");
const { deliverSignedStandalone, sourcePdfForClient } = await import("@/lib/standalone-doc.server");
const { listSent, toSentRow } = await import("@/lib/sent-documents.server");

const OWNER = "owner@example.test";
const SIGNER = "lender@example.test";

function tableAdmin(rows: Record<string, any[]>) {
  return {
    from(table: string) {
      const filters: ((r: any) => boolean)[] = [];
      const q: any = {
        select: () => q, order: () => q, limit: () => q,
        neq: (c: string, v: unknown) => { filters.push((r) => r[c] !== v); return q; },
        eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return q; },
        in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return q; },
        maybeSingle: async () => ({ data: (rows[table] ?? []).filter((r) => filters.every((f) => f(r)))[0] ?? null, error: null }),
        then: (res: any) => res({ data: (rows[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null }),
      };
      return q;
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://signed.example/x" }, error: null }) }) },
  };
}

describe("visibility", () => {
  const regular = { id: "a", metadata: {} };
  const hidden = { id: "b", metadata: { owner_only: true } };
  test("flag readers", () => {
    expect(O.isOwnerOnly(hidden)).toBe(true);
    expect(O.isOwnerOnly(regular)).toBe(false);
    expect(O.isOwnerOnly({ owner_only_flag: "true" })).toBe(true);
    expect(O.isOwnerOnly({ owner_only_flag: null })).toBe(false);
    expect(O.isOwnerOnly(null)).toBe(false);
  });
  test("only the Owner tier lists Owner Only rows", () => {
    expect(O.visibleDocuments([regular, hidden], "owner").length).toBe(2);
    expect(O.visibleDocuments([regular, hidden], "manager")).toEqual([regular]);
    expect(O.visibleDocuments([regular, hidden], "coordinator")).toEqual([regular]);
    expect(O.visibleDocuments([regular, hidden], null)).toEqual([regular]);
  });
  test("opening refuses non-Owners like a missing document", () => {
    expect(() => O.assertCanOpen(hidden, "manager")).toThrow("Document not found");
    expect(() => O.assertCanOpen(hidden, "owner")).not.toThrow();
    expect(() => O.assertCanOpen(regular, "manager")).not.toThrow();
  });
  test("Sent list hides Owner Only rows and titles from a Manager", async () => {
    const admin = tableAdmin({
      agreements: [
        { id: "a", source: "standalone", title: "Release Form", status: "sent", owner_only_flag: null },
        { id: "b", source: "standalone", title: "Private Loan Agreement", status: "sent", owner_only_flag: "true" },
      ],
      esign_recipients: [],
    });
    const staff = await listSent(admin, 200, "manager");
    expect(staff.map((r) => r.id)).toEqual(["a"]);
    expect(JSON.stringify(staff)).not.toContain("Private Loan");
    const def = await listSent(admin);
    expect(def.map((r) => r.id)).toEqual(["a"]);
    const owner = await listSent(admin, 200, "owner");
    expect(owner.map((r) => [r.id, r.ownerOnly])).toEqual([["a", false], ["b", true]]);
  });
  test("Sent row carries the tag flag", () => {
    expect(toSentRow({ id: "x", source: "standalone", status: "sent", owner_only_flag: "true" }, undefined).ownerOnly).toBe(true);
    expect(toSentRow({ id: "x", source: "standalone", status: "sent" }, undefined).ownerOnly).toBe(false);
  });
});

describe("signed copy recipients", () => {
  test("Owner Only plan is the Owner and the signer, never the team inbox", () => {
    const plan = O.ownerOnlySignedCopyPlan(" Owner@Example.test ");
    expect(plan).toEqual({ insurer_email: OWNER, cc: [], copy_renter: true });
    expect(JSON.stringify(plan)).not.toContain(TEAM_CC);
    expect(() => O.ownerOnlySignedCopyPlan(null)).toThrow();
    expect(() => O.ownerOnlySignedCopyPlan(TEAM_CC)).toThrow();
  });
  test("regular documents still Cc the team inbox", () => {
    expect(deliverTo({ insurerEmail: "x@example.test" }).cc).toContain(TEAM_CC);
  });
  test("a stored plan with a Cc is reduced to the Owner and the signer", () => {
    const t = O.ownerOnlyDeliveryTargets({ insurer_email: OWNER, cc: [TEAM_CC, "staff@example.test"], copy_renter: true }, SIGNER);
    expect(t).toEqual({ owner: OWNER, signer: SIGNER });
    expect(O.ownerOnlyDeliveryTargets({ insurer_email: TEAM_CC }, TEAM_CC)).toEqual({ owner: null, signer: null });
    expect(O.ownerOnlyDeliveryTargets({ insurer_email: OWNER }, OWNER)).toEqual({ owner: OWNER, signer: null });
  });
  test("delivery emails only the Owner and the signer, no Cc, no title in the subject", async () => {
    const sent: any[] = [];
    const admin = tableAdmin({ agreements: [{
      id: "11111111-1111-4111-8111-111111111111", source: "standalone", title: "Private Loan Agreement",
      signer_email: SIGNER, signer_name: "Lee Lender", status: "signed",
      metadata: { owner_only: true, deliver_to: { insurer_email: OWNER, cc: [TEAM_CC], copy_renter: true } },
    }] });
    audits.length = 0;
    const out = await deliverSignedStandalone(admin, "11111111-1111-4111-8111-111111111111", async (a) => { sent.push(a); return { ok: true }; });
    expect(out).toEqual({ insurer: "sent", renter: "sent" });
    expect(sent.map((s) => s.to)).toEqual([OWNER, SIGNER]);
    for (const s of sent) {
      expect(s.cc ?? []).toEqual([]);
      expect(s.subject).toBe(O.OWNER_ONLY_SIGNED_SUBJECT);
    }
    expect(JSON.stringify(sent.map((s) => [s.to, s.cc]))).not.toContain(TEAM_CC);
    expect(JSON.stringify(audits)).not.toContain("Private Loan");
  });
  test("regular delivery is unchanged (team Cc)", async () => {
    const sent: any[] = [];
    const admin = tableAdmin({ agreements: [{
      id: "22222222-2222-4222-8222-222222222222", source: "standalone", title: "Release", signer_email: SIGNER, signer_name: "R", status: "signed",
      metadata: { deliver_to: deliverTo({ insurerEmail: "ins@example.test" }) },
    }] });
    await deliverSignedStandalone(admin, "22222222-2222-4222-8222-222222222222", async (a) => { sent.push(a); return { ok: true }; });
    expect(sent[0].cc).toContain(TEAM_CC);
    expect(sent[0].subject).toBeUndefined();
  });
});

describe("company signer and send checks", () => {
  const base = { ownerOnly: true, companySigner: "default" as const, tier: "owner" as const, linkKind: "none", fields: [{ type: "signature" }], fallback: false, hasCompanySignature: false };
  test("a plain Owner Only send by the Owner is fine", () => expect(O.ownerOnlyProblems(base)).toEqual([]));
  test("Managers cannot send Owner Only", () => expect(O.ownerOnlyProblems({ ...base, tier: "manager" })).toContain("Only the Owner can send an Owner Only document."));
  test("Owner Only cannot link a record", () => expect(O.ownerOnlyProblems({ ...base, linkKind: "driver" })).toContain("An Owner Only document cannot be linked to a record."));
  test("signing as the company needs a signature and a Company Signature box", () => {
    const p = O.ownerOnlyProblems({ ...base, companySigner: "owner" });
    expect(p).toContain("Sign as the company before sending.");
    expect(p).toContain("Place a Company Signature box on the document.");
    expect(O.ownerOnlyProblems({ ...base, companySigner: "owner", hasCompanySignature: true, fields: [{ type: "signature" }, { type: "company_signature" }] })).toEqual([]);
    expect(O.ownerOnlyProblems({ ...base, companySigner: "owner", hasCompanySignature: true, fallback: true, fields: [] })).toEqual([]);
  });
  test("regular documents keep current behavior: no company signer, no company boxes", () => {
    expect(O.ownerOnlyProblems({ ...base, ownerOnly: false, tier: "manager", linkKind: "driver" })).toEqual([]);
    expect(O.ownerOnlyProblems({ ...base, ownerOnly: false, companySigner: "owner" }).length).toBe(1);
    expect(O.ownerOnlyProblems({ ...base, ownerOnly: false, fields: [{ type: "company_date" }] }).length).toBe(1);
  });
  test("company title names the LLC", () => {
    expect(O.companySignerTitle("Owner")).toBe("Owner, Real Rentals LLC");
    expect(O.companySignerTitle("")).toBe("Owner, Real Rentals LLC");
    expect(O.companySignerTitle("Manager, Real Rentals LLC")).toBe("Manager, Real Rentals LLC");
  });
  test("the signing page never shows company boxes", async () => {
    const fields = [
      { type: "signature", page: 1, x: 1, y: 1, w: 100, h: 30 },
      { type: "company_signature", page: 1, x: 1, y: 100, w: 100, h: 30 },
      { type: "company_date", page: 1, x: 1, y: 200, w: 100, h: 18 },
    ];
    expect(O.signerFields(fields).map((f) => f.type)).toEqual(["signature"]);
    const src = await sourcePdfForClient(tableAdmin({}), {
      source: "standalone", status: "sent", token_expires_at: new Date(Date.now() + 86400000).toISOString(),
      metadata: { source_pdf: { path: "standalone-src/a/b.pdf", pages: 1 }, fields, page_sizes: [{ width: 612, height: 792 }] },
    });
    expect(src?.fields.map((f) => f.type)).toEqual(["signature"]);
  });
  test("copy rules: labels are short, help is one sentence, no em dashes", () => {
    expect(O.OWNER_ONLY_LABEL.split(" ").length).toBeLessThanOrEqual(2);
    expect(O.OWNER_ONLY_HELP.split(/[.!?]/).filter((s) => s.trim()).length).toBe(1);
    expect(O.OWNER_ONLY_HELP).not.toMatch(/[\u2014$]/);
  });
});

describe("migration", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261216120000_owner_only_esign_documents.sql", import.meta.url), "utf8");
  test("existing rows default to not Owner Only", () => {
    expect(sql).toMatch(/GENERATED ALWAYS AS \(COALESCE\(\(metadata ->> 'owner_only'\) = 'true', false\)\)/);
    expect(sql).toMatch(/documents\s+ADD COLUMN IF NOT EXISTS owner_only boolean NOT NULL DEFAULT false/);
  });
  test("every table and the bucket get a RESTRICTIVE owner check", () => {
    for (const t of ["public.agreements", "public.esign_recipients", "public.agreement_open_events", "public.documents", "public.audit_log", "storage.objects"]) {
      const re = new RegExp("ON " + t.replace(".", "\\.") + "\\s+AS RESTRICTIVE[\\s\\S]*?private\\.is_owner\\(\\)");
      expect(sql).toMatch(re);
    }
    expect(sql).not.toMatch(/AS PERMISSIVE/);
  });
});
