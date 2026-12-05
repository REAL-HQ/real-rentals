import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { CLAIM_STATUSES, claimFromRow, claimPhotoPath, claimRow, claimTotals, isMissingTable } from "../src/lib/vehicle-claims";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const V = "11111111-1111-4111-8111-111111111111";

describe("vehicle claims", () => {
  it("uses the five claim statuses in order", () => {
    expect(CLAIM_STATUSES.map((s) => s.label)).toEqual(["Open", "In Review", "Approved", "Paid", "Closed"]);
  });

  it("fills status dates on the day a status is reached and keeps existing ones", () => {
    const base = { vehicleId: V, title: " Rear Bumper ", amountClaimed: 812.456, openedOn: "2026-12-01" };
    const open = claimRow({ ...base, status: "open" }, "2026-12-04");
    expect(open).toMatchObject({ title: "Rear Bumper", amount_claimed: 812.46, decided_on: null, paid_on: null, closed_on: null });
    expect(claimRow({ ...base, status: "paid" }, "2026-12-04")).toMatchObject({ decided_on: "2026-12-04", paid_on: "2026-12-04" });
    expect(claimRow({ ...base, status: "paid", decidedOn: "2026-12-02" }, "2026-12-04").decided_on).toBe("2026-12-02");
    expect(claimRow({ ...base, status: "closed" }, "2026-12-04").closed_on).toBe("2026-12-04");
  });

  it("reads rows and totals open, claimed and paid", () => {
    const a = claimFromRow({ id: "a", vehicle_id: V, title: "A", status: "open", amount_claimed: "100.50", opened_on: "2026-12-01" });
    const b = claimFromRow({ id: "b", vehicle_id: V, title: "B", status: "paid", amount_claimed: 200, amount_paid: 150, opened_on: "2026-11-01T00:00:00Z" });
    const c = claimFromRow({ id: "c", vehicle_id: V, title: "C", status: "weird", amount_claimed: 0, opened_on: "2026-10-01" });
    expect(c.status).toBe("open");
    expect(b.openedOn).toBe("2026-11-01");
    expect(claimTotals([a, b, c])).toEqual({ open: 2, claimed: 300.5, paid: 150 });
  });

  it("treats a missing table as not turned on yet", () => {
    expect(isMissingTable({ code: "42P01" })).toBe(true);
    expect(isMissingTable({ code: "PGRST205", message: "Could not find the table 'public.vehicle_claims'" })).toBe(true);
    expect(isMissingTable({ code: "23505", message: "duplicate key" })).toBe(false);
    expect(isMissingTable(null)).toBe(false);
  });

  it("stores photos under the vehicle with no renter details", () => {
    expect(claimPhotoPath(V, "Dent Photo.JPEG", "abc123")).toBe(`claims/${V}/abc123.jpeg`);
  });

  it("migration is additive, has RLS for owners and never stores insurer names", () => {
    const sql = read("docs/migrations-pending/20261204200000_vehicle_claims.sql");
    expect(sql).toMatch(/create table if not exists public\.vehicle_claims/i);
    expect(sql).toMatch(/enable row level security/i);
    expect(sql).toMatch(/p\.user_id = auth\.uid\(\)/);
    expect(sql).not.toMatch(/\bdrop\s+(table|view|column)\b/i);
    expect(sql).not.toMatch(/insur|carrier/i);
  });

  it("owner read is scoped to the owner's own vehicles and staff writes need Manager", () => {
    const fns = read("src/lib/vehicle-claims.functions.ts");
    const owner = fns.slice(fns.indexOf("export const getMyVehicleClaims"));
    expect(owner).toContain("partnerScope(");
    expect(owner).toContain('.eq("partner_id", partner.id)');
    for (const name of ["listVehicleClaims", "saveVehicleClaim", "getClaimPhotoUpload"]) {
      const block = fns.slice(fns.indexOf(`export const ${name}`)).split("export const ")[1];
      expect(block).toContain("requireManager(context.userId)");
    }
    const ui = read("src/components/claims/ClaimsList.tsx") + read("src/components/claims/OwnerClaimsSection.tsx") + read("src/components/admin/ClaimsPanel.tsx");
    expect(ui).not.toMatch(/insur|carrier|deposit|partner wording|—/i);
    expect(ui).toContain("No Claims Yet");
  });

  it("is wired into Issues and the owner Service tab, and View As treats it as a read", () => {
    expect(read("src/components/admin/IssuesPanel.tsx")).toContain('{ id: "claims", label: "Claims" }');
    expect(read("src/routes/partner.tsx")).toContain("<OwnerClaimsSection");
    expect(read("src/components/portal/view-as.tsx")).toContain('[getMyVehicleClaims, { kind: "read" }]');
  });
});
