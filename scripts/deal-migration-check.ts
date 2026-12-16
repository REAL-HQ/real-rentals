// Dry-run check: put each proposed deal on the Dec 15 2026 snapshot as active, take away what it replaces, and read the answer.
import snap from "./fixtures/deal-live-snapshot-2026-12-15.json";
import { ledgerPaymentFromRow, ledgerRentalFromRow } from "@/lib/rental-ledger";
import { resolveRentalSchedule } from "@/lib/deal-resolver";
import { dealDate } from "@/lib/deal-schedule";
import type { MigrationResult } from "@/lib/deal-migration";

const S: any = snap;
export function checkAgainstSnapshot(r: MigrationResult, today = "2026-12-15") {
  const out: string[] = [];
  const rentals = new Set(r.deals.filter((d) => !/^(waiver|cap):/.test(d.key)).map((d) => d.deal.rentalId));
  for (const rentalId of rentals) {
    const row = S.rentals.find((x: any) => x.id === rentalId);
    if (!row) continue;
    const mine = r.deals.filter((d) => d.deal.rentalId === rentalId && !/^(waiver|cap):/.test(d.key));
    const replaced = new Set(mine.flatMap((d) => d.key.startsWith("skip:") ? [d.key.slice(5)] : []));
    const payments = S.payments.filter((p: any) => p.rental_id === rentalId && ![...replaced].some((id) => String(p.id).startsWith(id.slice(0, 8))))
      .map((p: any) => ({ ...p, notes: String(p.notes ?? "").replace(/\[(payment-deal|late-fee-deal)[^\]]*\]/g, "") }));
    const deals = mine.map((d) => ({ ...d.deal, status: "active" as const }));
    const withDeal = resolveRentalSchedule({ today, rental: ledgerRentalFromRow(row), payments: payments.map(ledgerPaymentFromRow), deals, from: today, through: "2026-12-31" });
    const base = resolveRentalSchedule({ today, rental: ledgerRentalFromRow(row), payments: S.payments.filter((p: any) => p.rental_id === rentalId).map(ledgerPaymentFromRow), deals: [], from: today, through: "2026-12-31" });
    const say = (s: typeof withDeal) => "Owes now $" + s.ledger.owedNow.toFixed(2) + (s.ledger.nextDue ? ", Next Due $" + s.ledger.nextDue.amount.toFixed(2) + " on " + dealDate(s.ledger.nextDue.date) : ", nothing next due");
    out.push(rentalId.slice(0, 8) + ": today the site reads " + say(base) + ". As active deals with the old notes taken away it reads " + say(withDeal) + (say(base) === say(withDeal) ? " (same)." : " (different, review)."));
  }
  return out;
}
