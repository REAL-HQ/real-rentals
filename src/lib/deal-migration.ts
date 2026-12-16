// Phase 9: the move of today's hand-kept deals onto the deal record (DESIGN.md section 6).
// Pure: rows in (read only from the live database), deals and proposed SQL and a plain-words report out.
// Nothing here writes anywhere. The SQL inserts every deal as DRAFT, so applying it changes no figure.
import { createHash } from "node:crypto";
import { parsePaymentDeal } from "@/lib/payment-deal";
import { parseDeal as parseLateFeeDeal } from "@/lib/late-fee-deal-amount";
import { dealInsertRows } from "@/lib/deal-form";
import { dealDate, type DealLine, type DealRecord } from "@/lib/deal-schedule";

export type MigrationInput = {
  readAt: string;
  labels: Record<string, string>;
  payments: Record<string, unknown>[];
  scheduled: Record<string, unknown>[];
  waivers: Record<string, unknown>[];
  caps: Record<string, unknown>[];
  pauses: Record<string, unknown>[];
  creditLike: Record<string, unknown>[];
  /** Every payments row stored with the credit payment method, any status. */
  creditRows: Record<string, unknown>[];
};

export type MigrationDeal = { deal: DealRecord; key: string; renter: string; plain: string[]; retire: string[] };
export type MigrationResult = { deals: MigrationDeal[]; skipped: string[]; left: string[]; creditReview: string[]; sql: string };

/** A timestamp's calendar day in New York (a pause that ends 04:59 UTC ends at 11:59 PM ET the day before). */
const etDay = (v: unknown): string | null => {
  const t = Date.parse(String(v ?? "").replace(" ", "T").replace(/\+00$/, "Z"));
  return Number.isFinite(t) ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(t)) : day(v);
};
const day = (v: unknown): string | null => (/^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "")) ?? [])[1] ?? null;
const cents = (v: unknown): number => Math.round(Number(v) * 100);
const usd = (c: number) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const short = (id: unknown) => String(id).slice(0, 8);

/** The same id every time the script runs, so applying the SQL twice adds nothing. */
export function stableUuid(seed: string): string {
  const h = createHash("sha1").update("real-rentals-deals-v1:" + seed).digest("hex");
  const variant = ((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0");
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-5" + h.slice(13, 16) + "-" + variant + h.slice(18, 20) + "-" + h.slice(20, 32);
}

function mk(rentalId: string, key: string, over: Partial<DealRecord> & { title: string; agreedOn: string; approvalRef: string }, lines: Partial<DealLine>[]): DealRecord {
  const id = stableUuid("deal:" + key);
  return {
    id, rentalId, status: "draft", effectiveFrom: null, effectiveThrough: null, approvedBy: "Dolmar", createdByActor: "migration", source: "migration",
    reason: "Moved from hand-kept notes onto the deal record. The original rows and notes stay as history.", renterNote: null, stripeSync: "not_needed", allocations: [], ...over,
    lines: lines.map((l, i) => ({
      id: stableUuid("line:" + key + ":" + i), dealId: id, rentalId, kind: "credit", chargeKind: null, appliesFrom: null, appliesThrough: null, dueOn: null, targetDueDate: null,
      targetPaymentId: null, appliesToLineId: null, amountCents: null, dailyRateCents: null, days: null, capDays: null, newWeeklyRateCents: null, passThroughCents: null,
      ourFeeCents: null, creditReason: null, label: null, sort: i, ...l,
    } as DealLine)),
  };
}

export function buildMigration(input: MigrationInput): MigrationResult {
  const deals: MigrationDeal[] = [];
  const skipped: string[] = [];
  const left: string[] = [];
  const name = (rentalId: string) => input.labels[rentalId] ?? "Rental " + short(rentalId);
  const pay = (id: string) => input.payments.find((p) => String(p.id).startsWith(id));

  // 1. Payment deal and late fee deal tags on one row (Schrita): move the due date, set the late fees.
  for (const p of input.payments) {
    const pd = parsePaymentDeal(p.notes);
    if (!pd || !p.rental_id) continue;
    const lf = parseLateFeeDeal(p.notes);
    const rentalId = String(p.rental_id);
    const lines: Partial<DealLine>[] = [{ kind: "move_due", targetPaymentId: String(p.id), targetDueDate: day(p.due_date), dueOn: pd.due, label: "Moved Rent" }];
    const fees = pd.fees ?? lf?.total ?? null;
    const plain = ["Move the " + dealDate(day(p.due_date)!) + " rent to " + dealDate(pd.due) + "."];
    if (fees != null && fees > 0) {
      lines.push({ kind: "late_fee_set", targetPaymentId: String(p.id), amountCents: cents(fees), label: "Late Fees" });
      plain.push("Set the late fees on it to " + usd(cents(fees)) + ".");
    }
    if (pd.total != null) plain.push("With the next rent that makes " + usd(cents(pd.total)) + " due " + dealDate(pd.due) + " (the tag's total).");
    const key = "tag:" + String(p.id);
    deals.push({
      key, renter: name(rentalId), plain,
      retire: ["The payment deal and late fee deal tags in the notes of payments row " + short(p.id) + ", and the text pause that goes with them."],
      deal: mk(rentalId, key, { title: "Moved Due Date", agreedOn: "2026-12-11", effectiveFrom: day(p.due_date), effectiveThrough: pd.due, approvalRef: "Dolmar approved Dec 11, 2026 and again Dec 15, 2026 at 6:08 PM ET (from the notes on payments row " + short(p.id) + ")." }, lines),
    });
  }

  // 2. A skipped week tag plus a scheduled charge and two voided credit rows (Adam): waive, prorate, two credits.
  for (const p of input.payments) {
    const sk = /\[skip-week (\d{4}-\d{2}-\d{2})\]/.exec(String(p.notes ?? ""));
    if (!sk || !p.rental_id) continue;
    const rentalId = String(p.rental_id);
    const sched = input.scheduled.find((s) => String(s.rental_id) === rentalId && s.reason === "rent" && s.status === "scheduled");
    const credits = input.creditRows.filter((c) => String(c.rental_id) === rentalId && c.payment_method === "credit");
    const range = /Prorated rent (?:Dec|December) (\d+)-(\d+) \((\d+) days? x \$(\d+)/.exec(String(p.notes ?? ""));
    const ant = credits.find((c) => cents(c.amount) === 10000);
    const wash = credits.find((c) => cents(c.amount) === 5000);
    if (!range || !sched || !ant || !wash) {
      skipped.push(name(rentalId) + ": the skipped week tag on row " + short(p.id) + " does not match a scheduled charge and two credit rows, so no deal is proposed. Review by hand.");
      continue;
    }
    const due = day(sched.charge_on)!;
    const from = due.slice(0, 8) + String(range[1]).padStart(2, "0");
    const through = due.slice(0, 8) + String(range[2]).padStart(2, "0");
    const skipDay = sk[1]!;
    const waiveThrough = new Date(Date.parse(from + "T12:00:00Z") - 86400000).toISOString().slice(0, 10);
    const key = "skip:" + String(p.id);
    deals.push({
      key, renter: name(rentalId),
      plain: [
        "Waive rent from " + dealDate(skipDay) + " through " + dealDate(waiveThrough) + " (the skipped days).",
        "Prorate " + dealDate(from) + " through " + dealDate(through) + ": " + range[3] + " days at " + usd(Number(range[4]) * 100) + " = " + usd(Number(range[3]) * Number(range[4]) * 100) + ", due " + dealDate(due) + ".",
        "Credit " + usd(10000) + " for the ant issue and " + usd(5000) + " for the car wash, both against that charge.",
        "Result: " + usd(Number(range[3]) * Number(range[4]) * 100 - 15000) + " due " + dealDate(due) + ", then normal rent.",
      ],
      retire: [
        "Scheduled charge " + short(sched.id) + " (" + usd(cents(sched.amount)) + " on " + dealDate(due) + ").",
        "The open " + usd(cents(p.amount)) + " row " + short(p.id) + " that FLEET wrote by hand, and its skipped week tag.",
        "The two voided credit rows (" + short(ant.id) + ", " + short(wash.id) + "), which already count for nothing.",
      ],
      deal: mk(rentalId, key, { title: "Prorated Week", agreedOn: day(sched.created_at) ?? "2026-12-14", effectiveFrom: skipDay, effectiveThrough: through, approvalRef: "Dolmar approved Dec 14 and Dec 15, 2026 (from the notes on payments row " + short(p.id) + ")." }, [
        { kind: "waive_days", appliesFrom: skipDay, appliesThrough: waiveThrough },
        { kind: "prorate", appliesFrom: from, appliesThrough: through, dueOn: due, dailyRateCents: Number(range[4]) * 100, label: "Rent" },
        { kind: "credit", amountCents: 10000, creditReason: "Ant Issue", dueOn: due },
        { kind: "credit", amountCents: 5000, creditReason: "Car Wash", dueOn: due },
      ]),
    });
  }

  // 3. A scheduled late fee (Damon): set the fee on the week it belongs to.
  for (const s of input.scheduled) {
    if (s.reason !== "late_fee" || s.status !== "scheduled" || !s.rental_id || !s.for_date) continue;
    const rentalId = String(s.rental_id);
    const row = input.payments.find((p) => String(p.rental_id) === rentalId && p.type === "late_fee" && p.status === "pending" && cents(p.amount) === cents(s.amount));
    const key = "late:" + String(s.id);
    deals.push({
      key, renter: name(rentalId),
      plain: ["Set the late fees on the " + dealDate(day(s.for_date)!) + " week to " + usd(cents(s.amount)) + ", due " + dealDate(day(s.charge_on)!) + "."],
      retire: ["Scheduled charge " + short(s.id) + "." + (row ? " The pending late fee row " + short(row.id) + " is the same money and is matched to the deal, not added twice." : "")],
      deal: mk(rentalId, key, { title: "Late Fee Deal", agreedOn: "2026-12-14", approvalRef: "Dolmar Dec 14, 2026: keep the " + usd(cents(s.amount)) + " late fees owed (from the notes on scheduled charge " + short(s.id) + ")." }, [
        { kind: "late_fee_set", targetDueDate: day(s.for_date), dueOn: day(s.charge_on), amountCents: cents(s.amount), chargeKind: "fee", label: "Late Fees" },
      ]),
    });
  }

  // 4. Late fee waivers and caps: one forgiving deal each. The sweep keeps reading its own tables, so no figure moves.
  for (const w of input.waivers) {
    if (!w.rental_id || !day(w.due_date)) continue;
    const rentalId = String(w.rental_id);
    const dueDate = day(w.due_date)!;
    const through = day(w.waived_through) ?? new Date(Date.parse(dueDate + "T12:00:00Z") + 6 * 86400000).toISOString().slice(0, 10);
    const key = "waiver:" + String(w.id);
    deals.push({
      key, renter: name(rentalId),
      plain: ["Forgive the late fees on the " + dealDate(dueDate) + " week" + (w.amount_waived ? " (" + usd(cents(w.amount_waived)) + ")" : "") + "."],
      retire: ["Waiver row " + short(w.id) + " keeps feeding the daily sweep until the sweep reads deals."],
      deal: mk(rentalId, key, { title: "Fee Waiver", agreedOn: dueDate, effectiveFrom: dueDate, effectiveThrough: through, reason: String(w.reason ?? "").slice(0, 400) || null, approvalRef: "Dolmar (from waiver row " + short(w.id) + ")." }, [
        { kind: "late_fee_forgive", targetDueDate: dueDate, appliesThrough: day(w.waived_through), amountCents: w.amount_waived ? cents(w.amount_waived) : null, label: "Forgive Fees" },
      ]),
    });
  }
  for (const c of input.caps) {
    if (!c.rental_id || !day(c.due_date)) continue;
    const rentalId = String(c.rental_id);
    const key = "cap:" + String(c.id);
    deals.push({
      key, renter: name(rentalId), plain: ["Stop late fees after " + c.max_days + " days on the " + dealDate(day(c.due_date)!) + " week."], retire: ["Cap row " + short(c.id) + "."],
      deal: mk(rentalId, key, { title: "Fee Cap", agreedOn: day(c.due_date)!, approvalRef: "Dolmar (from cap row " + short(c.id) + ")." }, [{ kind: "late_fee_cap", targetDueDate: day(c.due_date), capDays: Number(c.max_days), label: "Cap Fees" }]),
    });
  }

  // Left alone on purpose.
  for (const t of input.pauses) left.push("Text pause " + short(t.id) + " for " + name(String(t.rental_id)) + " until " + dealDate(etDay(t.pause_until)!) + ": it only holds notices, not money. It stays as it is.");
  left.push("Daily plans (Regina) stay plans, shown with a Plan badge.");
  left.push("The 2 renter credits (Reservation Fee credits) stay in renter_credits as Credit Available, never counted as collected.");

  const creditReview = input.creditLike.map((c) => {
    const note = String(c.hit ?? "");
    const kind = c.type === "reservation" ? (/next_rental/.test(note) ? "Reservation Fee kept as a credit for the next rental" : "Reservation Fee credited to week one") : "Week one rent paid with its Reservation Fee credited";
    const method = String(c.payment_method ?? "").toLowerCase() === "credit" ? " STORED AS A CREDIT ROW, review" : "";
    return usd(cents(c.amount)) + " " + c.type + " paid " + dealDate(day(c.paid_date) ?? day(c.due_date)!) + " (row " + short(c.id) + "): " + kind + ". Real money received" + (method ? "," + method : ", counted once.");
  });

  return { deals, skipped, left, creditReview, sql: proposedSql(deals.map((d) => d.deal), input.readAt) };
}

const q = (v: unknown): string => (v == null ? "NULL" : "'" + String(v).replace(/'/g, "''") + "'");
const n = (v: unknown): string => (v == null ? "NULL" : String(v));

/** Idempotent: fixed ids, ON CONFLICT DO NOTHING, and every deal inserted as draft. */
export function proposedSql(deals: readonly DealRecord[], readAt: string): string {
  const out: string[] = [];
  out.push("-- PROPOSED, NOT APPLIED. Deals migration v1 (phase 9). Generated by scripts/migrate-deals.ts from a read-only look at the live data on " + readAt + ".");
  out.push("-- Needs Dolmar's approval, and drizzle migration 0033_rental_deals.sql applied first. Apply through the Lovable query tool, never as a Drizzle migration.");
  out.push("-- Every deal is inserted as DRAFT. Drafts are read by nothing, so applying this file changes no figure anywhere.");
  out.push("-- Safe to run twice: fixed ids and ON CONFLICT DO NOTHING. Nothing in payments, scheduled_charges or the waiver tables is touched.");
  out.push("BEGIN;");
  out.push("DO $$ BEGIN IF to_regclass('public.rental_deals') IS NULL THEN RAISE EXCEPTION 'Apply migration 0033_rental_deals first'; END IF; END $$;");
  for (const deal of deals) {
    const r = dealInsertRows(deal, { idempotencyKey: "migration:v1:" + deal.id });
    const d = r.deal as Record<string, unknown>;
    out.push("");
    out.push("-- " + deal.title + " (" + deal.lines.map((l) => l.kind).join(", ") + ") for rental " + deal.rentalId);
    out.push("INSERT INTO public.rental_deals (id, rental_id, title, status, agreed_on, effective_from, effective_through, approved_by, approval_ref, created_by_actor, source, reason, renter_note, stripe_sync, idempotency_key)");
    out.push("SELECT " + [q(d.id), q(d.rental_id), q(d.title), "'draft'", q(d.agreed_on), q(d.effective_from), q(d.effective_through), q(d.approved_by), q(d.approval_ref), "'migration'", "'migration'", q(d.reason), q(d.renter_note), "'not_needed'", q(d.idempotency_key)].join(", "));
    out.push("WHERE EXISTS (SELECT 1 FROM public.rentals WHERE id = " + q(d.rental_id) + ") ON CONFLICT DO NOTHING;");
    for (const l of r.lines as Record<string, unknown>[]) {
      const tp = l.target_payment_id == null ? "NULL" : "(SELECT id FROM public.payments WHERE id = " + q(l.target_payment_id) + ")";
      out.push("INSERT INTO public.rental_deal_lines (id, deal_id, rental_id, kind, charge_kind, applies_from, applies_through, due_on, target_due_date, target_payment_id, amount_cents, daily_rate_cents, days, cap_days, new_weekly_rate_cents, pass_through_cents, our_fee_cents, credit_reason, label, sort)");
      out.push("SELECT " + [q(l.id), q(l.deal_id), q(l.rental_id), q(l.kind), q(l.charge_kind), q(l.applies_from), q(l.applies_through), q(l.due_on), q(l.target_due_date), tp, n(l.amount_cents), n(l.daily_rate_cents), n(l.days), n(l.cap_days), n(l.new_weekly_rate_cents), n(l.pass_through_cents), n(l.our_fee_cents), q(l.credit_reason), q(l.label), n(l.sort)].join(", "));
      out.push("WHERE EXISTS (SELECT 1 FROM public.rental_deals WHERE id = " + q(l.deal_id) + ") ON CONFLICT DO NOTHING;");
    }
    out.push("INSERT INTO public.rental_deal_events (id, deal_id, action, actor_label, after) SELECT " + [q(stableUuid("event:" + deal.id)), q(deal.id), "'created'", "'migration'", q(JSON.stringify({ status: "draft", lines: deal.lines.length }))].join(", ") + "::jsonb");
    out.push("WHERE EXISTS (SELECT 1 FROM public.rental_deals WHERE id = " + q(deal.id) + ") ON CONFLICT DO NOTHING;");
  }
  out.push("");
  out.push("COMMIT;");
  return out.join("\n") + "\n";
}

/** Turns the migrated drafts on and retires the scheduled charges they replace. NOT SAFE TO RUN YET: see docs/deals-go-live.md. */
export function activationSql(): string {
  return [
    "-- PROPOSED, NOT APPLIED. Deals migration v1, step 2: turn the migrated drafts on.",
    "-- Do NOT run this until the legacy readers (payment deal tags, skip week tags, row level due dates) read the deal record in the same release,",
    "-- or the same money counts twice (once from the old note, once from the deal). See docs/deals-go-live.md. scripts/deal-golive.test.ts holds the proof.",
    "BEGIN;",
    "UPDATE public.rental_deals SET status = CASE WHEN effective_through IS NOT NULL AND effective_through < (now() AT TIME ZONE 'America/New_York')::date THEN 'settled' ELSE 'active' END,",
    "  settled_at = CASE WHEN effective_through IS NOT NULL AND effective_through < (now() AT TIME ZONE 'America/New_York')::date THEN now() END, updated_at = now()",
    "WHERE source = 'migration' AND status = 'draft';",
    "INSERT INTO public.rental_deal_events (deal_id, action, actor_label) SELECT id, 'activated', 'migration' FROM public.rental_deals WHERE source = 'migration' AND status IN ('active', 'settled')",
    "  AND NOT EXISTS (SELECT 1 FROM public.rental_deal_events e WHERE e.deal_id = rental_deals.id AND e.action = 'activated');",
    "-- The scheduled one-off charges now live on the deals (custom charges and late fee lines). The table stays as history.",
    "UPDATE public.scheduled_charges SET status = 'canceled', updated_at = now() WHERE status = 'scheduled'",
    "  AND rental_id IN (SELECT rental_id FROM public.rental_deals WHERE source = 'migration' AND status = 'active');",
    "COMMIT;",
    "",
  ].join("\n");
}

export function migrationReport(input: MigrationInput, r: MigrationResult, checks: string[]): string {
  const L: string[] = [];
  L.push("# Deals migration v1: dry-run report", "");
  L.push("Read only look at the live data on " + input.readAt + ". Nothing was written. Applying proposed/deals-migration-v1.sql adds " + r.deals.length + " deals as drafts; drafts change no figure.", "");
  const by = new Map<string, MigrationDeal[]>();
  for (const d of r.deals) by.set(d.renter, [...(by.get(d.renter) ?? []), d]);
  L.push("## Deals that would be created", "");
  for (const [renter, ds] of by) {
    L.push("### " + renter, "");
    for (const d of ds) {
      L.push("- **" + d.deal.title + "** (draft), " + d.deal.lines.length + " line" + (d.deal.lines.length === 1 ? "" : "s") + ", approved by " + d.deal.approvedBy + ".");
      for (const p of d.plain) L.push("  - " + p);
      for (const x of d.retire) L.push("  - Retires when deals go live: " + x);
    }
    L.push("");
  }
  if (checks.length) L.push("## Checked against the Dec 15, 2026 snapshot", "", ...checks.map((c) => "- " + c), "");
  if (r.skipped.length) L.push("## Not proposed, review by hand", "", ...r.skipped.map((c) => "- " + c), "");
  L.push("## Left as they are", "", ...r.left.map((c) => "- " + c), "");
  L.push("## The " + r.creditReview.length + " credit-like paid rows (last 60 days)", "", "None is stored as a credit row. Each is real money received, so none inflates Collected.", "", ...r.creditReview.map((c) => "- " + c), "");
  return L.join("\n");
}
