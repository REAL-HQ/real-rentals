/**
 * A payments row stored as `pending` reads "Pending" (not "Processing") everywhere the
 * payment status label shows: admin Payments, the driver portal payment history and
 * receipts, and Renewals Due. The yellow tone for pending is unchanged.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { historyStatusLabel } from "../src/lib/portal-payment-history";
import { lastPaymentStatusLabel } from "../src/lib/renewals-due";
import { formatStatusLabel } from "../src/lib/ui-display-labels";
import { paymentStatusTone } from "../src/components/admin/ui";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("pending payment status label", () => {
  test("admin Payments maps pending to Pending and never Processing", () => {
    const panel = read("src/components/admin/PaymentsPanel.tsx");
    expect(panel).toContain('pending: "Pending",');
    expect(panel).not.toContain('pending: "Processing",');
  });

  test("driver receipts map pending to Pending", () => {
    const receipts = read("src/lib/driver-receipts.ts");
    expect(receipts).toContain('pending: "Pending",');
    expect(receipts).not.toContain('pending: "Processing",');
  });

  test("driver portal payment history says Pending", () => {
    expect(historyStatusLabel("pending")).toBe("Pending");
  });

  test("Renewals Due says Pending, including after the display formatter", () => {
    expect(lastPaymentStatusLabel("pending")).toBe("Pending");
    expect(formatStatusLabel(lastPaymentStatusLabel("pending"))).toBe("Pending");
  });

  test("portal and statement payment lists already say Pending", () => {
    expect(formatStatusLabel("pending")).toBe("Pending");
  });

  test("pending keeps its yellow tone", () => {
    expect(paymentStatusTone("pending")).toBe(paymentStatusTone("Pending"));
    expect(paymentStatusTone("pending")).toBe("amber");
  });

  test("no payment status label map still says Processing for pending", () => {
    for (const f of [
      "src/components/admin/PaymentsPanel.tsx",
      "src/lib/portal-payment-history.ts",
      "src/lib/renewals-due.ts",
      "src/lib/driver-receipts.ts",
    ]) expect(read(f)).not.toMatch(/pending:\s*"Processing"/);
  });
});
