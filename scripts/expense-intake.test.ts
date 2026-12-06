// Expense Management (t871u) on synthetic data. Run: bun test scripts/expense-intake.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  draftErrors, draftPosition, duplicateWindow, emptyDraftFields, intakeFileError, isDuplicateFile, looksLikeDuplicate,
  sha256Hex, suggestAmount, suggestDate, suggestFromText, suggestInvoice,
} from "../src/lib/expense-intake";
import { readExpenseDuplicates } from "../src/lib/accounting-expenses.functions";
import { keyBelongsToControl } from "../src/components/admin/accounting/ReceiptViewer";
import { positionLabel } from "../src/components/admin/accounting/ExpenseDetailsModal";
import { VEHICLES } from "./fixtures/accounting-synthetic";

const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const add = read("components/admin/accounting/AddExpenseModal.tsx");
const details = read("components/admin/accounting/ExpenseDetailsModal.tsx");
const viewer = read("components/admin/accounting/ReceiptViewer.tsx");
const reimb = read("components/admin/accounting/ReimbursementDetails.tsx");
const ledger = read("components/admin/accounting/ExpenseLedger.tsx");
const fns = read("lib/accounting-expenses.functions.ts");
const vehicles = VEHICLES.map((v) => ({ id: v.id, vin: v.vin, license_plate: v.plate, unit_number: v.unit }));

describe("reading a receipt (suggestions only)", () => {
  const page = "DISCOUNT TIRE\nInvoice # INV-4138\nDate: 11/15/2026\nVehicle: 2021 Toyota Camry VIN 4T1B11HK5MU392223\nSubtotal $290.00\nTOTAL $312.00";
  test("existing VIN, plate and car number matching is kept", () => {
    const s = suggestFromText("scan.pdf", page, vehicles);
    expect(s.vehicle).toEqual({ kind: "auto", vehicleId: VEHICLES[0]!.id, basis: "vin" });
    expect(suggestFromText("CZO6DA brakes.jpg", "", vehicles).vehicle).toMatchObject({ kind: "auto", vehicleId: VEHICLES[0]!.id, basis: "plate" });
    expect(suggestFromText("car 102 wash.jpg", "", vehicles).vehicle).toMatchObject({ kind: "auto", vehicleId: VEHICLES[1]!.id, basis: "unit" });
    expect(suggestFromText("receipt.jpg", "", vehicles).vehicle.kind).toBe("unmatched");
  });
  test("amount, date and invoice", () => {
    expect(suggestAmount(page)).toBe(312);
    expect(suggestAmount("Subtotal $50.00")).toBeNull();
    expect(suggestAmount("Amount Due: $1,204.50\nTotal 12.00")).toBe(1204.5);
    expect(suggestDate(page)).toBe("2026-11-15");
    expect(suggestDate("Paid Nov 3, 2026")).toBe("2026-11-03");
    expect(suggestDate("2026-02-30 then 2026-03-01")).toBe("2026-03-01");
    expect(suggestInvoice(page)).toBe("INV-4138");
    expect(suggestFromText("invoice-CZO6DA.pdf", "", vehicles).invoice).toBeNull();
  });
  test("suggestions never fill the form by themselves", () => {
    expect(add).toContain("fields: emptyDraftFields(today)");
    expect(add).not.toMatch(/fields:\s*\{[^}]*suggestion/);
    const fields = read("components/admin/accounting/ExpenseFields.tsx");
    expect(fields).toContain("onClick={() => onUse(c.patch)}");
    expect(fields).toContain("Check Each Value Before Saving.");
  });
});

describe("files and duplicates", () => {
  test("file checks", () => {
    expect(intakeFileError({ name: "a.pdf", size: 10, type: "application/pdf" })).toBeNull();
    expect(intakeFileError({ name: "a.jpg", size: 10, type: "image/jpeg" })).toBeNull();
    expect(intakeFileError({ name: "a.zip", size: 10, type: "application/zip" })).toBe("Photo Or PDF Only");
    expect(intakeFileError({ name: "a.pdf", size: 11 * 1024 * 1024, type: "application/pdf" })).toBe("Over 10 MB");
    expect(intakeFileError({ name: "a.pdf", size: 0, type: "application/pdf" })).toBe("Empty File");
  });
  test("the same bytes twice in one batch are rejected", async () => {
    const a = await sha256Hex(new TextEncoder().encode("receipt one").buffer as ArrayBuffer);
    const b = await sha256Hex(new TextEncoder().encode("receipt one").buffer as ArrayBuffer);
    const c = await sha256Hex(new TextEncoder().encode("receipt two").buffer as ArrayBuffer);
    expect(a).toBe(b);
    expect(a).toHaveLength(64);
    expect(isDuplicateFile([{ sha256: a }], b)).toBe(true);
    expect(isDuplicateFile([{ sha256: a }], c)).toBe(false);
    expect(isDuplicateFile([{ sha256: null }], null)).toBe(false);
    expect(add).toContain("isDuplicateFile(draftsRef.current, sha)");
  });
  test("possible duplicate: same car, same amount, within 3 days", () => {
    const row = { id: "x", incurred_on: "2026-11-15", amount: 312, description: "Tires", vehicle_id: "v1" };
    expect(looksLikeDuplicate({ vehicleId: "v1", amount: "312.00", incurredOn: "2026-11-17" }, row)).toBe(true);
    expect(looksLikeDuplicate({ vehicleId: "v1", amount: "312.00", incurredOn: "2026-11-19" }, row)).toBe(false);
    expect(looksLikeDuplicate({ vehicleId: "v2", amount: "312.00", incurredOn: "2026-11-15" }, row)).toBe(false);
    expect(looksLikeDuplicate({ vehicleId: "v1", amount: "312.01", incurredOn: "2026-11-15" }, row)).toBe(false);
    expect(duplicateWindow("2026-11-15")).toEqual({ from: "2026-11-12", through: "2026-11-18" });
  });
  test("duplicate check is a read: Manager first, select only, 5 rows", async () => {
    const calls: string[] = [];
    const chain: any = new Proxy({}, { get: (_t, k: string) => (k === "then" ? (ok: any) => ok({ data: [{ id: "e1", incurred_on: "2026-11-15", amount: "312.00", description: "Tires", vehicle_id: "00000000-0000-4000-8000-000000000001" }, { id: "e2", incurred_on: "2026-11-01", amount: "312.00", description: "Old", vehicle_id: "00000000-0000-4000-8000-000000000001" }], error: null }) : (...args: unknown[]) => { calls.push(`${k}(${JSON.stringify(args)})`); return chain; }) });
    const rows = await readExpenseDuplicates({ from: (t: string) => { calls.push(`from(${t})`); return chain; } }, { vehicleId: "00000000-0000-4000-8000-000000000001", amount: 312, incurredOn: "2026-11-16" });
    expect(rows.map((r) => r.id)).toEqual(["e1"]); // e2 is outside 3 days and is filtered again after the read
    expect(rows[0]!.amount).toBe(312);
    expect(calls[0]).toBe("from(vehicle_expenses)");
    expect(calls.join(" ")).toContain("limit([5])");
    expect(calls.join(" ")).not.toMatch(/insert|update|upsert|delete|rpc/);
    const dupFn = fns.slice(fns.indexOf("export const findExpenseDuplicates"), fns.indexOf("export async function readExpenseDuplicates"));
    expect(dupFn).toContain("await requireManager(context.userId)");
    expect(add).toContain("Press Save Again To Save Anyway.");
  });
});

describe("drafts", () => {
  test("a receipt is optional; required fields block Save", () => {
    const f = emptyDraftFields("2026-11-30");
    expect(Object.keys(draftErrors(f)).sort()).toEqual(["amount", "description", "vehicleId"]);
    expect(draftErrors({ ...f, vehicleId: "v", amount: "12.50", description: "Wash" })).toEqual({});
    expect(draftErrors({ ...f, vehicleId: "v", amount: "-1", description: "Wash" }).amount).toBe("Enter An Amount");
    expect(add).toContain("Continue Without Receipt");
  });
  test("split review: each file is its own expense, saved one at a time", () => {
    expect(draftPosition(1, 3)).toBe("Receipt 2 Of 3");
    expect(add).toContain("Each File Becomes Its Own Expense.");
    expect(add).toContain('onClick={() => void saveCurrent()}');
    expect(add).not.toMatch(/saveAll|Promise\.all\(\s*drafts/);
  });
  test("upload happens on Save into the private bucket and is removed if the save fails", () => {
    const save = add.slice(add.indexOf("async function saveCurrent"), add.indexOf("const viewerFiles"));
    expect(save.indexOf("storage.from(EXPENSE_RECEIPT_BUCKET).upload")).toBeLessThan(save.indexOf("await save({"));
    expect(save).toContain("if (path) void supabase.storage.from(EXPENSE_RECEIPT_BUCKET).remove([path]);");
    expect(add).not.toContain("getPublicUrl");
    expect(details).not.toContain("getPublicUrl");
  });
});

describe("Expense Details", () => {
  test("position label and Previous / Next across server pages by index", () => {
    expect(positionLabel(0, 41)).toBe("1 Of 41 Expenses");
    expect(positionLabel(1233, 2400)).toBe("1,234 Of 2,400 Expenses");
    expect(details).toContain("ledgerRequest(params, { index: at })");
    expect(fns).toContain("index: z.number().int().min(0)");
  });
  test("arrow keys skip fields and viewer controls", () => {
    const el = (match: boolean) => ({ isContentEditable: false, closest: () => (match ? {} : null) });
    expect(keyBelongsToControl(el(true) as never)).toBe(true);
    expect(keyBelongsToControl(el(false) as never)).toBe(false);
    expect(keyBelongsToControl(null)).toBe(false);
    expect(viewer).toContain("[data-viewer-control]");
    expect(details).toContain("if (keyBelongsToControl(e.target)) return;");
    expect(details).toContain("useArrowNav(!editing, prev, next)");
  });
  test("viewer: zoom, fullscreen, download, PDF pages, file navigation", () => {
    for (const id of ["viewer-zoom-in", "viewer-zoom-out", "viewer-fullscreen", "viewer-download", "viewer-prev-page", "viewer-next-page", "viewer-prev-file", "viewer-next-file"]) expect(viewer).toContain(`data-testid="${id}"`);
    expect(viewer).toContain('import("pdfjs-dist/legacy/build/pdf.mjs")');
  });
  test("No Receipt Attached offers Add Receipt; Edit saves through updateExpense", () => {
    expect(details).toContain("No Receipt Attached");
    expect(details).toContain("Add Receipt");
    expect(details).toContain("await update({");
    expect(details).toContain("Edit Expense");
    expect(details).not.toContain("deleteExpense");
  });
  test("ledger rows open details; inline buttons stop the row click", () => {
    expect(ledger).toContain("if (r.editable !== false) onOpen(offset + (serverIndex < 0 ? i : serverIndex), r)");
    expect(ledger).toContain("e.stopPropagation(); onEdit(r, offset + i);");
    expect(ledger).toMatch(/e\.stopPropagation\(\);[^\n]*Delete|onDelete|remove\(r\)/);
  });
  test("reimbursements use the same modal and count in the expense ledger (D3)", () => {
    expect(reimb).toContain("<NavHeader");
    expect(reimb).toContain("<ReceiptViewer");
    expect(reimb).toContain("useArrowNav(true, prev, next)");
    expect(fns).toContain("renter_reimbursements");
    expect(fns).toContain("reimbursements: paidBack.rows");
  });
  test("short labels", () => {
    for (const label of ["Add Expense", "Add Receipt", "Edit Expense", "Save", "Cancel", "Previous", "Next"]) expect(add + details).toContain(label);
    expect(viewer).toContain('aria-label="Download"');
    expect(add + details + viewer + reimb).not.toContain("\u2014");
  });
});

describe("existing bulk receipt filing survives", () => {
  test("Add Expense still opens BulkReceiptUpload (documents only, VIN / plate / car number)", () => {
    expect(add).toContain("<BulkReceiptUpload vehicles={vehicles as never} />");
    expect(add).toContain("File Receipts Only");
  });
});
