// Special late fee deals, as small notes for the Bookings > Active Status column.
//
// Pure and client-safe. Reads the same data the daily sweep and the ledger read, so what the
// Status column says is what the sweep does:
//   Paused Until <date>      an approved payment deal is open (payment_text_pauses): nothing accrues.
//   Waived All               staff waived the whole week (rent_late_fee_waivers, no end date).
//   Waived Through <date>    staff waived the days up to a date that is today or later.
//   Waived $X                days staff waived that have already passed.
//   Capped N Days            fees stop after N days (rent_late_fee_caps, proposed).

import { activeDeal, dealChipLabel } from "@/lib/late-fee-deal-amount";
import { parsePaymentDeal } from "@/lib/payment-deal";
import { buildLedgerWeek, r2, type LedgerCap, type LedgerDeal, type LedgerPolicy, type LedgerWaiver } from "@/lib/late-fee-ledger";

export type LateFeeDealChip = { kind: "paused" | "waived" | "capped" | "deal"; label: string; title: string };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-16" -> "Dec 16, 2026". */
export function dealDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  if (!m) return String(iso ?? "");
  return `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}, ${m[1]}`;
}

function dollars(n: number): string {
  const v = r2(n);
  return Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`;
}

export function lateFeeDealChips(args: {
  today: string;
  /** Due dates of the rent weeks still owed. */
  dueDates: string[];
  policy: LedgerPolicy;
  waivers: LedgerWaiver[];
  deals: LedgerDeal[];
  caps: LedgerCap[];
  /** Open rent rows (notes and recorded late fees) of the weeks still owed, for a deal amount staff agreed. */
  dealRows?: { notes?: unknown; lateFees?: unknown }[];
  /** The agreed payment an active deal record states (deal-schedule.ts dealPaymentSummary). It wins over the legacy tag; the tag is the fallback. */
  dealPayment?: { total: number; fees: number; due: string } | null;
}): LateFeeDealChip[] {
  const dues = [...new Set(args.dueDates.map((d) => String(d).slice(0, 10)).filter(Boolean))].sort();
  if (!dues.length) return [];
  const chips: LateFeeDealChip[] = [];

  // Paused: a deal open today. The latest end date wins when two overlap.
  // A Waiver deal line (deal-late-fees.ts) is a waiver, not a pause: it reads Waived below.
  const open = args.deals.filter((d) => !d.waiver && d.from <= args.today && args.today <= d.through);
  if (open.length) {
    const through = open.map((d) => d.through).sort().at(-1)!;
    chips.push({ kind: "paused", label: `Paused Until ${dealDate(through)}`, title: "An approved payment deal is open, so no new late fees add up until then." });
  }

  // Waived: whole weeks, windows that reach today or later, and days already past.
  const mine = args.waivers.filter((w) => dues.includes(String(w.dueDate).slice(0, 10)));
  const standing = args.deals.some((d) => d.waiver && d.from <= args.today && args.today <= d.through);
  if (standing) {
    chips.push({ kind: "waived", label: "Waived All", title: "A Waiver deal waives every late fee while it is open." });
  } else if (mine.length) {
    const whole = mine.some((w) => w.waivedThrough == null);
    const future = mine.map((w) => (w.waivedThrough ? String(w.waivedThrough).slice(0, 10) : null)).filter((d): d is string => !!d && d >= args.today).sort();
    if (whole) {
      chips.push({ kind: "waived", label: "Waived All", title: "Staff waived all late fees for this week." });
    } else if (future.length) {
      chips.push({ kind: "waived", label: `Waived Through ${dealDate(future.at(-1)!)}`, title: "Staff waived late fees through that day." });
    } else {
      const amount = r2(dues.reduce((t, due) => t + buildLedgerWeek({ policy: args.policy, week: { dueDate: due, asOf: args.today, owing: true }, waivers: args.waivers, deals: args.deals }).waived, 0));
      if (amount > 0) chips.push({ kind: "waived", label: `Waived ${dollars(amount)}`, title: "Staff waived these late fee days." });
    }
  }

  // Capped: the smallest cap on a week still owed.
  const caps = args.caps.filter((c) => dues.includes(String(c.dueDate).slice(0, 10)));
  if (caps.length) {
    const n = Math.min(...caps.map((c) => Math.max(0, Math.floor(Number(c.maxDays)))));
    chips.push({ kind: "capped", label: `Capped ${n} ${n === 1 ? "Day" : "Days"}`, title: "Late fees stop after that many days of fees." });
  }
  // Deal amount: staff agreed a figure for the week (Manage Late Fees > Deal). Shown only while the row still holds it.
  const deals = (args.dealRows ?? []).map((r) => activeDeal(r.notes, r.lateFees)).filter((d): d is NonNullable<typeof d> => !!d);
  // A payment deal (payment-deal.ts) states the whole agreed amount, next week's rent included: that figure is the
  // deal, so the chip, the calendar and Owes tell one story (Schrita, $850, not the $500 on her Dec 9 row).
  const tagged = (args.dealRows ?? []).map((r) => parsePaymentDeal(r.notes)).find((p) => p && p.total != null && p.total > 0) ?? null;
  const payment = args.dealPayment && args.dealPayment.total > 0 ? { total: args.dealPayment.total, fees: args.dealPayment.fees, due: args.dealPayment.due } : tagged;
  if (payment) {
    chips.push({ kind: "deal", label: dealChipLabel({ total: payment.total!, fees: payment.fees ?? 0, date: payment.due }), title: "Staff agreed this amount." });
  } else if (deals.length) {
    const total = Math.round(deals.reduce((t, d) => t + d.total, 0) * 100) / 100;
    chips.push({ kind: "deal", label: dealChipLabel({ ...deals[0]!, total }), title: "Staff agreed this amount for the week." });
  }
  return chips;
}
