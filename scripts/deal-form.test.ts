// Phase 6: the New Deal form, its checks, the deal it saves and the Before / After preview.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import snap from "./fixtures/deal-live-snapshot-2026-12-15.json";
import { ledgerPaymentFromRow, ledgerRentalFromRow } from "@/lib/rental-ledger";
import { resolveRentalSchedule } from "@/lib/deal-resolver";
import { DEAL_FIELD_LABEL, DEAL_FORM_TYPES, LATE_FEE_CHOICES, dealDateLabel, dealFromForm, dealInsertRows, dealPreview, fieldsFor, validateDealForm, type DealForm } from "@/lib/deal-form";
import { DEAL_LINE_LABEL } from "@/lib/deal-schedule";
import { dealLineSummary } from "../src/components/admin/DealsTab";

const S: any = snap;
const TODAY = "2026-12-15";
const ADAM = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";
const adamForm: DealForm = {
  rentalId: ADAM, agreedOn: "2026-12-14", approvedBy: "Dolmar", renterNote: "Two days off for the ant issue.",
  lines: [
    { type: "waive_days", from: "2026-12-14", through: "2026-12-15" },
    { type: "prorate", from: "2026-12-16", through: "2026-12-20", dailyRate: "50", due: "2026-12-16" },
    { type: "credit", amount: "100", reason: "Ant Issue", due: "2026-12-16" },
    { type: "credit", amount: "50", reason: "Car Wash", due: "2026-12-16" },
  ],
};
const ids = { dealId: "d1", lineId: (i: number) => "l" + (i + 1) };
const rental = ledgerRentalFromRow(S.rentals.find((r: any) => r.id === ADAM));
const payments = S.payments.filter((p: any) => p.rental_id === ADAM && !p.id.startsWith("4096ec4c")).map(ledgerPaymentFromRow);
const schedule = (deals: any[]) => resolveRentalSchedule({ today: TODAY, rental, payments, deals, from: "2026-12-13", through: "2026-12-26" });

describe("New Deal form", () => {
  test("Adam's deal typed into the form is ready to save", () => {
    expect(validateDealForm(adamForm)).toEqual([]);
  });
  test("the saved deal schedules what was agreed: $100 Due Dec 16, nothing Dec 14 or 15", () => {
    const deal = dealFromForm(adamForm, ids);
    expect(deal.lines.map((l) => l.kind)).toEqual(["waive_days", "prorate", "credit", "credit"]);
    expect(deal.title).toBe("Waive Days, Prorate, Credit");
    const s = schedule([deal]);
    expect(s.items.filter((i) => i.date === "2026-12-16").map((i) => i.amount)).toEqual([100]);
    expect(s.items.filter((i) => i.date === "2026-12-14" || i.date === "2026-12-15")).toEqual([]);
    expect(s.ledger.nextDue).toEqual({ date: "2026-12-16", amount: 100 });
  });
  test("the preview shows Before and After", () => {
    const deal = dealFromForm(adamForm, ids);
    const p = dealPreview(schedule([]), schedule([deal]), deal);
    expect(p.rows).toContainEqual({ date: "2026-12-14", item: "Rent", before: "$350.00", after: "Waived" });
    expect(p.rows).toContainEqual({ date: "2026-12-16", item: "Credit (Ant Issue)", before: "None", after: "-$100.00" });
    expect(p.nextAfter).toEqual({ date: "2026-12-16", amount: 100 });
  });
  test("plain-words checks block Save", () => {
    expect(validateDealForm({ ...adamForm, lines: [{ type: "credit", amount: "40" }] })).toContain("A credit needs a reason.");
    expect(validateDealForm({ ...adamForm, renterNote: "We will pause autopay." })[0]).toMatch(/may not mention autopay/);
    expect(validateDealForm({ ...adamForm, lines: [{ type: "installment", target: "date:2026-12-16", parts: [{ due: "2026-12-16", amount: "100" }] }] })).toContain("A split needs at least two parts.");
    expect(validateDealForm({ ...adamForm, lines: [{ type: "waive_days", from: "2026-12-15", through: "2026-12-14" }] })).toContain("Through must be on or after From.");
    expect(validateDealForm({ ...adamForm, lines: [{ type: "late_fee", target: "date:2026-12-10" }] })).toContain("Pick what to do with the late fee.");
  });
  test("every type maps to rows the database checks accept", () => {
    const form: DealForm = { ...adamForm, lines: [
      { type: "custom_charge", label: "Detail", chargeKind: "fee", amount: "75", due: "2026-12-20" },
      { type: "move_due", target: "date:2026-12-21", due: "2026-12-23" },
      { type: "installment", target: "date:2026-12-28", parts: [{ due: "2026-12-28", amount: "200" }, { due: "2026-12-30", amount: "150" }] },
      { type: "late_fee", lateFee: "late_fee_cap", target: "date:2026-12-10", capDays: "2" },
      { type: "late_fee", lateFee: "late_fee_set", target: "date:2026-12-03", amount: "0" },
      { type: "rate_change", newRate: "375", from: "2027-01-04" },
      { type: "pass_through", label: "Toll", amount: "12.40", ourFee: "2.50", due: "2026-12-18" },
    ] };
    expect(validateDealForm(form)).toEqual([]);
    const rows = dealInsertRows(dealFromForm(form, ids));
    expect(rows.lines.map((l) => l.kind)).toEqual(["custom_charge", "move_due", "installment", "installment", "late_fee_cap", "late_fee_set", "rate_change", "pass_through"]);
    expect(rows.lines[1]).toMatchObject({ target_due_date: "2026-12-21", due_on: "2026-12-23" });
    expect(rows.lines[7]).toMatchObject({ pass_through_cents: 1240, our_fee_cents: 250 });
    expect(rows.deal).toMatchObject({ rental_id: ADAM, status: "active", approved_by: "Dolmar", source: "admin_ui" });
  });
});

describe("copy rules", () => {
  const titleCase = (s: string) => s.split(" ").every((w) => /^[A-Z]/.test(w)) && s.split(" ").length <= 2;
  test("labels are Title Case, two words at most", () => {
    for (const l of [...DEAL_FORM_TYPES.map((t) => t.label), ...LATE_FEE_CHOICES.map((t) => t.label), ...Object.values(DEAL_FIELD_LABEL), ...Object.values(DEAL_LINE_LABEL)]) expect(titleCase(l)).toBe(true);
    expect(fieldsFor({ type: "late_fee", lateFee: "late_fee_forgive" })).toEqual(["target"]);
  });
  test("no em dashes, no deposit or autopay words, dates like Dec 24, 2026", () => {
    const ui = ["src/components/admin/DealDialog.tsx", "src/components/admin/DealsTab.tsx", "src/lib/deal-form.ts", "src/lib/deals.functions.ts"].map((f) => readFileSync(f, "utf8")).join("\n");
    expect(ui).not.toContain("\u2014");
    const visible = ui.replace(/BLOCKED_RENTER_WORDS = .*\n/, "").replace(/may not mention autopay, automatic charges, a card on file or a deposit/, "");
    expect(visible).not.toMatch(/autopay|card on file|deposit/i);
    expect(dealDateLabel("2026-12-24")).toBe("Dec 24, 2026");
    expect(dealLineSummary(dealFromForm(adamForm, ids).lines[0]!)).toBe("Waive Days Dec 14, 2026 - Dec 15, 2026");
  });
  test("booking details has the Deal button, badge and Deals tab", () => {
    const src = readFileSync("src/components/admin/BookingDetails.tsx", "utf8");
    expect(src).toContain('{ key: "deals", label: "Deals", icon: Handshake, money: true }');
    expect(src).toContain('data-testid="deal-button">Deal</button>');
    expect(src).toContain("<DealBadge nextDue={deal.next} />");
  });
});
