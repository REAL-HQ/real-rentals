// Record a payment of an agreed payment deal (payment-deal.ts) from a Payment Link whose
// PaymentIntent carries metadata.rentalId (FLEET's $850 link for Schrita, Dec 16 2026:
// $350 overdue rent + $350 weekly rent for Dec 16 + $150 late fees).
//
// Without this the intent path inserted one paid "other" row for $850 and left the Dec 9
// row ($500) open, so she would still show as owing after paying.
//
// What it writes, once per PaymentIntent (design chosen by Dolmar's side, Dec 15 2026):
//   1. The deal row (814f5d5e, Dec 9: $350 rent + $150 late fees) is marked paid, keeping its
//      amount and late_fees, so late fee revenue still shows as late fees. net_collected is
//      its share ($500).
//   2. One paid rent row for the deal week (Dec 16), amount = the deal week's share ($350).
//   The PaymentIntent id is unique per row in payments, so it goes on the new week row only,
//   the same way the multi-row collection path keeps the intent off all but one row. Both
//   rows carry the intent id and their split amount in their notes.
//   3. next_payment_due moves to the week after the deal date when it is earlier.
// The open Stripe invoice on the deal row is not touched; staff get a notice, once, to mark
// it paid outside Stripe (paid_out_of_band).
//
// Every step is idempotent and checked on each event, so a replay after a partial failure
// finishes the remaining steps and a replay after success writes nothing.
import { parsePaymentDeal } from "@/lib/payment-deal";
import { easternDateOf } from "@/lib/rent-reminders";

type Admin = any;

const OPEN = ["upcoming", "current", "overdue", "past_due", "late", "failed", "unpaid", "pending"];
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));
const r2 = (n: number) => Math.round(n * 100) / 100;
const addDays = (d: string, n: number) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const NOTICE_TITLE = "Open Stripe Invoice After Rent Paid";

export type DealSettleOutcome =
  | { handled: false; why: string }
  | { handled: true; alreadyRecorded: boolean; paidRowId: string | null; closedRowId: string | null };

export async function settlePaymentDealIntent(admin: Admin, pi: any, day: string): Promise<DealSettleOutcome> {
  const rentalId = typeof pi?.metadata?.rentalId === "string" ? pi.metadata.rentalId : null;
  if (!rentalId || !pi?.id) return { handled: false, why: "no_rental" };
  const amount = r2(num(pi.amount_received ?? pi.amount) / 100);
  if (!(amount > 0)) return { handled: false, why: "no_amount" };
  const piId = String(pi.id);

  // Rows already carrying this intent (the new deal-week row, or a stray row).
  const existing = await admin.from("payments").select("id, reason, notes, rental_id").eq("stripe_payment_intent_id", piId).limit(5);
  if (existing.error) throw new Error(existing.error.message);
  const existingRows = (existing.data ?? []) as any[];
  const weekRowByPi = existingRows.find((r) => r.reason === "Payment Deal") ?? null;
  if (existingRows.length && !weekRowByPi) return { handled: false, why: "recorded_elsewhere" };

  const { data: rentRows, error } = await admin.from("payments")
    .select("id, due_date, amount, balance_due, late_fees, notes, status, stripe_invoice_id, type, paid_date")
    .eq("rental_id", rentalId).eq("type", "rent");
  if (error) throw new Error(error.message);
  const tagged = ((rentRows ?? []) as any[]).map((r) => ({ r, deal: parsePaymentDeal(r.notes) })).filter((x) => x.deal && x.deal.total != null);
  // An open deal row whose total is this payment, or (on a replay) the deal row this intent already paid.
  const hit = tagged.find((x) => Math.abs(num(x.deal!.total) - amount) < 0.005 && (OPEN.includes(String(x.r.status)) || String(x.r.notes ?? "").includes(piId)));
  if (!hit) return weekRowByPi ? { handled: true, alreadyRecorded: true, paidRowId: weekRowByPi.id, closedRowId: null } : { handled: false, why: "no_deal" };
  const deal = hit.deal!;
  const row = hit.r;
  const paidDay = row.paid_date && String(row.notes ?? "").includes(piId) ? String(row.paid_date).slice(0, 10) : pi.created ? easternDateOf(Number(pi.created)) : day;

  const dealShare = r2(num(row.amount) + num(row.late_fees));
  const weekShare = r2(amount - dealShare);
  if (!(dealShare > 0) || weekShare < -0.004) return { handled: false, why: "split_mismatch" };
  const splitNote = "Split of Stripe PaymentIntent " + piId + ": $" + dealShare.toFixed(2) + " on this row";

  // Step 1: mark the deal row paid (never void), once.
  let dealPaidNow = false;
  if (String(row.status) !== "paid" || !String(row.notes ?? "").includes(piId)) {
    const note = (String(row.notes ?? "").trim() + " Paid " + paidDay + " by the $" + amount.toFixed(2) + " payment deal. " + splitNote + " ($" + num(row.amount).toFixed(2) + " rent + $" + num(row.late_fees).toFixed(2) + " late fees), $" + weekShare.toFixed(2) + " on the week due " + deal.due + ".").slice(0, 2000);
    const u = await admin.from("payments").update({ status: "paid", paid_date: paidDay, balance_due: 0, net_collected: dealShare, payment_method: "link", failure_reason: null, notes: note })
      .eq("id", row.id).eq("status", row.status).select("id");
    if (u.error) throw new Error(u.error.message);
    dealPaidNow = !!u.data?.length;
  }

  // Step 2: the paid row for the deal week, once.
  let paidRowId: string | null = weekRowByPi?.id ?? null;
  if (!paidRowId) {
    const byNote = await admin.from("payments").select("id").eq("rental_id", rentalId).eq("reason", "Payment Deal").ilike("notes", "%" + piId + "%").limit(1);
    paidRowId = byNote.data?.[0]?.id ?? null;
  }
  if (!paidRowId && weekShare > 0.004) {
    const { data: rental } = await admin.from("rentals").select("application_id, vehicle_id, stripe_customer_id").eq("id", rentalId).maybeSingle();
    const charge = typeof pi.latest_charge === "string" ? pi.latest_charge : pi.latest_charge?.id ?? null;
    const ins = await admin.from("payments").insert({
      rental_id: rentalId,
      driver_id: rental?.application_id ?? null,
      vehicle_id: rental?.vehicle_id ?? null,
      type: "rent",
      reason: "Payment Deal",
      amount: weekShare,
      balance_due: 0,
      late_fees: 0,
      status: "paid",
      due_date: deal.due,
      paid_date: paidDay,
      net_collected: weekShare,
      payment_method: "link",
      stripe_payment_intent_id: piId,
      stripe_charge_id: charge,
      stripe_customer_id: typeof pi.customer === "string" ? pi.customer : pi.customer?.id ?? rental?.stripe_customer_id ?? null,
      notified_status: "paid",
      notes: "Payment deal, week due " + deal.due + ", paid " + paidDay + ". " + splitNote.replace("on this row", "on row " + row.id) + ", $" + weekShare.toFixed(2) + " on this row. The $" + amount.toFixed(2) + " payment covers the balance moved to " + deal.due + " plus this week.",
    }).select("id");
    if (ins.error && ins.error.code !== "23505") throw new Error(ins.error.message);
    paidRowId = ins.data?.[0]?.id ?? null;
    if (!paidRowId) {
      const again = await admin.from("payments").select("id").eq("stripe_payment_intent_id", piId).limit(1);
      paidRowId = again.data?.[0]?.id ?? null;
    }
  }

  // Step 3: staff notice about the open invoice, once per invoice.
  if (row.stripe_invoice_id) {
    const prior = await admin.from("notifications").select("id").eq("title", NOTICE_TITLE).ilike("body", "%" + row.stripe_invoice_id + "%").ilike("body", "%" + piId + "%").limit(1);
    if (!prior.data?.length) {
      await admin.from("notifications").insert({
        driver_id: null, title: NOTICE_TITLE, kind: "payment", read: false,
        body: "The payment deal of $" + amount.toFixed(2) + " was paid (PaymentIntent " + piId + "), but invoice " + row.stripe_invoice_id + " may still be open and Stripe may retry it. Mark it paid out of band in Stripe (paid_out_of_band; do not void it).",
      }).then(() => {}, () => {});
    }
  }

  // Step 4: next_payment_due to the week after the deal date.
  const { data: rental } = await admin.from("rentals").select("next_payment_due, payment_status").eq("id", rentalId).maybeSingle();
  if (rental) {
    const next = addDays(deal.due, 7);
    const patch: Record<string, unknown> = {};
    const cur = rental.next_payment_due ? String(rental.next_payment_due).slice(0, 10) : null;
    if (!cur || cur < next) patch.next_payment_due = next;
    if (["past_due", "overdue", "failed", "late"].includes(String(rental.payment_status ?? ""))) patch.payment_status = "current";
    if (Object.keys(patch).length) {
      const ru = await admin.from("rentals").update(patch).eq("id", rentalId);
      if (ru.error) throw new Error(ru.error.message);
    }
  }
  return { handled: true, alreadyRecorded: !dealPaidNow && !!weekRowByPi, paidRowId, closedRowId: row.id };
}
