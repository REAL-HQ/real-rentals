// Expense ledger Edit (Dolmar card t841s5013, Nov 29 2026). Run: bun test scripts/expense-edit.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { EXPENSE_RECEIPT_BUCKET, expenseReceiptPath, isImageReceipt, EXPENSES_CHANGED_EVENT } from "../src/lib/expenses-changed-event";

const panel = readFileSync(new URL("../src/components/admin/ExpensesPanel.tsx", import.meta.url), "utf8");
const fns = readFileSync(new URL("../src/lib/expenses.functions.ts", import.meta.url), "utf8");
const pnl = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
const ledgerUi = readFileSync(new URL("../src/components/admin/accounting/ExpenseLedger.tsx", import.meta.url), "utf8");
const accounting = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
const update = fns.slice(fns.indexOf("export const updateExpense"), fns.indexOf("export const deleteExpense"));

describe("receipt storage convention", () => {
  test("private receipts bucket, <vehicle id>/<epoch ms>-<rand>.<ext>", () => {
    expect(EXPENSE_RECEIPT_BUCKET).toBe("receipts");
    expect(expenseReceiptPath("fcef9125-ddc3-45ef-9120-9a6358c4a2d9", "RR-006-CZ07DA-key.PNG", 1796590000000, "ab12cd")).toBe("fcef9125-ddc3-45ef-9120-9a6358c4a2d9/1796590000000-ab12cd.png");
    expect(expenseReceiptPath(null, "scan.pdf", 1, "x")).toBe("unassigned/1-x.pdf");
  });
  test("image receipts get a thumbnail, PDFs a link", () => {
    expect(isImageReceipt("image/png")).toBe(true);
    expect(isImageReceipt("application/pdf")).toBe(false);
    expect(isImageReceipt(null, "key.jpg")).toBe(true);
    expect(isImageReceipt(null, "invoice.pdf")).toBe(false);
  });
});

describe("Edit on ledger rows", () => {
  test("every row has an Edit button that opens the form on that expense", () => {
    expect(panel).toContain('aria-label="Edit Expense"');
    expect(panel).toContain("onClick={() => setEditing(r)}");
    expect(panel).toContain("expense={editing}");
    // t871u short labels: the form title is Add Expense or Edit Expense, the button Save.
    expect(panel).toContain('{editing ? "Edit Expense" : "Add Expense"}');
    expect(panel).toContain('{saving ? "Saving…" : "Save"}');
    // Accounting > Expenses > Ledger: Edit on every row, without opening the row.
    expect(ledgerUi).toContain('aria-label="Edit Expense"');
    expect(ledgerUi).toContain("e.stopPropagation(); onEdit(r, offset + i);");
    expect(accounting).toContain("<ExpenseDetailsModal");
  });
  test("edit saves through updateExpense with every editable field", () => {
    const form = panel.slice(panel.indexOf("export function ExpenseForm"), panel.indexOf("function Field("));
    for (const k of ["category:", "description:", "amount: amt", "incurredOn,", "reference:", "paymentMethod:", "notes:", "isRecurring,", "receiptPath:", "receiptName:", "receiptMime:"]) expect(form).toContain(k);
    expect(form).toContain("await update({");
    expect(form).toContain("FileUploader");
    expect(form).toContain('title="Drop The Receipt Here"');
    expect(form).toContain('accept="image/*,application/pdf"');
    expect(form).toContain(">\n                Remove\n");
  });
  test("the server saves the receipt mime and removes a replaced receipt file; Manager only", () => {
    expect(update).toContain("requireManager(context.userId)");
    expect(update).toContain("patch.receipt_mime = data.receiptMime ?? null");
    expect(update).toContain('storage.from("receipts").remove([before.receipt_path])');
    expect(update).toContain('"receipt_path"');
  });
  test("rows show a receipt thumbnail or link, and no em dash", () => {
    expect(panel).toContain('data-testid="expense-receipt-link"');
    expect(panel).toContain("isImageReceipt(r.receipt_mime, r.receipt_name)");
    const ledger = panel.slice(panel.indexOf("function Ledger("), panel.indexOf("function gapPeriod("));
    expect(ledger).not.toContain(">—<");
  });
  test("saving refreshes the ledger, the P&L and Owner P&L", () => {
    expect(EXPENSES_CHANGED_EVENT).toBe("expenses-changed");
    expect(panel).toContain("notifyExpensesChanged(expense.id)");
    expect(panel).toContain("window.addEventListener(EXPENSES_CHANGED_EVENT, onChange)");
    expect(panel).toContain("[load, from, to, tick, enabled]");
    expect(ledgerUi).toContain("window.addEventListener(EXPENSES_CHANGED_EVENT");
    expect(pnl).toContain("expensesTick]");
  });
  test("no native selects in the expense form", () => {
    expect(panel).not.toMatch(/<select[\s>]/);
  });
});
