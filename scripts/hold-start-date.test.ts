/**
 * Pending Reservation start date: staff-confirmed terms vs the signed agreement.
 * Run: bun test scripts/hold-start-date.test.ts
 */
import { describe, expect, test } from "bun:test";

const { holdStartDate } = await import("../src/lib/pending-reservation.server");

type Row = Record<string, any>;
function db(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      const q: any = {
        select: () => q,
        eq: (c: string, v: any) => { rows = rows.filter((r) => r[c] === v); return q; },
        order: (c: string, o: { ascending: boolean }) => {
          rows.sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1) * (o.ascending ? 1 : -1));
          return q;
        },
        limit: (n: number) => { rows = rows.slice(0, n); return q; },
        then: (res: any, rej: any) => Promise.resolve({ data: rows, error: null }).then(res, rej),
      };
      return q;
    },
  };
}

const APP = "f6e551f8-b485-42e8-b1e2-cd0546214ebd";
const agreement = (start: string, sent: string) => ({
  application_id: APP, status: "signed", signed_at: sent, sent_at: sent, created_at: sent, voided_at: null,
  merge_data: { start_date: start },
});
const terms = (start: string, at: string) => ({ application_id: APP, start_date: start, clicked_at: at });

describe("holdStartDate", () => {
  test("staff terms confirmed after the agreement was sent win", async () => {
    const d = db({
      agreements: [agreement("Dec 30, 2026", "2026-12-29T18:18:57Z")],
      staff_terms_confirmations: [terms("2026-12-29", "2026-12-29T19:00:00Z")],
    });
    expect(await holdStartDate(d, APP, "2026-12-30")).toBe("2026-12-29");
  });

  test("Nicole: staff confirmed Dec 29 before the Dec 30 agreement, contract start still Dec 29", async () => {
    const d = db({
      agreements: [agreement("Dec 30, 2026", "2026-12-29T18:18:57Z")],
      staff_terms_confirmations: [terms("2026-12-29", "2026-12-29T18:14:35Z")],
    });
    expect(await holdStartDate(d, APP, "2026-12-29")).toBe("2026-12-29");
  });

  test("an earlier staff confirmation does not override a later agreement when the contract start moved", async () => {
    const d = db({
      agreements: [agreement("Dec 30, 2026", "2026-12-29T18:18:57Z")],
      staff_terms_confirmations: [terms("2026-12-29", "2026-12-29T18:14:35Z")],
    });
    expect(await holdStartDate(d, APP, "2026-12-30")).toBe("2026-12-30");
  });

  test("no staff confirmation: the signed agreement day is used", async () => {
    const d = db({ agreements: [agreement("Dec 29, 2026", "2026-12-26T19:08:03Z")], staff_terms_confirmations: [] });
    expect(await holdStartDate(d, APP, "2026-12-28")).toBe("2026-12-29");
  });

  test("no agreement: staff terms, then the contract start", async () => {
    expect(await holdStartDate(db({ agreements: [], staff_terms_confirmations: [terms("2026-12-29", "2026-12-29T18:14:35Z")] }), APP, "2026-12-30")).toBe("2026-12-29");
    expect(await holdStartDate(db({ agreements: [], staff_terms_confirmations: [] }), APP, "2026-12-30")).toBe("2026-12-30");
  });
});
