// Full legal name on agreements (Dolmar, t863u).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { joinName, nameFieldError, splitFullName, cleanLicenseName, extendsProfileName, hasLastName, planNameFill, resolveAgreementName, titleCaseName, ADD_LAST_NAME_LABEL } from "@/lib/legal-name";
import { fillBlankAgreementDetails } from "@/lib/agreement-prep";
import { recordFillsFromDetails } from "@/lib/agreement-fills";
import { autoReadLicenses } from "@/lib/license-auto-read.server";

const NOW = new Date("2026-11-30T15:00:00.000Z");
const lic = (first: string, last: string, middle: string | null = null) => ({ first, middle, last });

function fakeDb(tables: Record<string, any[]>, extra: any = {}) {
  const from = (table: string) => {
    const filters: ((r: any) => boolean)[] = [];
    let op = "select"; let patch: any = null; let insertRow: any = null; let lim = Infinity; let single = false;
    const q: any = {
      select: () => q, order: () => q, limit: (n: number) => { lim = n; return q; },
      eq: (c: string, v: any) => { filters.push((r) => r[c] === v); return q; },
      is: (c: string, v: any) => { filters.push((r) => (r[c] ?? null) === v); return q; },
      in: (c: string, vs: any[]) => { filters.push((r) => vs.includes(r[c])); return q; },
      not: (c: string, _o: string, _v: any) => { filters.push((r) => r[c] != null); return q; },
      or: (_s: string) => { filters.push((r) => r.full_name == null || r.full_name === ""); return q; },
      update: (p: any) => { op = "update"; patch = p; return q; },
      insert: (r: any) => { op = "insert"; insertRow = r; return q; },
      single: () => { single = true; return q; }, maybeSingle: () => { single = true; return q; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    const run = () => {
      const rows = (tables[table] ??= []);
      if (op === "insert") {
        if (insertRow.idempotency_key && rows.some((r) => r.idempotency_key === insertRow.idempotency_key)) return { data: null, error: { code: "23505", message: "dup" } };
        const row = { id: `new-${rows.length + 1}`, created_at: NOW.toISOString(), ...insertRow }; rows.push(row); return { data: single ? row : [row], error: null };
      }
      const hit = rows.filter((r) => filters.every((f) => f(r))).slice(0, lim);
      if (op === "update") { for (const r of hit) Object.assign(r, patch); }
      return { data: single ? (hit[0] ?? null) : hit, error: null };
    };
    return q;
  };
  return { db: { from, ...extra }, tables };
}

describe("legal name rules", () => {
  test("a first name alone has no last name", () => {
    expect(hasLastName("Lisette")).toBe(false);
    expect(hasLastName(" Hampton")).toBe(false);
    expect(hasLastName("Jorge ")).toBe(false);
    expect(hasLastName("tajihannah8@gmail.com")).toBe(false);
    expect(hasLastName("")).toBe(false);
    expect(hasLastName("Lisette Ponce")).toBe(true);
    expect(hasLastName("Miriam L Hayes")).toBe(true);
  });
  test("license capitals become Title Case", () => {
    expect(titleCaseName("PONCE")).toBe("Ponce");
    expect(titleCaseName("O'NEIL-SMITH")).toBe("O'Neil-Smith");
    expect(titleCaseName("MCDONALD")).toBe("McDonald");
    expect(titleCaseName("DeJesus")).toBe("DeJesus");
  });
  test("a license name needs a first and last name", () => {
    expect(cleanLicenseName({ first_name: "LISETTE", last_name: "PONCE", middle_name: "M" })).toEqual({ first: "Lisette", middle: "M", last: "Ponce" });
    expect(cleanLicenseName({ first_name: "LISETTE", last_name: null })).toBeNull();
    expect(cleanLicenseName({ first_name: "D1", last_name: "X" })).toBeNull();
    expect(cleanLicenseName({ name_first: "Regina", name_last: "Littles" })).toEqual({ first: "Regina", middle: null, last: "Littles" });
  });
  test("fills a missing last name when the first name matches", () => {
    expect(planNameFill("Lisette", lic("Lisette", "Ponce"))).toEqual({ kind: "fill", value: "Lisette Ponce" });
    expect(planNameFill("rosa", lic("Rosa", "Dejesus", "M"))).toEqual({ kind: "fill", value: "Rosa M Dejesus" });
    expect(planNameFill("", lic("Regina", "Littles"))).toEqual({ kind: "fill", value: "Regina Littles" });
    expect(planNameFill("tajihannah8@gmail.com", lic("Taji", "Hannah"))).toEqual({ kind: "fill", value: "Taji Hannah" });
  });
  test("never replaces a name on file; a difference is a mismatch", () => {
    expect(planNameFill("Mike", lic("Michael", "Brown")).kind).toBe("conflict");
    expect(planNameFill("Lisette Ponce", lic("Lisette", "Ponce", "Marie"))).toEqual({ kind: "same" });
    expect(planNameFill("Lisette Ponce", lic("Lisette", "Garcia"))).toEqual({ kind: "conflict", on_file: "Lisette Ponce", read: "Lisette Garcia" });
    expect(planNameFill("Lisette", null)).toEqual({ kind: "none" });
  });
  test("agreement name: profile first, license fills, otherwise blocked", () => {
    expect(resolveAgreementName("Dana Reyes", lic("Other", "Person"))).toEqual({ name: "Dana Reyes", from: "profile" });
    expect(resolveAgreementName("Lisette", lic("Lisette", "Ponce"))).toEqual({ name: "Lisette Ponce", from: "license" });
    expect(resolveAgreementName("Lisette", null)).toEqual({ name: null, from: null });
    expect(resolveAgreementName("Mike", lic("Michael", "Brown"))).toEqual({ name: null, from: null });
  });
  test("a reviewed name only extends a first name on file", () => {
    expect(extendsProfileName("Lisette", "Lisette Ponce")).toBe(true);
    expect(extendsProfileName("", "Lisette Ponce")).toBe(true);
    expect(extendsProfileName("Lisette Ponce", "Lisette Garcia")).toBe(false);
    expect(extendsProfileName("Mike", "Michael Brown")).toBe(false);
    expect(extendsProfileName("Lisette", "Lisette")).toBe(false);
  });
});

describe("Prepare Agreement", () => {
  const base = { driverName: "Lisette", address: "1 Main St", city: "Tampa", state: "FL", zip: "33602", dob: "", licenseNumber: "", licenseState: "", licenseExpiration: "" } as any;
  test("Read License fills the last name next to a first name", () => {
    expect(fillBlankAgreementDetails(base, { driverName: "LISETTE PONCE" }).driverName).toBe("Lisette Ponce");
  });
  test("Read License never replaces a full name staff typed", () => {
    expect(fillBlankAgreementDetails({ ...base, driverName: "Lisette Ponce" }, { driverName: "LISETTE GARCIA" }).driverName).toBe("Lisette Ponce");
    expect(fillBlankAgreementDetails({ ...base, driverName: "Mike" }, { driverName: "Michael Brown" }).driverName).toBe("Mike");
  });
  test("a first name alone opens the automatic license read", () => {
    const src = readFileSync("src/components/admin/PrepareAgreementDialog.tsx", "utf8");
    expect(src).toMatch(/needsLicenseRead = !hasLastName\(current\.driverName\)/);
  });
  test("the reviewed full name is saved onto a first-name-only profile", () => {
    const fills = recordFillsFromDetails({ id: "a1", full_name: "Lisette" }, null, { driverName: "Lisette Ponce" } as any, { datesFromRental: true, startIso: null, endIso: null });
    expect(fills.find((f) => f.column === "full_name")?.value).toBe("Lisette Ponce");
    const kept = recordFillsFromDetails({ id: "a1", full_name: "Lisette Ponce" }, null, { driverName: "Lisette Garcia" } as any, { datesFromRental: true, startIso: null, endIso: null });
    expect(kept.find((f) => f.column === "full_name")).toBeUndefined();
  });
});

describe("agreement readiness", () => {
  const src = readFileSync("src/lib/agreements.functions.ts", "utf8");
  test("the one gate blocks a first-name-only agreement with Add Last Name", () => {
    expect(ADD_LAST_NAME_LABEL).toBe("Add Last Name");
    expect(src).toMatch(/if \(!hasLastName\(app\.full_name\)\)\s+blockers\.push\(\{ field: "driver_name", label: ADD_LAST_NAME_LABEL/);
    expect(src).not.toMatch(/if \(!String\(app\.full_name \?\? ""\)\.trim\(\)\)\s+blockers/);
  });
  test("the license name is resolved before the gate and the merge", () => {
    const resolve = src.indexOf("resolveAgreementName(app.full_name");
    expect(resolve).toBeGreaterThan(0);
    expect(resolve).toBeLessThan(src.indexOf("label: ADD_LAST_NAME_LABEL"));
    expect(resolve).toBeLessThan(src.indexOf("driver_name: app.full_name"));
  });
});

describe("license auto-read fills names", () => {
  const setup = (app: any, readings: any[] = []) => {
    const t: Record<string, any[]> = {
      documents: [{ id: "d1", driver_id: "a1", category: "license_front", is_current: true, review_status: "pending", storage_bucket: "license-uploads", storage_path: "a1/x.jpg", mime_type: "image/jpeg", created_at: "2026-11-20T00:00:00Z" }],
      applications: [{ id: "a1", status: "approved", deleted_at: null, dob: null, license_expiration: null, license_number: null, license_state: null, ...app }],
      fleet_license_readings: readings, audit_log: [], fleet_review_decisions: [],
    };
    const storage = { from: () => ({ download: async () => ({ data: new Blob([new Uint8Array([1, 2, 3])]) }) }) };
    return fakeDb(t, { storage });
  };
  const deps = (o: any) => ({
    now: () => NOW, reserve: async () => ({ ok: true as const, day: "2026-11-30" }), release: async () => {},
    read: async () => ({ ok: true as const, text: JSON.stringify({ is_license_front: true, license_state: "FL", confidence: 0.9, ...o }) }),
  });
  test("a first name alone gets the last name from the license", async () => {
    const { db, tables } = setup({ full_name: "Lisette" });
    const r = await autoReadLicenses(db, { limit: 2 }, deps({ first_name: "LISETTE", last_name: "PONCE" }));
    expect(r.outcomes[0].name).toBe("applied");
    expect(tables.applications[0].full_name).toBe("Lisette Ponce");
    expect(tables.fleet_license_readings[0]).toMatchObject({ name_first: "Lisette", name_last: "Ponce" });
    expect(tables.fleet_review_decisions).toHaveLength(0);
  });
  test("a staff-entered name is kept; a different license name goes to Needs Staff", async () => {
    const { db, tables } = setup({ full_name: "Lisette Ponce" });
    const r = await autoReadLicenses(db, { limit: 2 }, deps({ first_name: "LISETTE", last_name: "GARCIA" }));
    expect(r.outcomes[0].name).toBe("conflict");
    expect(tables.applications[0].full_name).toBe("Lisette Ponce");
    expect(tables.fleet_license_readings[0].conflicts).toContainEqual({ field: "full_name", on_file: "Lisette Ponce", read: "Lisette Garcia" });
    expect(tables.fleet_review_decisions[0]).toMatchObject({ decision: "needs_staff", escalation_codes: ["license_name_mismatch"] });
  });
  test("a photo read before names is read once more, only for a missing last name", async () => {
    const old = [{ id: "r0", application_id: "a1", document_id: "d1", idempotency_key: "auto-read-d1", applied_fields: [], name_last: null }];
    const { db, tables } = setup({ full_name: "Regina" }, old);
    const r = await autoReadLicenses(db, { limit: 2 }, deps({ first_name: "REGINA", last_name: "LITTLES" }));
    expect(r.read).toBe(1);
    expect(tables.fleet_license_readings[1].idempotency_key).toBe("auto-read-name-d1");
    expect(tables.applications[0].full_name).toBe("Regina Littles");
    const again = await autoReadLicenses(db, { limit: 2 }, deps({}));
    expect(again.candidates).toBe(0);
    const full = setup({ full_name: "Regina Littles" }, old.map((x) => ({ ...x })));
    expect((await autoReadLicenses(full.db, { dryRun: true })).candidates).toBe(0);
  });
});

describe("apply forms ask for first and last name", () => {
  test("helpers", () => {
    expect(joinName(" lisette ", "  ponce ")).toBe("lisette ponce");
    expect(joinName("Mary Ann", "De La Cruz")).toBe("Mary Ann De La Cruz");
    expect(nameFieldError("")).toBe("Required");
    expect(nameFieldError("   ")).toBe("Required");
    expect(nameFieldError("x@y.com")).toBe("Letters Only");
    expect(nameFieldError("O'Neil-Smith")).toBeNull();
    expect(splitFullName("Miriam L Hayes")).toEqual({ first: "Miriam", last: "L Hayes" });
    expect(splitFullName("Taylor")).toEqual({ first: "Taylor", last: "" });
    expect(hasLastName(joinName("Lisette", "Ponce"))).toBe(true);
  });
  const forms = {
    apply: readFileSync("src/routes/apply.tsx", "utf8"),
    city: readFileSync("src/components/site/CityHeroLeadForm.tsx", "utf8"),
    waitlist: readFileSync("src/components/site/LocationsSection.tsx", "utf8"),
  };
  for (const [name, src] of Object.entries(forms)) {
    test(`${name}: two required boxes, one combined full_name`, () => {
      expect(src).not.toMatch(/"Full Name"/);
      expect(src).toMatch(/First Name/);
      expect(src).toMatch(/Last Name/);
      expect(src).toMatch(/nameFieldError\((form\.)?first_?[nN]ame\)/);
      expect(src).toMatch(/nameFieldError\((form\.)?last_?[nN]ame\)/);
      expect(src).toMatch(/joinName\((form\.)?first_?[nN]ame, (form\.)?last_?[nN]ame\)/);
      expect(src).not.toMatch(/<select/);
      for (const line of src.split("\n").filter((l) => /First Name|Last Name/.test(l))) expect(line).not.toMatch(/\u2014/);
    });
  }
});
