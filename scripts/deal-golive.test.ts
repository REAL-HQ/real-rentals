// Go-live readiness (proposed/deals-activate-v1.sql). This is the executable record of what matches today's
// figures once the migrated deals are ACTIVE, and what still does not. "Today" is the committed golden
// (scripts/fixtures/deal-live-golden-2026-12-15.json, integration base on the Dec 15 2026 snapshot).
//
// Neutralized legacy for the comparison (what the go-live release must do, see docs/deals-go-live.md):
// the payment deal, late fee deal and skip week tags no longer move money, and Adam's hand written open $100 row
// is replaced by the deal charge.
import { afterAll, describe, expect, test } from "bun:test";
import snap from "./fixtures/deal-live-snapshot-2026-12-15.json";
import input from "../proposed/deals-migration-v1.input.json";
import golden from "./fixtures/deal-live-golden-2026-12-15.json";
import { goldenFigures } from "./deal-golden";
import { activationSql, buildMigration, type MigrationInput } from "@/lib/deal-migration";

const TODAY = "2026-12-15";
const S: any = snap;
const ORIGINAL = JSON.parse(JSON.stringify(S.payments));
const ADAM = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";
const SCHRITA = "49f6008f-bc8f-44f7-bd9a-82ded5e7d8af";
const DAMON = "83668a8d-1868-45c5-bb20-38f54491ab6c";
const live = buildMigration(input as unknown as MigrationInput).deals.map((d) => ({
  ...d.deal,
  status: (d.deal.effectiveThrough && d.deal.effectiveThrough < TODAY ? "settled" : "active") as "active" | "settled",
}));
const strip = (p: any) => ({ ...p, notes: String(p.notes ?? "").replace(/\[(payment-deal|late-fee-deal|skip-week)[^\]]*\]/g, "") });
function figures(day: string, withDeals: boolean) {
  S.payments = ORIGINAL.map((p: any) => (withDeals ? (String(p.id).startsWith("4096ec4c") ? { ...strip(p), status: "void" } : strip(p)) : p));
  return JSON.parse(JSON.stringify(goldenFigures(day, withDeals ? live : undefined)));
}
afterAll(() => { S.payments = ORIGINAL; });

describe("go-live: what already matches", () => {
  test("the committed golden is today's figures with no deals", () => {
    expect(figures(TODAY, false)).toEqual(JSON.parse(JSON.stringify(golden)));
  });
  test("Adam and Schrita read the same Owes, Next Due, overdue and Bookings balance with their deals active", () => {
    const g: any = golden;
    const a = figures(TODAY, true);
    for (const id of [ADAM, SCHRITA]) expect(a.per[id]).toEqual(g.per[id]);
    expect(a.per[ADAM].nextDue).toEqual({ date: "2026-12-16", amount: 100 });
    expect(a.per[SCHRITA].nextDue).toEqual({ date: "2026-12-16", amount: 882.62 });
  });
  test("every other rental's ledger is unchanged, except Damon's status chip (below)", () => {
    const g: any = golden;
    const a = figures(TODAY, true);
    for (const id of Object.keys(g.per)) {
      if (id === DAMON) continue;
      expect(a.per[id]).toEqual(g.per[id]);
    }
    const { rentStatus: _s, ...damon } = a.per[DAMON];
    const { rentStatus: _g, ...damonToday } = g.per[DAMON];
    expect(damon).toEqual(damonToday);
  });
});

// Known gaps. Each is a figure that moves when the deals go active, so the SQL must not run until it is fixed
// (see docs/deals-go-live.md). They are todo, not passing, on purpose.
describe("go-live: still open (blocks activation)", () => {
  test.todo("Damon's status chip reads Due, not Upcoming, once his $200 late fee (Dec 19) is a deal line");
  test.todo("Payments Overdue card: Schrita's moved Dec 9 row ($500) stays overdue because payments-summary reads the tag, not the deal's move_due line");
  test.todo("Payments This Week Expected and the week calendar are deal aware only after PR 796; re-take the golden on that tip, then require equality");
  test.todo("Damon's $200 late fee shows on the Dec 19 calendar day once it is a deal line (today the calendar omits it); decide if that is wanted");
  test.todo("Adam's open $100 row must match the deal charge (kept open it adds $28.55 to his Next Due; FLEET status reads the row, so do not void it)");
});

describe("go-live SQL", () => {
  const sql = activationSql();
  test("turns on migrated drafts only and retires the scheduled charges they replace", () => {
    expect(sql).toContain("source = 'migration' AND status = 'draft'");
    expect(sql).toMatch(/UPDATE public\.scheduled_charges SET status = 'canceled'/);
    expect(sql).not.toMatch(/UPDATE public\.payments|DELETE|DROP/i);
    expect(sql).toContain("Do NOT run this until");
  });
});
