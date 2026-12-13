// Server only. The Exhibit A bank details for the Loan Agreement's SENT copy.
// They are never in client code, the template view, the preview or this repo.
// Set LOAN_WIRE_DETAILS on the server to JSON like {"bank":"","routing":"","account":""}.
import { layoutSafeValue } from "@/lib/agreement-layout";
import { WIRE_PLACEHOLDER_ROW } from "@/lib/loan-agreement";

export const WIRE_NOT_SET = "Wire details are not set up on the server yet, so the Loan Agreement can't be sent. Add LOAN_WIRE_DETAILS first.";

export type WireDetails = { bank: string; routing: string; account: string };

export function readWireDetails(raw: string | undefined = process.env.LOAN_WIRE_DETAILS): WireDetails | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<WireDetails>;
    const bank = String(j.bank ?? "").trim(), routing = String(j.routing ?? "").replace(/\s/g, ""), account = String(j.account ?? "").replace(/\s/g, "");
    if (!bank || !/^\d{9}$/.test(routing) || !/^\d{4,17}$/.test(account)) return null;
    return { bank, routing, account };
  } catch {
    return null;
  }
}

/** Swap the placeholder row for the real bank rows. Throws when they are not set, so a sent copy never goes out without them. */
export function applyWireDetails(body: string, wire: WireDetails | null = readWireDetails()): string {
  if (!wire) throw new Error(WIRE_NOT_SET);
  if (!body.includes(WIRE_PLACEHOLDER_ROW)) throw new Error("The wire details row is missing from the Loan Agreement");
  const rows = ["| Bank Name | " + layoutSafeValue(wire.bank), "| Wire Routing Number | " + wire.routing, "| Account Number | " + wire.account].join("\n");
  return body.replace(WIRE_PLACEHOLDER_ROW, () => rows);
}
