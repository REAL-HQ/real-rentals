import { describe, expect, test } from "bun:test";
import {
  buildFinalNoticeText,
  defaultNoticeDueDate,
  groupRecovery,
  isMissingRepoRecoveryFee,
  latestNotice,
  noticeDisplayStatus,
  noticeSync,
  recoveryCardHint,
  recoveryRenterCount,
  recoveryTotal,
  snapshotRecoveryLines,
  summarizeRecoveryNotices,
  type FinalNoticeRow,
  type RecoveryItemLike,
} from "../src/lib/recovery-final-notice";
import { collectionsTotal } from "../src/lib/collections";

const S = "2c116b29-a87a-414f-be41-266941b008e1";
const SR = "49f6008f-bc8f-44f7-bd9a-82ded5e7d8af";
const H = "f85939d0-9e81-4cff-9492-9f7f4358d117";
const HR = "36973513-480e-4423-8129-2e37324ac455";

const schrita: RecoveryItemLike[] = [
  { id: "s1", application_id: S, rental_id: SR, reason: "unpaid_rent", description: "rent", amount: 350, amount_paid: 0, status: "open", week_start: "2026-12-09" },
  { id: "s2", application_id: S, rental_id: SR, reason: "late_fees", description: "Late fees on Dec 9", amount: 150, amount_paid: 0, status: "open" },
  { id: "s3", application_id: S, rental_id: SR, reason: "unpaid_rent", description: "rent", amount: 350, amount_paid: 0, status: "open", week_start: "2026-12-16" },
  { id: "s4", application_id: S, rental_id: SR, reason: "late_fees", description: "Late fees on Dec 16 (waived)", amount: 0, amount_paid: 0, status: "settled" },
];
const heather: RecoveryItemLike[] = [
  { id: "h1", application_id: H, rental_id: HR, reason: "unpaid_rent", description: "rent", amount: 350, amount_paid: 0, status: "open", week_start: "2026-11-17" },
  { id: "h2", application_id: H, rental_id: HR, reason: "key_replacement", description: "Replacement key", amount: 150, amount_paid: 0, status: "open" },
  { id: "h3", application_id: H, rental_id: HR, reason: "cleaning", description: "Excessive cleaning", amount: 150, amount_paid: 0, status: "open" },
  { id: "h4", application_id: H, rental_id: HR, reason: "late_fees", description: "Late fees on Nov 17", amount: 100, amount_paid: 0, status: "open" },
];
const fee = (app: string, rental: string, id: string): RecoveryItemLike => ({ id, application_id: app, rental_id: rental, reason: "towing_repo", description: "vehicle_recovery_fee", amount: 250, amount_paid: 0, status: "open" });

function notice(p: Partial<FinalNoticeRow>): FinalNoticeRow {
  return { id: "n", rental_id: SR, application_id: S, revision: 1, status: "sent", notice_amount: 1100, line_items_snapshot: [], sent_at: "2026-12-19T13:00:17Z", due_date: "2026-12-29", recipient_email: null, stripe_payment_url: null, sent_to_collections_at: null, notes: null, created_at: "2026-12-19T13:00:17Z", ...p };
}

describe("Recovery totals", () => {
  test("matches the Recovery card rule and ignores settled lines", () => {
    expect(recoveryTotal(schrita)).toBe(850);
    expect(recoveryTotal(heather)).toBe(750);
    expect(recoveryTotal([...schrita, ...heather])).toBe(collectionsTotal([...schrita, ...heather]));
    expect(recoveryRenterCount([...schrita, ...heather])).toBe(2);
  });
  test("with both $250 fees Recovery is $2,100", () => {
    const all = [...schrita, ...heather, fee(S, SR, "sf"), fee(H, HR, "hf")];
    expect(recoveryTotal(all)).toBe(2100);
    const groups = groupRecovery(all);
    expect(groups.map((g) => g.total)).toEqual([1100, 1000]);
  });
  test("partial payments reduce the balance", () => {
    expect(recoveryTotal([{ ...schrita[0]!, amount_paid: 100 }])).toBe(250);
  });
  test("snapshot lists only open lines with labels", () => {
    const lines = snapshotRecoveryLines(schrita);
    expect(lines).toHaveLength(3);
    expect(lines[0]!.label).toBe("Weekly Rent Due December 9, 2026");
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBe(850);
    expect(snapshotRecoveryLines([fee(S, SR, "sf")])[0]!.label).toBe("Vehicle Recovery Fee");
  });
});

describe("Final Notice sync", () => {
  test("in sync when equal", () => {
    expect(noticeSync(1100, 1100)).toEqual({ state: "in_sync", delta: 0 });
  });
  test("out of sync exposes the signed delta", () => {
    expect(noticeSync(1100, 850)).toMatchObject({ state: "out_of_sync", delta: -250, label: "-$250.00" });
    expect(noticeSync(850, 1100)).toMatchObject({ state: "out_of_sync", delta: 250, label: "+$250.00" });
    expect(noticeSync(1000, 950)).toMatchObject({ label: "-$50.00" });
  });
  test("no notice", () => {
    expect(noticeSync(null, 850)).toEqual({ state: "no_notice" });
  });
  test("latest notice picks highest revision and skips void", () => {
    const ns = [notice({ id: "a", revision: 1 }), notice({ id: "b", revision: 2 }), notice({ id: "c", revision: 3, status: "void" })];
    expect(latestNotice(ns, S, SR)?.id).toBe("b");
    expect(latestNotice(ns, H, HR)).toBeNull();
  });
});

describe("Notice status by ET due date", () => {
  const n = notice({});
  test("before due date is Notice Sent", () => {
    expect(noticeDisplayStatus({ notice: n, currentRecoveryTotal: 1100, todayEt: "2026-12-26" })).toBe("notice_sent");
  });
  test("due date itself is Due Today, never past due", () => {
    expect(noticeDisplayStatus({ notice: n, currentRecoveryTotal: 1100, todayEt: "2026-12-29" })).toBe("due_today");
  });
  test("day after due date is Ready For Collections", () => {
    expect(noticeDisplayStatus({ notice: n, currentRecoveryTotal: 1100, todayEt: "2026-12-30" })).toBe("ready_for_collections");
  });
  test("sent to collections, paid, draft, none", () => {
    expect(noticeDisplayStatus({ notice: notice({ status: "sent_to_collections" }), currentRecoveryTotal: 1100, todayEt: "2026-12-30" })).toBe("sent_to_collections");
    expect(noticeDisplayStatus({ notice: notice({ status: "paid" }), currentRecoveryTotal: 0, todayEt: "2026-12-30" })).toBe("paid");
    expect(noticeDisplayStatus({ notice: n, currentRecoveryTotal: 0, todayEt: "2026-12-26" })).toBe("paid");
    expect(noticeDisplayStatus({ notice: notice({ status: "draft" }), currentRecoveryTotal: 1100, todayEt: "2026-12-26" })).toBe("draft");
    expect(noticeDisplayStatus({ notice: null, currentRecoveryTotal: 850, todayEt: "2026-12-26" })).toBe("no_notice");
  });
  test("default due date is +10 days", () => {
    expect(defaultNoticeDueDate("2026-12-19")).toBe("2026-12-29");
  });
});

describe("Recovery card hint", () => {
  const groups = groupRecovery([...schrita, ...heather]);
  test("not installed keeps the current hint", () => {
    expect(recoveryCardHint(summarizeRecoveryNotices(groups, [], "2026-12-26"), false)).toBe("2 Renters · Past Balance");
  });
  test("no notices yet", () => {
    expect(recoveryCardHint(summarizeRecoveryNotices(groups, [], "2026-12-26"), true)).toBe("2 Renters · 2 No Notice");
  });
  test("both notices sent and in sync", () => {
    const all = groupRecovery([...schrita, ...heather, fee(S, SR, "sf"), fee(H, HR, "hf")]);
    const ns = [notice({}), notice({ id: "h", application_id: H, rental_id: HR, notice_amount: 1000 })];
    expect(recoveryCardHint(summarizeRecoveryNotices(all, ns, "2026-12-26"), true)).toBe("2 Renters · 2 Notices Sent");
  });
  test("out of sync takes priority", () => {
    const ns = [notice({}), notice({ id: "h", application_id: H, rental_id: HR, notice_amount: 1000 })];
    expect(recoveryCardHint(summarizeRecoveryNotices(groups, ns, "2026-12-26"), true)).toBe("2 Renters · 2 Out Of Sync");
  });
  test("ready for collections after due date", () => {
    const all = groupRecovery([...schrita, ...heather, fee(S, SR, "sf"), fee(H, HR, "hf")]);
    const ns = [notice({}), notice({ id: "h", application_id: H, rental_id: HR, notice_amount: 1000 })];
    expect(recoveryCardHint(summarizeRecoveryNotices(all, ns, "2026-12-30"), true)).toBe("2 Renters · 2 Ready For Collections");
  });
});

describe("Missing repo recovery fee", () => {
  test("repo with balance and no fee is flagged", () => {
    expect(isMissingRepoRecoveryFee({ rentalId: SR, closeReason: "repossessed", repossessedOn: "2026-12-16", recoveryFeePaymentId: null, recoveryTotal: 850 })).toBe(true);
  });
  test("fee already recorded is not flagged", () => {
    expect(isMissingRepoRecoveryFee({ rentalId: SR, closeReason: "repossessed", recoveryFeePaymentId: "p1", recoveryTotal: 1100 })).toBe(false);
    expect(isMissingRepoRecoveryFee({ rentalId: SR, closeReason: "repossessed", hasRecoveryFeeRow: true, recoveryTotal: 1100 })).toBe(false);
  });
  test("normal return at office is not flagged", () => {
    expect(isMissingRepoRecoveryFee({ rentalId: SR, closeReason: "returned", returnLocation: "office", recoveryTotal: 300 })).toBe(false);
  });
  test("off-site return without fee is flagged; zero balance is not", () => {
    expect(isMissingRepoRecoveryFee({ rentalId: SR, returnLocation: "off_site", recoveryTotal: 300 })).toBe(true);
    expect(isMissingRepoRecoveryFee({ rentalId: SR, closeReason: "repossessed", recoveryTotal: 0 })).toBe(false);
  });
});

describe("Final Notice text", () => {
  test("matches the Dec 19 Schrita notice", () => {
    const { subject, body } = buildFinalNoticeText({
      renterName: "Schrita Thomas",
      agreementSignedOn: "2026-11-02",
      plate: "EC78YX",
      recoveredOn: "2026-12-16",
      lines: [
        { reason: "unpaid_rent", label: "Weekly rent due December 9, 2026", amount: 350 },
        { reason: "late_fees", label: "Late fees on the December 9, 2026 rent", amount: 150 },
        { reason: "unpaid_rent", label: "Weekly rent due December 16, 2026", amount: 350 },
        { reason: "towing_repo", label: "Vehicle Recovery Fee", amount: 250 },
      ],
      total: 1100,
      dueDate: "2026-12-29",
      paymentUrl: "https://buy.stripe.com/28EaEXds434O8qi18f83C0X",
    });
    expect(subject).toBe("Final Notice: Itemized Balance Due of $1,100.00 by Tuesday, December 29, 2026");
    expect(body).toContain("Dear Schrita Thomas,");
    expect(body).toContain("You signed our Rental Agreement on November 2, 2026, for the vehicle with plate EC78YX");
    expect(body).toContain("The vehicle was recovered on December 16, 2026.");
    expect(body).toContain("Total Due: $1,100.00");
    expect(body).toContain("https://buy.stripe.com/28EaEXds434O8qi18f83C0X");
    expect(body).not.toContain("—");
  });
});
