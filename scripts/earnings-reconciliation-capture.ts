/**
 * Earnings reconciliation: READ-ONLY capture of the live inputs the Earnings page reads.
 * It only lists and selects (database SELECTs, Stripe list calls through the read-only facade);
 * it writes nothing to the database, Stripe or any setting, and sends no message. The output goes
 * to a file outside the project (it holds renter names and payment data, so it is never committed).
 *
 *   bun scripts/earnings-reconciliation-capture.ts [/tmp/earnings-live/raw.json]
 *
 * scripts/earnings-reconciliation-live.ts then builds every figure from that file with the same
 * pure functions the page uses, and prints the reconciliation table.
 */
import { writeFileSync } from "node:fs";

const out = process.argv[2] ?? "/tmp/earnings-live/raw.json";
const ED40NC_PLATE = "ED40NC";

async function main() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { loadOwnerPnlDirectory } = await import("@/lib/owner-pnl.server");
  const { readLivePartnerChargesTimed } = await import("@/lib/partner-statement-read.server");
  const { readLiveOwnerPnlFeeLines } = await import("@/lib/owner-pnl-fees-read.server");
  const { loadFixedPnlBasis } = await import("@/lib/fixed-costs.server");
  const { loadLedgerRows } = await import("@/lib/ledger-rows.server");
  const { readExpensePage } = await import("@/lib/accounting-expenses.functions");
  const { resolvePnlRange } = await import("@/lib/owner-pnl-range");
  const { etYmd } = await import("@/lib/owner-pnl");
  const { ledgerToday, weekStartOf } = await import("@/lib/rental-ledger");

  const now = new Date();
  const today = etYmd(now)!;
  const all = resolvePnlRange({ preset: "all_time", now })!;
  const window = { gte: all.allTime.gte, lt: all.allTime.lt };
  const [directory, charges, fees, fixed] = await Promise.all([
    loadOwnerPnlDirectory(supabaseAdmin as never),
    readLivePartnerChargesTimed(window, 120_000),
    readLiveOwnerPnlFeeLines(window, 120_000),
    loadFixedPnlBasis(),
  ]);
  if (!directory) throw new Error("directory incomplete");
  if (!charges.ok) throw new Error(`charges: ${charges.reason}`);
  if (!fees.ok) throw new Error("fees unavailable");
  const ledgerDay = ledgerToday();
  const ledger = await loadLedgerRows(supabaseAdmin, { paidFrom: weekStartOf(ledgerDay), paidThrough: ledgerDay });
  const car = (directory.vehicles ?? []).find((v) => String(v.licensePlate ?? "").trim().toUpperCase() === ED40NC_PLATE);
  const year = today.slice(0, 4);
  const month = today.slice(0, 7);
  const prev = new Date(Date.UTC(Number(year), Number(today.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
  const prevEnd = new Date(Date.UTC(Number(prev.slice(0, 4)), Number(prev.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const tollWindows: { from: string | null; through: string | null }[] = [
    { from: `${month}-01`, through: today },
    { from: `${prev}-01`, through: prevEnd },
    { from: `${year}-01-01`, through: today },
    { from: null, through: null },
    { from: null, through: today },
    { from: "2025-01-01", through: today },
  ];
  const tolls: Record<string, { tollsCents: number | null; tollsByMonth: Record<string, number> | null }> = {};
  for (const w of tollWindows) {
    for (const vehicleId of [null, car?.id ?? null]) {
      if (vehicleId === null && Object.keys(tolls).includes(`${w.from}|${w.through}|`)) continue;
      const page = await readExpensePage(supabaseAdmin as never, { from: w.from, through: w.through, vehicleId, page: 1, pageSize: 1 } as never, {});
      tolls[`${w.from}|${w.through}|${vehicleId ?? ""}`] = { tollsCents: page.tollsCents, tollsByMonth: page.tollsByMonth };
    }
  }
  writeFileSync(out, JSON.stringify({
    capturedAt: now.toISOString(), today, ledgerDay, carId: car?.id ?? null,
    directory, charges: charges.charges, feeTxns: fees.txns, fixed,
    ledger: { rentalRows: ledger.rentalRows, payments: ledger.payments, plans: ledger.plans },
    tolls,
  }, (_key, value) => (value instanceof Map ? { __map: [...value.entries()] } : value)));
  console.log(`captured ${out}: today ${today}, ${charges.charges.length} charges, ${fees.txns.length} fee lines, ${directory.payments.length} payments, ${directory.expenses.length} expenses, car ${car?.id ?? "none"}`);
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
