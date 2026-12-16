// Phase 9: the deals migration is a draft-only, repeatable, reviewable proposal, and the legacy readers stay until it goes live.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import input from "../proposed/deals-migration-v1.input.json";
import { activationSql, buildMigration, migrationReport, proposedSql, stableUuid, type MigrationInput } from "@/lib/deal-migration";
import { checkAgainstSnapshot } from "./deal-migration-check";

const IN = input as unknown as MigrationInput;
const r = buildMigration(IN);
const ADAM = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";
const SCHRITA = "49f6008f-bc8f-44f7-bd9a-82ded5e7d8af";
const DAMON = "83668a8d-1868-45c5-bb20-38f54491ab6c";

describe("what would be created", () => {
  test("Adam, Schrita and Damon each get one deal with the design's lines", () => {
    const of = (id: string) => r.deals.filter((d) => d.deal.rentalId === id && !/^(waiver|cap):/.test(d.key));
    expect(of(ADAM).length).toBe(1);
    expect(of(ADAM)[0]!.deal.lines.map((l) => [l.kind, l.amountCents ?? l.dailyRateCents, l.appliesFrom ?? l.dueOn])).toEqual([
      ["waive_days", null, "2026-12-14"], ["prorate", 5000, "2026-12-16"], ["credit", 10000, "2026-12-16"], ["credit", 5000, "2026-12-16"],
    ]);
    expect(of(SCHRITA)[0]!.deal.lines.map((l) => [l.kind, l.amountCents, l.dueOn])).toEqual([["move_due", null, "2026-12-16"], ["late_fee_set", 15000, null]]);
    expect(of(DAMON)[0]!.deal.lines.map((l) => [l.kind, l.amountCents, l.targetDueDate, l.dueOn])).toEqual([["late_fee_set", 20000, "2026-12-10", "2026-12-19"]]);
  });
  test("the 7 waivers become fee forgiving deals; nothing was skipped", () => {
    expect(r.deals.filter((d) => d.key.startsWith("waiver:")).length).toBe(IN.waivers.length);
    expect(r.skipped).toEqual([]);
    expect(r.deals.length).toBe(IN.waivers.length + 3);
  });
  test("all 11 credit-like paid rows are real money, none stored as a credit row", () => {
    expect(r.creditReview.length).toBe(11);
    expect(r.creditReview.join(" ")).not.toContain("STORED AS A CREDIT ROW");
    expect(IN.creditLike.every((c) => String(c.payment_method ?? "").toLowerCase() !== "credit")).toBe(true);
  });
  test("read as active deals on the Dec 15 snapshot, Adam owes $0 now and $100 on Dec 16", () => {
    const lines = checkAgainstSnapshot(r);
    const adam = lines.find((l) => l.startsWith(ADAM.slice(0, 8)))!;
    expect(adam).toContain("Owes now $0.00");
    expect(adam).toContain("Next Due $100.00 on Dec 16, 2026");
  });
});

describe("the proposed SQL", () => {
  const sql = r.sql;
  test("inserts drafts only and writes nothing else", () => {
    expect(sql).toContain("'draft'");
    expect(sql).not.toMatch(/'active'|'settled'/);
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|DROP|TRUNCATE|ALTER)\b/i);
    expect(sql.match(/INSERT INTO public\.(\w+)/g)!.every((s) => /rental_deals|rental_deal_lines|rental_deal_events/.test(s))).toBe(true);
    expect(sql).not.toMatch(/INSERT INTO public\.(payments|scheduled_charges|rent_late_fee)/);
  });
  test("is repeatable: same ids every run, and every insert skips what exists", () => {
    expect(proposedSql(buildMigration(IN).deals.map((d) => d.deal), IN.readAt)).toBe(sql);
    expect(stableUuid("a")).toBe(stableUuid("a"));
    expect(stableUuid("a")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const inserts = (sql.match(/^INSERT INTO/gm) ?? []).length;
    expect((sql.match(/ON CONFLICT DO NOTHING;/g) ?? []).length).toBe(inserts);
    expect(sql).toContain("BEGIN;");
    expect(sql).toContain("Apply migration 0033_rental_deals first");
  });
  test("carries no contact details and no em dashes", () => {
    expect(sql + migrationReport(IN, r, [])).not.toMatch(/@|\u2014|\b\d{3}[-. ]\d{3}[-. ]\d{4}\b/);
    expect(JSON.stringify(input)).not.toMatch(/@/);
  });
  test("the committed files are what the script makes", () => {
    expect(readFileSync("proposed/deals-migration-v1.sql", "utf8")).toBe(sql);
    expect(readFileSync("proposed/deals-activate-v1.sql", "utf8")).toBe(activationSql());
    expect(readFileSync("proposed/deals-migration-v1-report.md", "utf8")).toBe(migrationReport(IN, r, checkAgainstSnapshot(r)));
  });
});

describe("guard: the legacy readers stay until deals go live", () => {
  // If these fail you are removing the old readers. Do it in the same release that runs proposed/deals-activate-v1.sql,
  // then update this test. Active deals plus the old notes would count the same money twice.
  test("the old tag, scheduled charge and text pause readers are still in place", () => {
    for (const f of ["src/lib/payment-deal.ts", "src/lib/deal-legacy.ts", "src/lib/expected-charges.server.ts", "src/lib/earnings-expected.ts"]) expect(existsSync(f)).toBe(true);
    expect(readFileSync("src/lib/expected-charges.server.ts", "utf8")).toContain('from("scheduled_charges")');
    expect(readFileSync("src/lib/payment-deal.ts", "utf8")).toContain("parsePaymentDeal");
  });
  test("nothing in src writes migrated deals as active, and the activation SQL says when to run it", () => {
    expect(activationSql()).toContain("Do NOT run this until the legacy readers");
    expect(activationSql()).not.toMatch(/UPDATE public\.payments|DELETE|DROP/i);
    expect(activationSql()).not.toMatch(/INSERT INTO public\.rental_deals\b/);
    expect(existsSync("drizzle/migrations/0033_rental_deals.sql")).toBe(true);
  });
});
