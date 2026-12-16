// The Stripe plan for a deal (DESIGN.md section 4): what Stripe must change so it charges what the deal
// record says. Pure: it only lists actions. Nothing runs until the owner approves (deal-stripe.server.ts).
//   waive_days on a billing date   pause collection (void) and resume the day after Through
//   prorate, custom charge, split  one registered payment link per charge, for the amount after credits
//   pass_through, late fee add/set one registered payment link for the amount after credits
//   move_due on an open invoice    void that invoice; the moved charge gets its own link
//   rate_change                    subscription price from the effective date, no proration
//   credit                         lowers the charge it applies to; never a Stripe customer balance credit
//   late fee cap / forgive         nothing in Stripe (late fees live on our rows)
import type { DealItem, DealRecord } from "@/lib/deal-schedule";
import { dealDateLabel } from "@/lib/deal-form";

export type StripeActionKind = "pause_collection" | "payment_link" | "void_invoice" | "price_update";

export type StripeAction = {
  kind: StripeActionKind;
  lineId: string;
  /** "deal:{dealId}:{kind}:{lineId}", plus the date for a line with several charges. */
  idempotencyKey: string;
  /** Staff-facing, plain words. */
  label: string;
  amountCents?: number;
  /** The charge date (payment link), resume date (pause) or effective date (price). */
  date?: string;
  invoiceId?: string;
  purpose?: "rent" | "deal" | "toll";
};

export type StripePlan = { actions: StripeAction[]; warnings: string[] };

const usd = (c: number) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);

export function planStripeActions(input: {
  deal: DealRecord;
  /** The resolver's items with the deal applied (credits already taken off). */
  items: readonly DealItem[] | readonly { key: string; date: string; amount: number; kind: string; lineIds?: string[]; dealIds?: string[] }[];
  /** Items the deal took to $0. */
  removed: readonly { date: string; kind: string; label: string }[];
  subscriptionId: string | null;
  /** Open Stripe invoice per payments row, for a moved charge. */
  invoiceByPayment?: ReadonlyMap<string, string>;
}): StripePlan {
  const { deal } = input;
  const actions: StripeAction[] = [];
  const warnings: string[] = [];
  const key = (kind: StripeActionKind, lineId: string, extra = "") => "deal:" + deal.id + ":" + kind + ":" + lineId + (extra ? ":" + extra : "");
  const itemsFor = (lineId: string) => (input.items as any[]).filter((i) => (i.lineIds ?? []).includes(lineId) && String(i.key ?? "").startsWith("deal:"));
  for (const l of deal.lines) {
    switch (l.kind) {
      case "waive_days": {
        const billed = input.removed.some((r) => r.kind === "rent" && r.date >= l.appliesFrom! && r.date <= l.appliesThrough!);
        if (!billed) break;
        if (!input.subscriptionId) { warnings.push("No weekly subscription to pause; the waived rent has no Stripe charge to stop."); break; }
        const resume = addDays(l.appliesThrough!, 1);
        actions.push({ kind: "pause_collection", lineId: l.id, idempotencyKey: key("pause_collection", l.id), date: resume, label: "Pause weekly billing, resume " + dealDateLabel(resume) });
        break;
      }
      case "move_due": {
        const inv = l.targetPaymentId ? input.invoiceByPayment?.get(l.targetPaymentId) : undefined;
        if (inv) actions.push({ kind: "void_invoice", lineId: l.id, idempotencyKey: key("void_invoice", l.id), invoiceId: inv, label: "Void the open invoice for the moved charge" });
        const moved = (input.items as any[]).filter((i) => (i.lineIds ?? []).includes(l.id) && i.amount > 0.004);
        for (const m of moved) {
          const c = Math.round(m.amount * 100);
          actions.push({ kind: "payment_link", lineId: l.id, idempotencyKey: key("payment_link", l.id, m.date), amountCents: c, date: m.date, purpose: "deal", label: "Payment link " + usd(c) + " for " + dealDateLabel(m.date) });
        }
        break;
      }
      case "rate_change": {
        if (!input.subscriptionId) { warnings.push("No weekly subscription; the new rate applies on the site only."); break; }
        actions.push({ kind: "price_update", lineId: l.id, idempotencyKey: key("price_update", l.id), amountCents: l.newWeeklyRateCents ?? 0, date: l.appliesFrom ?? undefined, label: "Weekly price " + usd(l.newWeeklyRateCents ?? 0) + " from " + dealDateLabel(l.appliesFrom) });
        break;
      }
      case "prorate":
      case "custom_charge":
      case "installment":
      case "pass_through":
      case "late_fee_add":
      case "late_fee_set": {
        for (const it of itemsFor(l.id)) {
          const c = Math.round(it.amount * 100);
          if (c <= 0) continue;
          const purpose = l.kind === "pass_through" ? "toll" : it.kind === "rent" ? "rent" : "deal";
          actions.push({ kind: "payment_link", lineId: l.id, idempotencyKey: key("payment_link", l.id, it.date), amountCents: c, date: it.date, purpose, label: "Payment link " + usd(c) + " for " + dealDateLabel(it.date) });
        }
        break;
      }
      default:
        break;
    }
  }
  return { actions, warnings };
}
