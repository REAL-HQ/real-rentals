// Add Payment: an unpaid Fee owes its full amount on the renter's rental, carries its reason, and a returned rental's
// balance is never read twice (Heather Bell, CZ07DA, Dec 16 2026: $600 read as $1,200, a $150 cleaning fee row at $0).
// Synthetic ids. Run: bun test scripts/add-payment-fee.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { manualBalanceDue, manualPaymentRow, rentalForManualPayment } from "../src/lib/manual-payment";
import { paymentReasonNote } from "../src/lib/payment-category";
import { ledgerPaymentFromRow, ledgerRentalFromRow, rentalLedger, bookingBalance } from "../src/lib/rental-ledger";
import { reportedOwes, standingFromPaymentRow } from "../src/lib/rental-owes";
import { buildRangeCalendar, expectedItemsInRange } from "../src/lib/week-calendar";

const TODAY = "2026-12-16";
const RID = "rental-heather";
const APP = "app-heather";

const returned = { id: RID, status: "closed", application_id: APP, vehicle_id: "v1", start_date: "2026-11-10", end_date: "2026-11-19", weekly_rate: "350", next_payment_due: "2026-11-17", autopay_active: false, stripe_subscription_id: null, balance_due_cents: 60000 };
const base = { rental_id: RID, driver_id: APP, vehicle_id: "v1", late_fees: "0.00", refunded_amount: "0", stripe_invoice_id: null, stripe_payment_intent_id: null, net_collected: "0" };
const rowsBefore = [
  { ...base, id: "wk1", type: "rent", reason: "rent", amount: "350.00", balance_due: "0.00", net_collected: "350.00", due_date: "2026-11-10", paid_date: "2026-11-10", status: "paid", created_at: "2026-11-14T15:12:00Z" },
  { ...base, id: "wk2", type: "rent", reason: "rent", amount: "350.00", balance_due: "450.00", late_fees: "100.00", due_date: "2026-11-17", paid_date: null, status: "overdue", created_at: "2026-11-17T16:44:00Z" },
  { ...base, id: "key", type: "fee", reason: "Replacement key", amount: "150.00", balance_due: "150.00", due_date: "2026-11-19", paid_date: null, status: "unpaid", created_at: "2026-11-20T03:55:00Z" },
];
const cleaningForm = { driver_id: APP, vehicle_id: "v1", type: "fee", status: "unpaid", amount: 150, due_date: "2026-11-19", reason: "Excessive cleaning" };
const cleaningRow = { ...base, id: "clean", ...manualPaymentRow(cleaningForm, [returned]), paid_date: null, created_at: "2026-12-17T02:54:00Z" };
const ledger = (rows: Record<string, unknown>[], rental: Record<string, unknown> = returned) =>
  rentalLedger({ today: TODAY, rental: ledgerRentalFromRow(rental), payments: rows.map((r) => ledgerPaymentFromRow(r)) });
const owes = (rows: Record<string, unknown>[], rental: Record<string, unknown> = returned) =>
  reportedOwes({ today: TODAY, payments: rows.map((r) => standingFromPaymentRow(r)), rental: rental as any });

describe("Add Payment balance_due", () => {
  test("an open status owes the whole amount", () => {
    for (const s of ["unpaid", "overdue", "pending", "failed", "current", "upcoming", "late", "past_due"]) expect(manualBalanceDue(s, 150)).toBe(150);
  });
  test("a settled status owes nothing", () => {
    for (const s of ["paid", "void", "waived", "refunded"]) expect(manualBalanceDue(s, 150)).toBe(0);
  });
  test("a bad amount owes nothing and rounds to cents", () => {
    expect(manualBalanceDue("unpaid", 0)).toBe(0);
    expect(manualBalanceDue("unpaid", "abc")).toBe(0);
    expect(manualBalanceDue("unpaid", "12.345")).toBe(12.35);
  });
  test("the unpaid Fee row is owed in full, on the rental, with its reason (the repro)", () => {
    expect(manualPaymentRow(cleaningForm, [returned])).toEqual({
      driver_id: APP, vehicle_id: "v1", rental_id: RID, type: "fee", status: "unpaid", amount: 150, balance_due: 150,
      due_date: "2026-11-19", payment_method: null, reason: "Excessive cleaning",
    });
  });
  test("a blank reason is null and a long one is capped", () => {
    expect(manualPaymentRow({ ...cleaningForm, reason: "   " }, [returned]).reason).toBeNull();
    expect(manualPaymentRow({ ...cleaningForm, reason: "x".repeat(300) }, [returned]).reason).toHaveLength(200);
  });
  test("no driver or no rental leaves rental_id empty but still owes the amount", () => {
    const r = manualPaymentRow({ ...cleaningForm, driver_id: null }, [returned]);
    expect(r.rental_id).toBeNull();
    expect(r.balance_due).toBe(150);
  });
});

describe("which rental a new charge belongs to", () => {
  const rentals = [
    { id: "old", application_id: APP, vehicle_id: "v0", status: "closed", start_date: "2026-01-01" },
    { id: "act", application_id: APP, vehicle_id: "v1", status: "active", start_date: "2026-06-01" },
    { id: "res", application_id: APP, vehicle_id: "v2", status: "reserved", start_date: "2026-12-20" },
    { id: "other", application_id: "someone", vehicle_id: "v1", status: "active", start_date: "2026-06-01" },
  ];
  test("active first, then open, then the latest ended one", () => {
    expect(rentalForManualPayment(rentals, APP)?.id).toBe("act");
    expect(rentalForManualPayment(rentals.filter((r) => r.id !== "act"), APP)?.id).toBe("res");
    expect(rentalForManualPayment(rentals.filter((r) => r.status === "closed"), APP)?.id).toBe("old");
    expect(rentalForManualPayment([{ id: "a", application_id: APP, status: "closed", start_date: "2026-01-01" }, { id: "b", application_id: APP, status: "closed", start_date: "2026-03-01" }], APP)?.id).toBe("b");
    expect(rentalForManualPayment(rentals, "nobody")).toBeNull();
    expect(rentalForManualPayment(rentals, null)).toBeNull();
  });
  test("the chosen car breaks a tie between rentals of the same kind", () => {
    const two = [{ id: "a", application_id: APP, vehicle_id: "v1", status: "active", start_date: "2026-01-01" }, { id: "b", application_id: APP, vehicle_id: "v2", status: "active", start_date: "2026-06-01" }];
    expect(rentalForManualPayment(two, APP, "v1")?.id).toBe("a");
    expect(rentalForManualPayment(two, APP)?.id).toBe("b");
  });
});

describe("the reason shows next to a Fee", () => {
  test("typed reasons show; system reasons and rent never do", () => {
    expect(paymentReasonNote({ type: "fee", reason: "Excessive cleaning" })).toBe("Excessive cleaning");
    expect(paymentReasonNote({ type: "damage", reason: " Cracked mirror " })).toBe("Cracked mirror");
    expect(paymentReasonNote({ type: "fee", reason: null })).toBeNull();
    expect(paymentReasonNote({ type: "fee", reason: "reservation_fee" })).toBeNull();
    expect(paymentReasonNote({ type: "reservation", reason: "reservation_fee" })).toBeNull();
    expect(paymentReasonNote({ type: "other", reason: "Stripe payment" })).toBeNull();
    expect(paymentReasonNote({ type: "rent", reason: "Weekly special" })).toBeNull();
    expect(paymentReasonNote({ type: "fee", reason: "y".repeat(90) })!.length).toBe(60);
  });
  test("the ledger charge and the week calendar carry the note", () => {
    const l = ledger([...rowsBefore, cleaningRow]);
    expect(l.charges.find((c) => c.paymentId === "clean")).toMatchObject({ label: "Fee", amount: 150, note: "Excessive cleaning" });
    expect(l.charges.find((c) => c.paymentId === "key")).toMatchObject({ label: "Fee", note: "Replacement key" });
    const items = expectedItemsInRange({ rental: ledgerRentalFromRow(returned), payments: [...rowsBefore, cleaningRow].map((r) => ledgerPaymentFromRow(r)), from: "2026-11-15", through: "2026-11-21" }).filter((i) => i.kind === "fee");
    expect(items.map((i) => [i.label, i.amount, i.note ?? null]).sort()).toEqual([["Fee", 150, "Excessive cleaning"], ["Fee", 150, "Replacement key"]]);
    // On an active rental the same row reaches the calendar day it is due.
    const active = ledgerRentalFromRow({ ...returned, status: "active", next_payment_due: "2026-12-21", balance_due_cents: 0 });
    const fee = ledgerPaymentFromRow({ ...cleaningRow, due_date: "2026-12-16" });
    const cal = buildRangeCalendar({ today: TODAY, from: "2026-12-13", through: "2026-12-19", rentals: [active], payments: [fee] });
    expect(cal.days.find((d) => d.date === "2026-12-16")!.scheduled.filter((i) => i.kind === "fee").map((i) => i.note)).toEqual(["Excessive cleaning"]);
  });
  test("a paid fee keeps its reason on the received side", () => {
    const active = ledgerRentalFromRow({ ...returned, status: "active", next_payment_due: "2026-12-21", balance_due_cents: 0 });
    const paidFee = ledgerPaymentFromRow({ ...cleaningRow, status: "paid", balance_due: "0", net_collected: "150", due_date: "2026-12-16", paid_date: "2026-12-16", stripe_paid_at: null });
    const cal = buildRangeCalendar({ today: "2026-12-16", from: "2026-12-13", through: "2026-12-19", rentals: [active], payments: [paidFee] });
    expect(cal.days.find((d) => d.date === "2026-12-16")!.received.map((c) => c.note)).toEqual(["Excessive cleaning"]);
  });
});

describe("a returned rental's balance is not counted twice", () => {
  test("Heather before the cleaning fee: $600, all of it overdue, never $1,200", () => {
    const l = ledger(rowsBefore);
    expect(l.owedNow).toBe(600);
    expect(l.overdueNow).toBe(600);
    const r = owes(rowsBefore);
    expect(r.total_owed).toBe(600);
    expect(r.overdue_owed).toBe(600);
    expect(r.late_fees_owed).toBe(100);
    expect(r.return_balance).toBe(0);
    expect(bookingBalance({ today: TODAY, rental: ledgerRentalFromRow(returned), payments: rowsBefore.map((x) => ledgerPaymentFromRow(x)) })).toBe(600);
  });
  test("Heather after the cleaning fee has balance_due 150: $750, never $1,350", () => {
    const rows = [...rowsBefore, cleaningRow];
    const r = owes(rows);
    expect(r.total_owed).toBe(750);
    expect(r.overdue_owed).toBe(750);
    expect(ledger(rows).owedNow).toBe(750);
    expect(bookingBalance({ today: TODAY, rental: ledgerRentalFromRow(returned), payments: rows.map((x) => ledgerPaymentFromRow(x)) })).toBe(750);
  });
  test("the bug row (balance_due 0, no rental) adds nothing; the fix row adds exactly $150", () => {
    const old = { ...base, id: "clean", rental_id: null, type: "fee", status: "unpaid", amount: "150.00", balance_due: "0.00", due_date: "2026-11-19", reason: null, paid_date: null };
    expect(owes([...rowsBefore, old]).total_owed).toBe(600);
    expect(owes([...rowsBefore, cleaningRow]).total_owed).toBe(750);
  });
  test("a return with no open rows still owes its final balance", () => {
    const r = owes([rowsBefore[0]!]);
    expect(r.total_owed).toBe(600);
    expect(r.return_balance).toBe(600);
  });
  test("rows that cover only part of the balance leave the rest as Final Balance", () => {
    const l = ledger([rowsBefore[0]!, rowsBefore[2]!]);
    expect(l.owedNow).toBe(600);
    expect(l.charges.map((c) => [c.label, c.amount])).toEqual([["Fee", 150], ["Final Balance", 450]]);
  });
  test("a fee posted after the return, larger than the return balance, is owed in full", () => {
    expect(owes([...rowsBefore, cleaningRow, { ...cleaningRow, id: "c2", balance_due: "300.00", amount: "300.00" }]).total_owed).toBe(1050);
  });
  test("a paid or void row is never part of it", () => {
    expect(owes([...rowsBefore, { ...cleaningRow, status: "void", balance_due: "0" }]).total_owed).toBe(600);
  });
  test("an active rental still adds its balance on top of the rows", () => {
    const active = { ...returned, status: "active", next_payment_due: "2026-12-21", balance_due_cents: 2500 };
    const rows = [{ ...base, id: "w", type: "rent", reason: "rent", amount: "350.00", balance_due: "350.00", due_date: "2026-12-14", status: "failed", paid_date: null, created_at: "2026-12-14T10:00:00Z" }];
    const r = owes(rows, active);
    expect(r.return_balance).toBe(25);
    expect(r.total_owed).toBe(375);
  });
});

describe("the FLEET balance summary", () => {
  test("an ended rental reads the larger of rows and return balance", async () => {
    const s = await import("../src/lib/fleet-status.server");
    const open = rowsBefore.filter((r) => r.status !== "paid");
    expect(s.summarizeBalance(open, returned, new Date("2026-12-16T15:00:00Z")).total_owed).toBe(600);
    expect(s.summarizeBalance([...open, cleaningRow], returned, new Date("2026-12-16T15:00:00Z")).total_owed).toBe(750);
    expect(s.summarizeBalance([], returned, new Date("2026-12-16T15:00:00Z")).total_owed).toBe(600);
  });
  test("an active or unknown-status rental still adds the return balance", async () => {
    const s = await import("../src/lib/fleet-status.server");
    const rows = [{ id: "p1", status: "failed", amount: 300, due_date: "2026-11-12" }];
    expect(s.summarizeBalance(rows, { status: "active", balance_due_cents: 2500 }, new Date("2026-12-16T15:00:00Z")).total_owed).toBe(325);
    expect(s.summarizeBalance(rows, { balance_due_cents: 2500 }, new Date("2026-12-16T15:00:00Z")).total_owed).toBe(325);
  });
});

describe("the Add Payment form", () => {
  const panel = readFileSync(new URL("../src/components/admin/PaymentsPanel.tsx", import.meta.url), "utf8");
  test("saves through manualPaymentRow, asks for a Reason, and shows it in the Type column", () => {
    expect(panel).toContain("manualPaymentRow(p, rentals)");
    expect(panel).toContain('data-testid="add-payment-reason"');
    expect(panel).toContain("paymentReasonNote(p)");
    expect(panel).not.toContain(".insert(p as any)");
  });
  test("the label is one word and the copy has no em dash", () => {
    const form = panel.slice(panel.indexOf("function AddPayment("));
    expect(form).toMatch(/Reason\s*<input/);
    const reasonBlock = form.slice(form.indexOf("Reason"), form.indexOf("Payment method"));
    expect(reasonBlock).not.toContain("—");
    expect(reasonBlock).not.toContain("<select");
  });
});
