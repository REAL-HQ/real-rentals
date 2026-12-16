// Go-live readiness (proposed/deals-activate-v1.sql). The executable record of what matches today's figures once
// the migrated deals are ACTIVE, with the payment rows exactly as stored (legacy tags still in the notes, Adam's
// open $100 row still open, nothing voided). "Today" is the committed golden
// (scripts/fixtures/deal-live-golden-2026-12-15.json, integration base on the Dec 15 2026 snapshot).
//
// With an active deal the deal record alone moves that rental's money (deal-schedule.ts rowsUnderDeals): the legacy
// tags stay as history, and an open row a deal charge carries (Adam's $100 row, Damon's $200 late fee row on the
// calendar) is that charge, not a second one.
import { describe, expect, test } from "bun:test";
import snap from "./fixtures/deal-live-snapshot-2026-12-15.json";
import input from "../proposed/deals-migration-v1.input.json";
import golden from "./fixtures/deal-live-golden-2026-12-15.json";
import { goldenFigures } from "./deal-golden";
import { activationSql, buildMigration, type MigrationInput } from "@/lib/deal-migration";
import { movedDueByPayment, dealCarriedRowIds } from "@/lib/deal-schedule";
import { isOverdueRow } from "@/lib/payments-summary";
import { reportedOwes, standingFromPaymentRow } from "@/lib/rental-owes";

const TODAY = "2026-12-15";
const S: any = snap;
const G: any = JSON.parse(JSON.stringify(golden));
const ADAM = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";
const SCHRITA = "49f6008f-bc8f-44f7-bd9a-82ded5e7d8af";
const DAMON = "83668a8d-1868-45c5-bb20-38f54491ab6c";
const live = buildMigration(input as unknown as MigrationInput).deals.map((d) => ({
  ...d.deal,
  status: (d.deal.effectiveThrough && d.deal.effectiveThrough < TODAY ? "settled" : "active") as "active" | "settled",
}));
const today = JSON.parse(JSON.stringify(goldenFigures(TODAY)));
const withDeals = JSON.parse(JSON.stringify(goldenFigures(TODAY, live)));
// Deal items are keyed by their line (deal:<line id>).
const ADAM_LINES = live.filter((d) => d.rentalId === ADAM).flatMap((d) => d.lines.map((l) => l.id));
const isAdam = (key: unknown) => String(key).startsWith(ADAM) || ADAM_LINES.some((id) => String(key).startsWith("deal:" + id));
const notAdam = (items: any[]) => items.filter((x) => !isAdam(x[0]));
const amounts = (items: any[]) => items.map((x) => [x[1], x[2]]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

describe("go-live: deals active, rows as stored", () => {
  test("the committed golden is today's figures with no deals", () => {
    expect(today).toEqual(G);
  });
  test("every rental's Owes, Next Due, overdue, charges, status chip and Bookings balance are today's", () => {
    expect(Object.keys(withDeals.per).sort()).toEqual(Object.keys(G.per).sort());
    for (const id of Object.keys(G.per)) expect(withDeals.per[id]).toEqual(G.per[id]);
    expect(withDeals.per[ADAM].nextDue).toEqual({ date: "2026-12-16", amount: 100 });
    expect(withDeals.per[SCHRITA].nextDue).toEqual({ date: "2026-12-16", amount: 882.62 });
    expect(withDeals.per[DAMON].rentStatus).toBe("upcoming");
  });
  test("Overview and Payments cards: Owes, Due This Week and Overdue Now are today's", () => {
    const { thisWeek: tw, deals: _d, ...rest } = withDeals.snapshot;
    const { thisWeek: twG, ...restG } = G.snapshot;
    expect(rest).toEqual(restG);
    expect(withDeals.snapshot.overdue.total).toBe(600);
    expect(tw.collected).toEqual(twG.collected);
    expect(tw.comparable).toEqual(twG.comparable);
  });
  test("Overdue card row rule: Schrita's Dec 9 row moved to Dec 16 is not overdue on Dec 15, with or without its tag", () => {
    const moved = movedDueByPayment(live);
    const row = S.payments.find((p: any) => String(p.id).startsWith("814f5d5e"));
    expect(moved.get(row.id)).toBe("2026-12-16");
    expect(isOverdueRow(row, new Set(), TODAY, moved)).toBe(false);
    expect(isOverdueRow({ ...row, notes: "" }, new Set(), TODAY, moved)).toBe(false);
    expect(isOverdueRow({ ...row, notes: "" }, new Set(), TODAY)).toBe(true);
  });
  test("FLEET status (reportedOwes) quotes today's figures for Adam, Schrita and Damon", () => {
    for (const id of [ADAM, SCHRITA, DAMON]) {
      const rental = S.rentals.find((r: any) => r.id === id);
      const rows = S.payments.filter((p: any) => p.rental_id === id).map(standingFromPaymentRow);
      const plain = reportedOwes({ today: TODAY, payments: rows, rental });
      const dealt = reportedOwes({ today: TODAY, payments: rows, rental, deals: live });
      expect(dealt).toEqual(plain);
    }
  });
  test("Adam's open $100 row (4096ec4c) is carried by the deal's Dec 16 charge, not voided and not added again", () => {
    const rows = S.payments.filter((p: any) => p.rental_id === ADAM).map((p: any) => ({ id: p.id, rentalId: p.rental_id, type: p.type, status: p.status, dueDate: p.due_date, amount: p.amount, notes: p.notes }));
    const carried = dealCarriedRowIds(rows, live, ADAM);
    expect([...carried].map((x) => x.slice(0, 8))).toEqual(["4096ec4c"]);
    expect(S.payments.find((p: any) => String(p.id).startsWith("4096ec4c")).status).toBe("unpaid");
  });
  test("week, next week and month calendars: every day matches today for everyone but Adam; Damon's $200 shows once on Dec 19", () => {
    for (const range of ["week", "nextWeek", "month"] as const) {
      expect(withDeals[range].days.map((d: any) => d.date)).toEqual(G[range].days.map((d: any) => d.date));
      withDeals[range].days.forEach((d: any, i: number) => expect(amounts(notAdam(d.items))).toEqual(amounts(notAdam(G[range].days[i].items))));
      expect(withDeals[range].totals.collected).toEqual(G[range].totals.collected);
    }
    const dec19 = withDeals.week.days.find((d: any) => d.date === "2026-12-19");
    expect(dec19.items.filter((x: any) => x[1] === 200).length).toBe(1);
  });
  test("Adam's calendar under his deal: the waived Dec 14 week is gone and $100 is due Dec 16 (today shows that week as $350 Paid and no Dec 16 line)", () => {
    const adam = (fig: any, day: string) => fig.week.days.find((d: any) => d.date === day).items.filter((x: any) => isAdam(x[0]));
    expect(amounts(adam(G, "2026-12-14"))).toEqual([[350, "paid"]]);
    expect(adam(withDeals, "2026-12-14")).toEqual([]);
    expect(amounts(adam(G, "2026-12-16"))).toEqual([]);
    expect(amounts(adam(withDeals, "2026-12-16"))).toEqual([[100, "due"]]);
    expect(withDeals.week.totals.projected - G.week.totals.projected).toBeCloseTo(-250, 2);
    expect(withDeals.week.totals.remaining - G.week.totals.remaining).toBeCloseTo(100, 2);
  });
});

describe("go-live: still open (blocks activation)", () => {
  test.todo("Payments This Week Expected and Earnings are deal aware only after PR 796; re-take the golden on that tip, then require equality");
  test.todo("Owner decision: Adam's calendar changes as above (week projected -$250, remaining +$100); today's calendar shows his waived week as Paid");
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
