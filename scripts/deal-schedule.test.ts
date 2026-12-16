// Deals (deal-schedule.ts, deal-resolver.ts): the shared rules every money view reads.
// The live snapshot (scripts/fixtures/deal-live-snapshot-2026-12-15.json) is the database on Dec 15 2026
// at 10:12 PM ET, with names, contact details and Stripe ids removed.
import { describe, expect, test } from "bun:test";
import snap from "./fixtures/deal-live-snapshot-2026-12-15.json";
import golden from "./fixtures/deal-live-golden-2026-12-15.json";
import { goldenFigures } from "./deal-golden";
import { ledgerPaymentFromRow, ledgerRentalFromRow, type LedgerRental } from "@/lib/rental-ledger";
import { collectedItemsInRange } from "@/lib/week-calendar";
import { resolveRentalSchedule } from "@/lib/deal-resolver";
import { applyDeals, coverDueByPayment, dealBadgeHelp, dealsFromRows, judgedDueDate, paymentCoversFromRows, type DealItem, type DealLine, type DealRecord } from "@/lib/deal-schedule";
import { legacyDealsFromPayments, legacyDealsFromScheduled } from "@/lib/deal-legacy";
import { LATE_FEE_PER_DAY } from "@/lib/rent-reminders";

const S: any = snap;
const TODAY = "2026-12-15";
const ADAM = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";
const SCHRITA = "49f6008f-bc8f-44f7-bd9a-82ded5e7d8af";
const SCHRITA_ROW = "814f5d5e-15e7-4a6d-b3a2-367434189b3c";

function line(rentalId: string, o: Partial<DealLine> & { id: string; kind: DealLine["kind"] }): DealLine {
  return { dealId: "deal-" + rentalId, rentalId, chargeKind: null, appliesFrom: null, appliesThrough: null, dueOn: null, targetDueDate: null, targetPaymentId: null, appliesToLineId: null, amountCents: null, dailyRateCents: null, days: null, capDays: null, newWeeklyRateCents: null, passThroughCents: null, ourFeeCents: null, creditReason: null, label: null, sort: 0, ...o };
}
function deal(rentalId: string, lines: DealLine[], extra: Partial<DealRecord> = {}): DealRecord {
  return { id: "deal-" + rentalId, rentalId, title: "Deal", status: "active", agreedOn: "2026-12-14", effectiveFrom: null, effectiveThrough: null, approvedBy: "Dolmar", approvalRef: null, createdByActor: "admin", source: "admin_ui", reason: null, renterNote: null, stripeSync: "not_needed", lines, allocations: [], ...extra };
}
function resolve(rentalId: string, deals: DealRecord[], edit: (p: any) => any = (p) => p, from = "2026-12-13", through = "2026-12-26") {
  const rental = ledgerRentalFromRow(S.rentals.find((r: any) => r.id === rentalId));
  const payments = S.payments.filter((p: any) => p.rental_id === rentalId).map(edit).filter(Boolean).map(ledgerPaymentFromRow);
  return resolveRentalSchedule({ today: TODAY, rental, payments, deals, from, through });
}
const view = (s: ReturnType<typeof resolve>) => ({
  owed: s.ledger.owedNow,
  overdue: s.ledger.overdueNow,
  nextDue: s.ledger.nextDue,
  upcoming: s.ledger.upcoming,
  status: s.ledger.rentStatus,
  charges: s.ledger.charges.map((c) => [c.kind, c.label, c.amount, c.dueDate, c.overdue]).sort(),
  items: s.items.map((i) => [i.date, i.kind, i.label, i.amount, i.status]).sort(),
});

describe("live numbers do not move", () => {
  test("every rental's ledger, Bookings balance, Payments snapshot and calendar match the base commit", () => {
    // golden = scripts/deal-golden.ts run on the integration base (re-taken on 45f998cd1 after PR 795, and again after PR 796 (deal counted once in Due This Week, deals in expected, Reservation Fee on week 1)) over the same snapshot.
    expect(JSON.parse(JSON.stringify(goldenFigures(TODAY)))).toEqual(golden as any);
  });
  test("the snapshot reproduces the live week total ($3,882.62 on Dec 15, 2026 before the Adam fix)", () => {
    expect((golden as any).week.totals.projected).toBe(3882.62);
  });
  test("no active deal returns the schedule untouched", () => {
    for (const r of S.rentals.filter((x: any) => x.status === "active")) {
      const none = view(resolve(r.id, []));
      const drafts = view(resolve(r.id, [deal(r.id, [line(r.id, { id: "x", kind: "custom_charge", amountCents: 9999, dueOn: TODAY })], { status: "draft" })]));
      expect(drafts).toEqual(none);
    }
  });
});

describe("Adam's deal on the record (Dec 14 and 15 waived, $250 prorated, $100 and $50 credits)", () => {
  const adamDeal = deal(ADAM, [
    line(ADAM, { id: "a1", kind: "waive_days", appliesFrom: "2026-12-14", appliesThrough: "2026-12-15" }),
    line(ADAM, { id: "a2", kind: "prorate", appliesFrom: "2026-12-16", appliesThrough: "2026-12-20", dueOn: "2026-12-16", dailyRateCents: 5000, label: "Rent" }),
    line(ADAM, { id: "a3", kind: "credit", amountCents: 10000, creditReason: "Ant Issue", dueOn: "2026-12-16" }),
    line(ADAM, { id: "a4", kind: "credit", amountCents: 5000, creditReason: "Car Wash", dueOn: "2026-12-16" }),
  ]);
  // The $100 row FLEET wrote by hand is what the deal replaces.
  const s = resolve(ADAM, [adamDeal], (p) => (p.id.startsWith("4096ec4c") ? null : p));
  test("nothing on Monday or Tuesday, $100 Due on Wednesday, $350 on Dec 21", () => {
    expect(s.items.filter((i) => i.date === "2026-12-14" || i.date === "2026-12-15")).toEqual([]);
    expect(s.items.filter((i) => i.date === "2026-12-16").map((i) => [i.amount, i.status])).toEqual([[100, "due"]]);
    expect(s.items.filter((i) => i.date === "2026-12-21").map((i) => i.amount)).toEqual([350]);
  });
  test("Bookings and Payments read the same: owes $0 now, next $100 on Dec 16", () => {
    expect(s.ledger.owedNow).toBe(0);
    expect(s.ledger.nextDue).toEqual({ date: "2026-12-16", amount: 100 });
    expect(s.removed.map((i) => i.date)).toEqual(["2026-12-14"]);
  });
  test("the credits are not money collected", () => {
    const pays = S.payments.filter((p: any) => p.rental_id === ADAM).map(ledgerPaymentFromRow);
    const before = collectedItemsInRange(pays, "2026-12-01", "2026-12-31").reduce((t, i) => t + i.amount, 0);
    expect(before).toBe(350); // $50 Reservation Fee + $300 first week; the void credit rows add nothing
    const credited = s.items.find((i) => i.date === "2026-12-16")!;
    expect(credited.amount).toBe(100);
  });
  test("the badge sentence", () => {
    expect(dealBadgeHelp(s.ledger.nextDue)).toBe("Owes $100 on Dec 16, 2026 under a deal.");
    expect(dealBadgeHelp(null)).not.toMatch(/autopay|automatic|card on file|deposit|\u2014/i);
  });
});

describe("Schrita's $850 deal on the record matches the legacy tag", () => {
  const strip = (p: any) => ({ ...p, notes: String(p.notes ?? "").replace(/\[(payment-deal|late-fee-deal)[^\]]*\]/g, "") });
  const structured = resolve(SCHRITA, [deal(SCHRITA, [
    line(SCHRITA, { id: "s1", kind: "move_due", targetPaymentId: SCHRITA_ROW, dueOn: "2026-12-16" }),
    line(SCHRITA, { id: "s2", kind: "late_fee_set", targetPaymentId: SCHRITA_ROW, amountCents: 15000 }),
  ])], strip);
  const legacy = resolve(SCHRITA, []);
  test("same Owes, Next Due, status, charges and calendar", () => {
    expect(view(structured)).toEqual(view(legacy));
    expect(structured.ledger.owedNow).toBe(532.62);
    expect(structured.ledger.nextDue).toEqual({ date: "2026-12-16", amount: 882.62 });
    expect(structured.ledger.overdueNow).toBe(0);
  });
  test("from Dec 17 the moved balance is overdue, dated on the deal date", () => {
    const rental = ledgerRentalFromRow(S.rentals.find((r: any) => r.id === SCHRITA));
    const payments = S.payments.filter((p: any) => p.rental_id === SCHRITA).map(strip).map(ledgerPaymentFromRow);
    const s = resolveRentalSchedule({ today: "2026-12-17", rental, payments, deals: structured.deals, from: "2026-12-13", through: "2026-12-19" });
    expect(s.ledger.charges.filter((c) => c.overdue).map((c) => c.dueDate)).toContain("2026-12-16");
    expect(s.ledger.rentStatus).toBe("overdue");
  });
});

// Plain items for the pure rules.
const rental: LedgerRental = { id: "r1", status: "active", weeklyRate: 350, nextPaymentDue: "2026-12-21", startDate: "2026-11-01" };
const item = (o: Partial<DealItem> & { key: string; date: string }): DealItem => ({ kind: "rent", label: "Rent", amount: 350, paid: 0, revenue: 350, credit: 0, paymentId: null, status: "due", dealIds: [], lineIds: [], spanDays: 7, ...o });
const ctx = { today: TODAY, weeklyRate: 350 };

describe("rules", () => {
  test("a charge due today is Due, never Overdue, until the day ends", () => {
    const o = applyDeals([], [deal("r1", [line("r1", { id: "c", kind: "custom_charge", amountCents: 10000, dueOn: TODAY, chargeKind: "fee" })])], ctx);
    expect(o.items[0]!.status).toBe("due");
    const next = applyDeals([], [deal("r1", [line("r1", { id: "c", kind: "custom_charge", amountCents: 10000, dueOn: TODAY, chargeKind: "fee" })])], { ...ctx, today: "2026-12-16" });
    expect(next.items[0]!.status).toBe("overdue");
  });
  test("a toll owes the full bill but only our fee is revenue", () => {
    const o = applyDeals([], [deal("r1", [line("r1", { id: "t", kind: "pass_through", passThroughCents: 3012, ourFeeCents: 250, dueOn: "2026-12-16" })])], ctx);
    expect([o.items[0]!.amount, o.items[0]!.revenue, o.items[0]!.kind]).toEqual([32.62, 2.5, "toll"]);
    const ticket = applyDeals([], [deal("r1", [line("r1", { id: "k", kind: "pass_through", passThroughCents: 10000, ourFeeCents: 2500, dueOn: "2026-12-16", label: "Ticket" })])], ctx);
    expect([ticket.items[0]!.amount, ticket.items[0]!.revenue]).toEqual([125, 25]);
  });
  test("a split must add up, and replaces the charge with dated parts", () => {
    const base = [item({ key: "k", date: "2026-12-21", paymentId: "p1" })];
    const ok = applyDeals(base, [deal("r1", [
      line("r1", { id: "i1", kind: "installment", targetPaymentId: "p1", dueOn: "2026-12-21", amountCents: 20000 }),
      line("r1", { id: "i2", kind: "installment", targetPaymentId: "p1", dueOn: "2026-12-24", amountCents: 15000 }),
    ])], ctx);
    expect(ok.items.map((i) => [i.date, i.amount])).toEqual([["2026-12-21", 200], ["2026-12-24", 150]]);
    expect(ok.warnings).toEqual([]);
    const bad = applyDeals(base, [deal("r1", [line("r1", { id: "i1", kind: "installment", targetPaymentId: "p1", dueOn: "2026-12-21", amountCents: 20000 })])], ctx);
    expect(bad.warnings[0]!.message).toBe("Split amounts add up to $200.00, not $350.00.");
  });
  test("rate change applies from its date to unbilled weeks only", () => {
    const o = applyDeals([item({ key: "a", date: "2026-12-14", status: "paid", paid: 350 }), item({ key: "b", date: "2026-12-21" }), item({ key: "c", date: "2026-12-28" })],
      [deal("r1", [line("r1", { id: "rc", kind: "rate_change", newWeeklyRateCents: 30000, appliesFrom: "2026-12-20" })])], ctx);
    expect(o.items.map((i) => i.amount)).toEqual([350, 300, 300]);
  });
  test("late fee cap, forgive and set work from the row's recorded fees", () => {
    const fees = new Map([["p1", 150]]);
    const host = [item({ key: "h", date: "2026-12-09", paymentId: "p1", amount: 500, status: "overdue" })];
    const cap = applyDeals(host, [deal("r1", [line("r1", { id: "cap", kind: "late_fee_cap", targetPaymentId: "p1", capDays: 1 })])], { ...ctx, lateFeesByPayment: fees, lateFeePerDay: LATE_FEE_PER_DAY });
    expect(cap.items[0]!.amount).toBe(400);
    const forgive = applyDeals(host, [deal("r1", [line("r1", { id: "f", kind: "late_fee_forgive", targetPaymentId: "p1" })])], { ...ctx, lateFeesByPayment: fees });
    expect(forgive.items[0]!.amount).toBe(350);
    const set = applyDeals(host, [deal("r1", [line("r1", { id: "s", kind: "late_fee_set", targetPaymentId: "p1", amountCents: 20000 })])], { ...ctx, lateFeesByPayment: fees });
    expect(set.items[0]!.amount).toBe(550);
  });
  test("a payment allocated to a deal line pays it", () => {
    const d = deal("r1", [line("r1", { id: "c", kind: "custom_charge", amountCents: 10000, dueOn: "2026-12-14", chargeKind: "rent" })], { allocations: [{ lineId: "c", paymentId: "pay1", amountCents: 10000 }] });
    expect(applyDeals([], [d], ctx).items[0]!.status).toBe("paid");
  });
  test("rows from the database", () => {
    const deals = dealsFromRows(
      [{ id: "d1", rental_id: "r1", title: "Ant Issue", status: "active", agreed_on: "2026-12-14", approved_by: "Dolmar" }],
      [{ id: "l1", deal_id: "d1", rental_id: "r1", kind: "credit", amount_cents: 10000, credit_reason: "Ant Issue", due_on: "2026-12-16" }, { id: "l2", deal_id: "d1", rental_id: "r1", kind: "bogus" }],
      [{ line_id: "l1", payment_id: "p9", amount_cents: 10000 }, { line_id: "nope", payment_id: "p8", amount_cents: 5 }],
    );
    expect(deals[0]!.lines.map((l) => l.kind)).toEqual(["credit"]);
    expect(deals[0]!.allocations).toEqual([{ lineId: "l1", paymentId: "p9", amountCents: 10000 }]);
  });
  void rental;
});

describe("which week a payment covers (rental_payment_covers)", () => {
  test("Damon's Dec 14 payment is judged against the Dec 10 week it covers", () => {
    const covers = coverDueByPayment(paymentCoversFromRows([{ payment_id: "47b0fbef", rental_id: "83668a8d", covers_due_date: "2026-12-10" }]));
    expect(judgedDueDate({ id: "47b0fbef", dueDate: "2026-12-14" }, covers)).toBe("2026-12-10");
    expect(judgedDueDate({ id: "other", dueDate: "2026-12-17" }, covers)).toBe("2026-12-17");
  });
});

describe("legacy deals are found for the badge and the mismatch check", () => {
  test("tags, credit rows and scheduled charges in the live snapshot", () => {
    const found = legacyDealsFromPayments(S.payments);
    expect(found.some((d) => d.rentalId === SCHRITA && d.source === "late_fee_deal_tag" && d.open)).toBe(true);
    expect(found.filter((d) => d.rentalId === ADAM && d.source === "credit_row").length).toBe(2);
    const sched = legacyDealsFromScheduled(S.scheduled);
    expect(sched.filter((d) => d.open).map((d) => d.amountCents).sort()).toEqual([10000, 20000]);
  });
});
