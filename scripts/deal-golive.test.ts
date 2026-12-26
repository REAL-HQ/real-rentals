// Go-live readiness (proposed/deals-activate-v1.sql). The executable record of what matches today's figures once
// the migrated deals are ACTIVE, with the payment rows exactly as stored (legacy tags still in the notes, Adam's
// open $100 row still open, nothing voided), on two captures of the live data: Dec 15 (before the deals, the data the
// migration was built from) and Dec 16 (after PR 796 was deployed; Adam on autopay, Damon's rows cleaned up).
//
// With an active deal the deal record alone moves that rental's money (deal-schedule.ts rowsUnderDeals): the legacy
// tags stay as history, an open row a deal charge carries (Adam's $100 row, Damon's $200 late fee on the calendar) is
// that charge and not a second one, and a PAID row that is the money for a deal charge stays matched to it
// (dealsWithMatchedPayments) with no data written.
import { describe, expect, test } from "bun:test";
import snap15 from "./fixtures/deal-live-snapshot-2026-12-15.json";
import snap16 from "./fixtures/deal-live-snapshot-2026-12-16.json";
import golden15 from "./fixtures/deal-live-golden-2026-12-15.json";
import golden16 from "./fixtures/deal-live-golden-2026-12-16.json";
import input from "../proposed/deals-migration-v1.input.json";
import { goldenFigures } from "./deal-golden";
import { activationSql, buildMigration, type MigrationInput } from "@/lib/deal-migration";
import { dealCarriedRowIds, dealPaymentSummary, movedDueByPayment } from "@/lib/deal-schedule";
import { buildEarningsOutlook } from "@/lib/earnings-outlook";
import { scheduledChargeFromRow } from "@/lib/earnings-expected";
import { lateFeeDealChips } from "@/lib/late-fee-deals";
import { ledgerPaymentFromRow, rentalLedger, ledgerRentalFromRow } from "@/lib/rental-ledger";
import { isOverdueRow } from "@/lib/payments-summary";
import { readDailyPlans } from "@/lib/rent-standing";
import { reportedOwes, standingFromPaymentRow } from "@/lib/rental-owes";

const ADAM = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";
const SCHRITA = "49f6008f-bc8f-44f7-bd9a-82ded5e7d8af";
const DAMON = "83668a8d-1868-45c5-bb20-38f54491ab6c";
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const CAPTURES = [
  { name: "Dec 15 capture", today: "2026-12-15", S: snap15 as any, G: clone(golden15) as any },
  { name: "Dec 16 capture", today: "2026-12-16", S: snap16 as any, G: clone(golden16) as any },
];
const dealsFor = (today: string) => buildMigration(input as unknown as MigrationInput).deals.map((d) => ({
  ...d.deal,
  status: (d.deal.effectiveThrough && d.deal.effectiveThrough < today ? "settled" : "active") as "active" | "settled",
}));
// Order never changes a figure: charges and week items are compared as sets.
const set = (rows: any[]) => rows.map((r) => JSON.stringify(r)).sort();
const canonPer = (per: any) => Object.fromEntries(Object.entries(per).map(([id, p]: any) => [id, { ...p, charges: set(p.charges) }]));
const amounts = (items: any[]) => items.map((x) => [x[1], x[2]]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const ADAM_LINES = dealsFor("2026-12-15").filter((d) => d.rentalId === ADAM).flatMap((d) => d.lines.map((l) => l.id));
const isAdam = (key: unknown) => String(key).startsWith(ADAM) || ADAM_LINES.some((id) => String(key).startsWith("deal:" + id));
const notAdam = (items: any[]) => items.filter((x) => !isAdam(x[0]));
const totals = (f: any) => ({ expected: f.snapshot.thisWeek.expected.total, week: f.week.totals, nextWeek: f.nextWeek.totals, month: f.month.totals });

for (const c of CAPTURES) {
  const live = dealsFor(c.today);
  const today = clone(goldenFigures(c.today, undefined, c.S));
  const withDeals = clone(goldenFigures(c.today, live, c.S));
  describe("go-live, " + c.name + ": deals active, rows as stored", () => {
    test("the committed golden is that day's figures with no deals", () => {
      expect(today).toEqual(c.G);
    });
    test("every rental's Owes, Next Due, overdue, charges, status chip and Bookings balance are that day's", () => {
      expect(Object.keys(withDeals.per).sort()).toEqual(Object.keys(c.G.per).sort());
      expect(canonPer(withDeals.per)).toEqual(canonPer(c.G.per));
      expect(withDeals.per[DAMON].rentStatus).toBe("upcoming");
      expect(withDeals.per[SCHRITA].nextDue.amount).toBe(c.today === "2026-12-15" ? 882.62 : 882.62);
      expect(withDeals.per[ADAM].nextDue).toEqual({ date: "2026-12-16", amount: 100 });
    });
    test("Overview and Payments cards: Owes, Due This Week and Overdue Now are that day's", () => {
      const { thisWeek: _t, deals: _d, dueThisWeek: dw, ...rest } = withDeals.snapshot;
      const { thisWeek: _g, dueThisWeek: gw, ...restG } = c.G.snapshot;
      expect(rest).toEqual(restG);
      const { items: di, ...dRest } = dw; const { items: gi, ...gRest } = gw;
      expect(dRest).toEqual(gRest);
      expect(set(di)).toEqual(set(gi));
      expect(withDeals.snapshot.thisWeek.collected).toEqual(c.G.snapshot.thisWeek.collected);
      expect(withDeals.snapshot.thisWeek.comparable).toEqual(c.G.snapshot.thisWeek.comparable);
    });
    test("Overdue card row rule: Schrita's Dec 9 row moved to Dec 16 is not overdue before Dec 17, with or without its tag", () => {
      const moved = movedDueByPayment(live);
      const row = c.S.payments.find((p: any) => String(p.id).startsWith("814f5d5e"));
      expect(moved.get(row.id)).toBe("2026-12-16");
      expect(isOverdueRow(row, new Set(), c.today, moved)).toBe(false);
      expect(isOverdueRow({ ...row, notes: "" }, new Set(), c.today, moved)).toBe(false);
      expect(isOverdueRow({ ...row, notes: "" }, new Set(), c.today)).toBe(true);
    });
    test("FLEET status (reportedOwes) quotes the same figures for Adam, Schrita and Damon with and without deals", () => {
      for (const id of [ADAM, SCHRITA, DAMON]) {
        const rental = c.S.rentals.find((r: any) => r.id === id);
        const rows = c.S.payments.filter((p: any) => p.rental_id === id).map(standingFromPaymentRow);
        const plain: any = reportedOwes({ today: c.today, payments: rows, rental });
        const dealt: any = reportedOwes({ today: c.today, payments: rows, rental, deals: live });
        const keys = ["total_owed", "overdue_owed", "late_fees_owed", "rent_owed", "next_due", "next_due_amount", "return_balance"];
        expect(Object.fromEntries(keys.map((k) => [k, dealt[k]]))).toEqual(Object.fromEntries(keys.map((k) => [k, plain[k]])));
      }
    });
    test("Adam's open $100 row (4096ec4c) is carried by the deal's Dec 16 charge: not voided, not added again", () => {
      const rows = c.S.payments.filter((p: any) => p.rental_id === ADAM).map((p: any) => ({ id: p.id, rentalId: p.rental_id, type: p.type, status: p.status, dueDate: p.due_date, amount: p.amount, notes: p.notes }));
      expect([...dealCarriedRowIds(rows, live, ADAM)].map((x) => x.slice(0, 8))).toEqual(["4096ec4c"]);
      expect(c.S.payments.find((p: any) => String(p.id).startsWith("4096ec4c")).status).toBe("unpaid");
      expect(withDeals.per[ADAM].charges.map((x: any) => [x[1], x[2], x[3], String(x[5]).slice(0, 8)])).toEqual(c.today === "2026-12-16" ? [["Rent", 100, "2026-12-16", "4096ec4c"]] : []);
    });
    test("Adam's row once PAID stays matched to the deal charge: owes nothing, next rent is Dec 21, nothing is counted twice", () => {
      const paid = { ...c.S, payments: c.S.payments.map((p: any) => (String(p.id).startsWith("4096ec4c") ? { ...p, status: "paid", balance_due: "0.00", net_collected: "100.00", paid_date: c.today } : p)) };
      const a = clone(goldenFigures(c.today, undefined, paid)).per[ADAM];
      const b = clone(goldenFigures(c.today, live, paid)).per[ADAM];
      expect(b.owedNow).toBe(0);
      expect(b.charges).toEqual([]);
      expect(b.booking).toBe(a.booking);
      expect(b.owedNow).toBe(a.owedNow);
      expect(b.nextDue).toEqual({ date: "2026-12-21", amount: 350 });
      const cal = clone(goldenFigures(c.today, live, paid)).week.days.find((d: any) => d.date === "2026-12-16").items.filter((x: any) => isAdam(x[0]));
      expect(amounts(cal)).toEqual([[100, "paid"]]);
    });
    test("calendars: every day matches that day's for everyone but Adam; Damon's $200 shows once on Dec 19", () => {
      for (const range of ["week", "nextWeek", "month"] as const) {
        expect(withDeals[range].days.map((d: any) => d.date)).toEqual(c.G[range].days.map((d: any) => d.date));
        withDeals[range].days.forEach((d: any, i: number) => expect(amounts(notAdam(d.items))).toEqual(amounts(notAdam(c.G[range].days[i].items))));
        expect(withDeals[range].totals.collected).toEqual(c.G[range].totals.collected);
      }
      expect(withDeals.week.days.find((d: any) => d.date === "2026-12-19").items.filter((x: any) => x[1] === 200).length).toBe(1);
    });
    test("Earnings: the same upcoming and overdue by month and car, with the 2 scheduled charges activation cancels left out", () => {
      const dealt = new Set(live.filter((d) => d.status === "active").map((d) => d.rentalId));
      const base = { today: c.today, rentalRows: c.S.rentals.filter((r: any) => r.status === "active"), payments: c.S.payments.map(ledgerPaymentFromRow), dailyPlans: readDailyPlans(c.S.plans), tollCharges: c.S.tolls } as any;
      const before: any = buildEarningsOutlook({ ...base, scheduledCharges: c.S.scheduled.map(scheduledChargeFromRow) });
      const after: any = buildEarningsOutlook({ ...base, scheduledCharges: c.S.scheduled.filter((s: any) => !dealt.has(s.rental_id)).map(scheduledChargeFromRow), deals: live });
      expect(c.S.scheduled.filter((s: any) => dealt.has(s.rental_id)).length).toBe(2);
      expect(after.entries).toEqual(before.entries);
      for (const k of ["upcomingCents", "overdueCents", "closedOverdueCents", "pausedCents"]) expect(after[k]).toBe(before[k]);
      expect(after.scheduledCents).toBe(0);
      expect(before.scheduledCents).toBeGreaterThan(0);
    });
  });
}

describe("go-live: Adam's calendar under his deal (owner decision, Dec 16 2026)", () => {
  // The deal is the record: Dec 14 week waived, $100 due Dec 16 (5 days at $50 less $150 of credits). Bookings and FLEET
  // already say that, so the old calendar line (the waived week as $350 Paid, no Dec 16 line) was the inconsistency.
  const c = CAPTURES[0]!;
  const withDeals = clone(goldenFigures(c.today, dealsFor(c.today), c.S));
  test("Dec 15 snapshot: This Week Expected is $3,632.62 (rent $3,250), the week projects $3,632.62 with $2,482.62 left", () => {
    expect(c.G.snapshot.thisWeek.expected.total).toBe(3882.62);
    expect(withDeals.snapshot.thisWeek.expected.total).toBe(3632.62);
    expect(withDeals.snapshot.thisWeek.expected.rent).toBe(3250);
    expect(withDeals.snapshot.thisWeek.expected.byKind.fee).toBe(c.G.snapshot.thisWeek.expected.byKind.fee);
    expect(withDeals.week.totals.projected).toBeCloseTo(3632.62, 2);
    expect(withDeals.week.totals.remaining).toBeCloseTo(2482.62, 2);
    expect(withDeals.month.totals.projected).toBeCloseTo(12051.85, 2);
    expect(withDeals.month.totals.projected).toBeCloseTo(withDeals.month.totals.collected + withDeals.month.totals.remaining, 2);
    expect(withDeals.month.totals.remaining).toBeCloseTo(7282.62, 2);
    expect(withDeals.nextWeek.totals).toEqual(c.G.nextWeek.totals);
  });
  test("the waived Dec 14 week is gone and $100 is due Dec 16 (the old calendar showed $350 Paid and no Dec 16 line)", () => {
    const adam = (fig: any, day: string) => fig.week.days.find((d: any) => d.date === day).items.filter((x: any) => isAdam(x[0]));
    expect(amounts(adam(c.G, "2026-12-14"))).toEqual([[350, "paid"]]);
    expect(adam(withDeals, "2026-12-14")).toEqual([]);
    expect(amounts(adam(c.G, "2026-12-16"))).toEqual([]);
    expect(amounts(adam(withDeals, "2026-12-16"))).toEqual([[100, "due"]]);
    expect(withDeals.week.totals.projected - c.G.week.totals.projected).toBeCloseTo(100, 2);
    expect(withDeals.week.totals.remaining - c.G.week.totals.remaining).toBeCloseTo(100, 2);
  });
  test("Dec 16 capture: the same Expected and week totals, the day the deal's charge is due", () => {
    const d = CAPTURES[1]!;
    const f = clone(goldenFigures(d.today, dealsFor(d.today), d.S));
    expect(totals(f)).toEqual(totals(d.G));
    // $3,282.62 since Damon's paid Dec 14 row was re-dated to the Dec 10 week it pays (8:45 AM ET Dec 16), as the live site shows.
    expect(f.snapshot.thisWeek.expected.total).toBe(3282.62);
  });
});

describe("go-live: the Deal chip reads the deal record, the tag is the fallback", () => {
  const c = CAPTURES[1]!;
  const live = dealsFor(c.today);
  const rental = ledgerRentalFromRow(c.S.rentals.find((r: any) => r.id === SCHRITA));
  const rows = c.S.payments.filter((p: any) => p.rental_id === SCHRITA).map(ledgerPaymentFromRow);
  const ledger = rentalLedger({ today: c.today, rental, payments: rows, deals: live });
  const chipArgs = { today: c.today, dueDates: ["2026-12-09"], policy: { feePerDay: 50 } as any, waivers: [], deals: [], caps: [], dealRows: [{ notes: "[payment-deal due=2026-12-16 total=999.00 fees=150.00] x", lateFees: 150 }] };
  test("Schrita: the deal's Dec 16 rent and fees make Deal $850", () => {
    expect(dealPaymentSummary(live, SCHRITA, ledger.charges)).toEqual({ total: 850, fees: 150, due: "2026-12-16" });
  });
  test("an active deal's figure wins over the tag; with no deal figure the tag shows", () => {
    const s = dealPaymentSummary(live, SCHRITA, ledger.charges);
    expect(lateFeeDealChips({ ...chipArgs, dealPayment: s }).map((x) => x.label)).toContain("Deal $850");
    expect(lateFeeDealChips(chipArgs).map((x) => x.label)).toContain("Deal $999");
    expect(dealPaymentSummary([], SCHRITA, ledger.charges)).toBeNull();
  });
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
