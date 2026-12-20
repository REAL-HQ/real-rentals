// Create a custom Stripe Payment Link for a renter's open balance, and
// reconcile the paid Checkout / PaymentIntent against those rows. Single
// source of truth for explicit payment_row_ids metadata and for the
// oldest-open-balance fallback. Never voids a Stripe invoice: covered
// invoices are marked paid_out_of_band so auto-retry cannot double-charge.
import { easternDateOf } from "@/lib/rent-reminders";
import { stripeChargePaymentMethod } from "@/lib/stripe-payment-method";
import { stripeId } from "@/lib/stripe-unmatched";
import {
  CUSTOM_LINK_REASON,
  allocateOldestOpen,
  invoiceIdsOn,
  invoicesCoveredBy,
  owedOn,
  rentOwedOn,
  packMetadataIds,
  paymentRowIdsOf,
  selectedTotal,
  settlesOpenBalance,
  stripeInvoiceIdsOf,
  type BalanceRow,
  type RowAllocation,
} from "@/lib/custom-payment-link";
import { withCheckoutChargeMetadata, withOffSessionCardSave } from "@/lib/stripe-charge-metadata";

type Admin = any;
type StripeLike = any;

const ROW_COLS = "id, rental_id, driver_id, vehicle_id, type, reason, notes, status, amount, balance_due, late_fees, due_date, paid_date, stripe_invoice_id, stripe_payment_intent_id, stripe_charge_id, stripe_customer_id";
const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));

function must<T extends { error: any }>(res: T): T {
  if (res?.error && res.error.code !== "23505") throw new Error(res.error.message);
  return res;
}

async function rows<T = any>(q: any): Promise<T[]> {
  const res = must(await q);
  return Array.isArray(res.data) ? res.data : res.data ? [res.data] : [];
}

export type OpenBalanceRow = BalanceRow & { driver_id?: string | null; vehicle_id?: string | null };

export async function listOpenBalanceRows(admin: Admin, rentalId: string): Promise<OpenBalanceRow[]> {
  const found = await rows<OpenBalanceRow>(admin.from("payments").select(ROW_COLS).eq("rental_id", rentalId).in("status", [...["upcoming", "current", "overdue", "past_due", "late", "failed", "unpaid", "pending"]]));
  return found.filter((r) => owedOn(r) > 0.004);
}

export type CreateCustomLinkInput = {
  rentalId: string;
  paymentRowIds: string[];
  amount?: number | null;
  stripeInvoiceIds?: string[] | null;
  environment?: "live" | "sandbox";
};

export type CreateCustomLinkResult =
  | { ok: true; url: string; linkId: string; amount: number; paymentRowIds: string[]; stripeInvoiceIds: string[]; reused: boolean }
  | { ok: false; error: string };

export async function createCustomPaymentLink(
  admin: Admin,
  stripe: StripeLike,
  input: CreateCustomLinkInput,
): Promise<CreateCustomLinkResult> {
  const rentalId = String(input.rentalId ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(rentalId)) return { ok: false, error: "rental_id must be a UUID." };
  const ids = [...new Set((input.paymentRowIds ?? []).map((id) => String(id).trim().toLowerCase()).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
  if (!ids.length) return { ok: false, error: "Select at least one open payment row." };

  const rentalRes = await admin.from("rentals").select("id, application_id, vehicle_id, status, stripe_customer_id, next_payment_due, start_date").eq("id", rentalId).maybeSingle();
  if (rentalRes?.error) throw new Error(rentalRes.error.message);
  const rental = rentalRes?.data;
  if (!rental) return { ok: false, error: "Rental not found." };

  const open = await listOpenBalanceRows(admin, rentalId);
  const selected = open.filter((r) => ids.includes(String(r.id).toLowerCase()));
  if (selected.length !== ids.length) return { ok: false, error: "Every selected row must be an open charge on this rental." };

  const owed = selectedTotal(selected);
  const amount = input.amount == null || input.amount === ("" as any) ? owed : r2(Number(input.amount));
  if (!(amount >= 0.5)) return { ok: false, error: "Amount must be at least $0.50." };
  if (amount - owed > 0.009) return { ok: false, error: "Amount cannot exceed the selected rows' open balance." };

  const invoiceIds = [...new Set([...(input.stripeInvoiceIds ?? []), ...invoiceIdsOn(selected)].map((id) => String(id).trim()).filter((id) => /^in_[A-Za-z0-9]+$/.test(id)))];
  const { chargeMetadataForRental } = await import("@/lib/stripe-charge-metadata.server");
  const forDate = selected.map((r) => String(r.due_date ?? "").slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()[0] ?? null;
  const charge = await chargeMetadataForRental(admin, rentalId, CUSTOM_LINK_REASON, forDate);
  const extra = {
    ...packMetadataIds(ids, "payment_row_ids"),
    ...packMetadataIds(invoiceIds, "stripe_invoice_id"),
    amount_cents: String(Math.round(amount * 100)),
  };
  const metadata = {
    ...charge,
    ...extra,
    ...(rental.stripe_customer_id ? { stripe_customer_id: String(rental.stripe_customer_id) } : {}),
  };

  const price = await stripe.prices.create({
    currency: "usd",
    unit_amount: Math.round(amount * 100),
    product_data: { name: "Real Rentals Balance" },
  });
  // withOffSessionCardSave sets setup_future_usage off_session and customer_creation always.
  const params = withOffSessionCardSave(withCheckoutChargeMetadata({
    line_items: [{ price: price.id, quantity: 1 }],
    metadata,
    payment_intent_data: { metadata },
  }, metadata, { kind: "rental" }));
  const link = await stripe.paymentLinks.create(params);

  try {
    await admin.from("rental_payment_links").insert({
      rental_id: rentalId,
      provider_kind: "payment_link",
      stripe_id: link.id,
      url: link.url,
      amount_cents: Math.round(amount * 100),
      purpose: "other",
      state: "active",
    });
  } catch {
    // Registry is extra; the Stripe link still works and the webhook reads metadata.
  }

  return { ok: true, url: link.url, linkId: link.id, amount, paymentRowIds: ids, stripeInvoiceIds: invoiceIds, reused: false };
}

export type ReconcileOutcome =
  | { handled: false; why: string }
  | { handled: true; alreadyRecorded: boolean; paidRowIds: string[]; leftoverRowId: string | null; invoicesMarked: string[] };

type PayIdentity = {
  paymentIntentId: string;
  amount: number;
  paidDay: string;
  paidAt: number | null;
  chargeId: string | null;
  customerId: string | null;
  receiptUrl: string | null;
  paymentMethod: string | null;
  rentalId: string | null;
  paymentRowIds: string[];
  stripeInvoiceIds: string[];
  reason: string | null;
};

function identityFrom(objs: { session?: any; paymentIntent?: any; charge?: any; paymentLink?: any }, piId: string): PayIdentity | null {
  const { session, paymentIntent: pi, charge, paymentLink } = objs;
  const amountCents = Number(charge?.amount_captured ?? pi?.amount_received ?? session?.amount_total ?? pi?.amount ?? 0);
  if (!(amountCents > 0)) return null;
  const paidAt = Number(charge?.created ?? pi?.created ?? session?.created) || null;
  const rentalId = [pi, session, charge, paymentLink].map((o) => {
    const m = o?.metadata ?? {};
    const id = String(m.rental_id ?? m.rentalId ?? "").trim();
    return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
  }).find(Boolean) ?? null;
  return {
    paymentIntentId: piId,
    amount: r2(amountCents / 100),
    paidDay: paidAt ? easternDateOf(paidAt) : easternDateOf(Math.floor(Date.now() / 1000)),
    paidAt,
    chargeId: stripeId(charge?.id) ?? stripeId(pi?.latest_charge),
    customerId: stripeId(pi?.customer) ?? stripeId(session?.customer) ?? stripeId(charge?.customer),
    receiptUrl: typeof charge?.receipt_url === "string" ? charge.receipt_url : null,
    paymentMethod: stripeChargePaymentMethod(charge),
    rentalId,
    paymentRowIds: paymentRowIdsOf(pi, session, charge, paymentLink),
    stripeInvoiceIds: stripeInvoiceIdsOf(pi, session, charge, paymentLink),
    reason: String(pi?.metadata?.reason ?? session?.metadata?.reason ?? paymentLink?.metadata?.reason ?? charge?.metadata?.reason ?? "").trim() || null,
  };
}

async function loadObjects(stripe: StripeLike, piId: string, given: { session?: any; charge?: any; paymentIntent?: any }) {
  const paymentIntent = given.paymentIntent?.id === piId && given.paymentIntent?.status
    ? given.paymentIntent
    : await stripe.paymentIntents.retrieve(piId);
  let session = given.session ?? null;
  if (!session && stripe.checkout?.sessions?.list) {
    const list = await stripe.checkout.sessions.list({ payment_intent: piId, limit: 1 });
    session = list?.data?.[0] ?? null;
  }
  let charge = given.charge ?? null;
  const latest = stripeId(paymentIntent?.latest_charge);
  if (!charge && latest && stripe.charges?.retrieve) {
    charge = typeof paymentIntent.latest_charge === "object" ? paymentIntent.latest_charge : await stripe.charges.retrieve(latest);
  }
  let paymentLink = null;
  const plinkId = stripeId(session?.payment_link);
  if (plinkId && stripe.paymentLinks?.retrieve) {
    try { paymentLink = await stripe.paymentLinks.retrieve(plinkId); } catch { paymentLink = null; }
  }
  return { paymentIntent, session, charge, paymentLink };
}

async function alreadyApplied(admin: Admin, piId: string): Promise<any[]> {
  const byPi = await rows(admin.from("payments").select(ROW_COLS).eq("stripe_payment_intent_id", piId).limit(20));
  if (byPi.length) return byPi;
  const byNote = await rows(admin.from("payments").select(ROW_COLS).ilike("notes", `%${piId}%`).limit(20));
  return byNote;
}

async function markInvoiceOutOfBand(stripe: StripeLike, invoiceId: string): Promise<"marked" | "already_paid" | "skipped"> {
  if (!stripe?.invoices?.pay) return "skipped";
  try {
    if (stripe.invoices.retrieve) {
      const inv = await stripe.invoices.retrieve(invoiceId);
      const st = String(inv?.status ?? "").toLowerCase();
      if (st === "paid" || st === "void") return "already_paid";
    }
    await stripe.invoices.pay(invoiceId, { paid_out_of_band: true });
    return "marked";
  } catch (err: any) {
    const msg = String(err?.message ?? err ?? "");
    if (/already paid|paid out of band|invoice is already paid|void/i.test(msg)) return "already_paid";
    console.error("[custom-payment-link] mark invoice paid out of band failed", invoiceId, msg);
    return "skipped";
  }
}

async function refreshRentalAfterSettle(admin: Admin, rentalId: string, paidDay: string) {
  try {
    const rental = (await admin.from("rentals").select("id, next_payment_due, payment_status, weekly_rate").eq("id", rentalId).maybeSingle())?.data;
    if (!rental) return;
    const open = await listOpenBalanceRows(admin, rentalId);
    const stillOwing = open.some((p) => String(p.type ?? "") !== "deposit" && owedOn(p) > 0.004 && String(p.due_date ?? "") < paidDay);
    const patch: Record<string, unknown> = {};
    if (!stillOwing && ["past_due", "overdue", "failed", "late"].includes(String(rental.payment_status ?? ""))) patch.payment_status = "current";
    const paidRent = await rows(admin.from("payments").select("due_date, type, status").eq("rental_id", rentalId).eq("type", "rent").eq("status", "paid"));
    const lastWeek = paidRent.map((p: any) => String(p.due_date ?? "").slice(0, 10)).filter((d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop();
    if (lastWeek) {
      const next = new Date(Date.parse(`${lastWeek}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
      const cur = rental.next_payment_due ? String(rental.next_payment_due).slice(0, 10) : null;
      if (!cur || cur < next) patch.next_payment_due = next;
    }
    if (Object.keys(patch).length) await admin.from("rentals").update(patch).eq("id", rentalId);
  } catch (err) {
    console.error("[custom-payment-link] rental refresh failed", err);
  }
}

const SETTLED_DEAL_ROW = new Set(["paid", "void", "voided", "refunded", "cancelled", "canceled", "waived", "entered_in_error"]);

async function settleDealIfAny(admin: Admin, rentalId: string) {
  try {
    const deals = await admin.from("rental_deals").select("id, status").eq("rental_id", rentalId).in("status", ["approved", "active", "open", "pending"]);
    if (deals?.error || !deals?.data?.length) return;
    const open = await listOpenBalanceRows(admin, rentalId);
    const stillOwing = open.some((r) => owedOn(r) > 0.004 && ["rent", "late_fee", "fee"].includes(String(r.type ?? "")));
    let lines: { deal_id?: string; target_payment_id?: string | null }[] = [];
    try {
      const found = await admin.from("rental_deal_lines").select("deal_id, target_payment_id").eq("rental_id", rentalId);
      if (!found?.error && Array.isArray(found.data)) lines = found.data;
    } catch {
      lines = [];
    }
    const targetIds = [...new Set(lines.map((l) => String(l.target_payment_id ?? "").trim()).filter(Boolean))];
    const targets = targetIds.length
      ? await rows(admin.from("payments").select("id, status").in("id", targetIds))
      : [];
    const targetById = new Map(targets.map((r: { id: string; status?: string | null }) => [String(r.id), String(r.status ?? "")]));
    for (const d of deals.data as { id: string }[]) {
      const dealTargets = lines.filter((l) => String(l.deal_id) === String(d.id) && l.target_payment_id).map((l) => String(l.target_payment_id));
      const covered = dealTargets.length
        ? dealTargets.every((id) => SETTLED_DEAL_ROW.has(String(targetById.get(id) ?? "").toLowerCase()))
        : !stillOwing;
      if (covered) await admin.from("rental_deals").update({ status: "settled" }).eq("id", d.id);
    }
  } catch {
    // Deal tables may be absent.
  }
}

/**
 * Apply a succeeded PaymentIntent to open rows. Explicit payment_row_ids win.
 * Without them, a known renter's rent / late-fee / fee payment is applied
 * oldest-open-balance-first. Tolls are left unless the payment is tagged toll
 * or the rows were selected. Replay-safe: the same PaymentIntent never
 * double-marks or writes a second collected row.
 */
export async function reconcileCustomPayment(
  admin: Admin,
  stripe: StripeLike,
  input: { paymentIntentId: string | null; session?: any; charge?: any; paymentIntent?: any; rentalId?: string | null; rowType?: string | null },
): Promise<ReconcileOutcome> {
  const piId = input.paymentIntentId;
  if (!piId) return { handled: false, why: "no_intent" };

  const objs = await loadObjects(stripe, piId, input);
  if (objs.paymentIntent?.status && objs.paymentIntent.status !== "succeeded") return { handled: false, why: "not_paid" };
  if (input.session && input.session.payment_status && input.session.payment_status !== "paid") return { handled: false, why: "not_paid" };

  const id = identityFrom(objs, piId);
  if (!id) return { handled: false, why: "no_amount" };
  if (input.rentalId && !id.rentalId) id.rentalId = input.rentalId;

  const prior = await alreadyApplied(admin, piId);
  const explicit = id.paymentRowIds.length > 0;
  if (!explicit && !id.rentalId) return { handled: false, why: "no_rental" };

  let rentalId = id.rentalId;
  if (!rentalId && explicit) {
    const named = await rows(admin.from("payments").select("rental_id").in("id", id.paymentRowIds).limit(20));
    rentalId = named[0]?.rental_id ?? null;
  }
  if (!rentalId) return { handled: false, why: "no_rental" };

  const rental = (await admin.from("rentals").select("id, application_id, vehicle_id, stripe_customer_id, next_payment_due, payment_status, weekly_rate, status").eq("id", rentalId).maybeSingle())?.data;
  if (!rental) return { handled: false, why: "no_rental" };

  if (prior.length) {
    const invoices = await finishInvoices(admin, stripe, rentalId, id, prior);
    await refreshRentalAfterSettle(admin, rentalId, id.paidDay);
    await settleDealIfAny(admin, rentalId);
    return { handled: true, alreadyRecorded: true, paidRowIds: prior.map((r) => r.id), leftoverRowId: null, invoicesMarked: invoices };
  }

  const open = await listOpenBalanceRows(admin, rentalId);
  const includeTolls = String(id.reason ?? "").toLowerCase() === "toll" || String(input.rowType ?? "") === "toll";
  if (!explicit) {
    const rowType = String(input.rowType ?? "");
    if (!settlesOpenBalance(id.reason, rowType || "rent")) return { handled: false, why: "not_balance" };
    try {
      const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
      const { activeDailyPlan } = await import("@/lib/rent-standing");
      if (activeDailyPlan((await loadDailyRentPlans(admin)).get(rentalId) ?? null, id.paidDay)) return { handled: false, why: "daily_plan" };
    } catch { /* no daily plan read: weekly fallback still runs */ }
    if (!open.some((r) => owedOn(r) > 0.004 && (includeTolls || String(r.type ?? "") !== "toll"))) return { handled: false, why: "no_open_rows" };
    // Established rent Payment Links keep the insert-and-void path, including
    // a multi-week rent payment that leaves unwaived late fees on a week
    // (Damon, Nov 22 2026). Reconcile a rent-like payment only when it also
    // covers late fees: a separate late-fee / fee row, or one charge that
    // equals the open balance and is more than the rent principal
    // (Damon, Dec 19 2026: $350 rent + $300 late fees).
    const reason = String(id.reason ?? "").trim().toLowerCase();
    const rentLike = !reason || reason === "rent" || ["daily_50", "daily_rent", "weekly_rent", "pickup_balance"].includes(reason);
    const separateFees = open.some((r) => ["late_fee", "fee", "damage", "other"].includes(String(r.type ?? "")));
    const feesOnRent = open.some((r) => String(r.type ?? "rent") === "rent" && num(r.late_fees) > 0.004);
    const openBalance = open.filter((r) => String(r.type ?? "") !== "toll").reduce((s, r) => s + owedOn(r), 0);
    const rentPrincipal = open.filter((r) => String(r.type ?? "rent") === "rent").reduce((s, r) => s + rentOwedOn(r), 0);
    const coversCombinedBalance = feesOnRent && Math.abs(id.amount - openBalance) <= 0.02 && id.amount > rentPrincipal + 0.009;
    if (rentLike && !separateFees && !coversCombinedBalance) return { handled: false, why: "rent_link" };
  }

  const selected = explicit ? open.filter((r) => id.paymentRowIds.includes(String(r.id).toLowerCase())) : open;
  if (explicit && !selected.length) {
    // Rows already paid (possibly by this intent on a previous partial write): finish invoices.
    const named = await rows(admin.from("payments").select(ROW_COLS).in("id", id.paymentRowIds));
    if (named.some((r) => String(r.notes ?? "").includes(piId) || r.stripe_payment_intent_id === piId || String(r.status) === "paid")) {
      const invoices = await finishInvoices(admin, stripe, rentalId, id, named);
      await settleDealIfAny(admin, rentalId);
      return { handled: true, alreadyRecorded: true, paidRowIds: named.map((r) => r.id), leftoverRowId: null, invoicesMarked: invoices };
    }
    return { handled: false, why: "rows_not_open" };
  }

  const alloc = allocateOldestOpen({
    amount: id.amount,
    rows: selected,
    selectedIds: explicit ? id.paymentRowIds : null,
    includeTolls: explicit || includeTolls,
  });
  if (!alloc.allocations.length) return { handled: false, why: "nothing_to_apply" };

  // A rent-only partial that leaves late fees (Schrita $350 on a $400 row) keeps
  // the existing one-off path: one paid rent row, open row stays owing the fees.
  // Explicit metadata, full settlement, or a payment that also covers late-fee
  // / fee rows uses this path so no standalone fee is written.
  const touchesFees = alloc.allocations.some((a) => a.type !== "rent" || a.lateFeeApplied > 0.004);
  const allFull = alloc.allocations.every((a) => a.paidInFull);
  if (!explicit && !touchesFees && !allFull) return { handled: false, why: "partial_rent" };

  const paidRowIds: string[] = [];
  let piPlaced = false;
  const via = `PaymentIntent ${piId}`;

  for (const a of alloc.allocations) {
    const row = selected.find((r) => r.id === a.rowId);
    if (!row) continue;
    if (a.paidInFull) {
      const putPi = !piPlaced;
      const note = `${String(row.notes ?? "").trim()} Paid ${id.paidDay} by $${id.amount.toFixed(2)} Stripe payment (${via}); $${a.applied.toFixed(2)} applied to this row.`.trim().slice(0, 2000);
      const patch: Record<string, unknown> = {
        status: "paid",
        balance_due: 0,
        paid_date: id.paidDay,
        failure_reason: null,
        notified_status: "paid",
        notes: note,
        payment_method: id.paymentMethod ?? "link",
        stripe_charge_id: id.chargeId,
        stripe_customer_id: id.customerId ?? rental.stripe_customer_id ?? null,
        stripe_paid_at: id.paidAt ? new Date(id.paidAt * 1000).toISOString() : null,
        stripe_receipt_url: id.receiptUrl,
      };
      if (putPi) patch.stripe_payment_intent_id = piId;
      const u = await admin.from("payments").update(patch).eq("id", row.id).eq("status", row.status).select("id");
      if (u?.error && u.error.code !== "23505") throw new Error(u.error.message);
      if (u?.data?.length) {
        paidRowIds.push(row.id);
        if (putPi) piPlaced = true;
      }
      // Keep late_fees on the paid rent row. net_collected includes those fees,
      // so a second late_fee slice would count the same dollars twice.
    } else {
      const left = r2(a.owedBefore - a.applied);
      const note = `${String(row.notes ?? "").trim()} $${a.applied.toFixed(2)} paid ${id.paidDay} by ${via}; $${left.toFixed(2)} still owed.`.trim().slice(0, 2000);
      const patch: Record<string, unknown> = { balance_due: left, notes: note };
      if (a.lateFeeApplied > 0.004 && String(row.type ?? "") === "rent") {
        patch.late_fees = r2(Math.max(0, num(row.late_fees) - a.lateFeeApplied));
      }
      await admin.from("payments").update(patch).eq("id", row.id).eq("status", row.status);
      await insertCollectedSlice(admin, rental, id, {
        type: a.type === "rent" && a.lateFeeApplied > 0.004 && a.rentApplied <= 0.004 ? "late_fee" : a.type,
        amount: a.applied,
        dueDate: a.dueDate,
        reason: a.type === "rent" ? "Rent" : a.type,
        putPi: !piPlaced,
        note: `Partial payment ${id.paidDay} of ${via} applied to row ${row.id}.`,
      });
      if (!piPlaced) piPlaced = true;
      paidRowIds.push(row.id);
    }
  }

  let leftoverRowId: string | null = null;
  if (alloc.leftover > 0.004) {
    leftoverRowId = await insertCollectedSlice(admin, rental, id, {
      type: "fee",
      amount: alloc.leftover,
      dueDate: id.paidDay,
      reason: "Overpayment",
      putPi: !piPlaced,
      note: `Overpayment ${id.paidDay} from ${via} after open rent, late fees and fees were paid.`,
    });
  } else if (!piPlaced) {
    // Every settled row already had a different intent; still record this charge once.
    leftoverRowId = await insertCollectedSlice(admin, rental, id, {
      type: "rent",
      amount: id.amount,
      dueDate: alloc.allocations[0]?.dueDate ?? id.paidDay,
      reason: "Stripe payment",
      putPi: true,
      note: `Recorded ${via} after selected rows were settled.`,
    });
  }

  const invoices = await finishInvoices(admin, stripe, rentalId, id, [], alloc.allocations);
  await refreshRentalAfterSettle(admin, rentalId, id.paidDay);
  await settleDealIfAny(admin, rentalId);
  return { handled: true, alreadyRecorded: false, paidRowIds, leftoverRowId, invoicesMarked: invoices };
}

async function insertCollectedSlice(
  admin: Admin,
  rental: any,
  id: PayIdentity,
  slice: { type: string; amount: number; dueDate: string | null; reason: string; putPi: boolean; note: string },
): Promise<string | null> {
  if (!(slice.amount > 0.004)) return null;
  const ins = await admin.from("payments").insert({
    rental_id: rental.id,
    driver_id: rental.application_id ?? null,
    vehicle_id: rental.vehicle_id ?? null,
    type: slice.type,
    reason: slice.reason.slice(0, 200),
    amount: slice.amount,
    balance_due: 0,
    late_fees: 0,
    status: "paid",
    due_date: slice.dueDate ?? id.paidDay,
    paid_date: id.paidDay,
    payment_method: id.paymentMethod ?? "link",
    stripe_payment_intent_id: slice.putPi ? id.paymentIntentId : null,
    stripe_charge_id: id.chargeId,
    stripe_customer_id: id.customerId ?? rental.stripe_customer_id ?? null,
    stripe_paid_at: id.paidAt ? new Date(id.paidAt * 1000).toISOString() : null,
    stripe_receipt_url: id.receiptUrl,
    notified_status: "paid",
    notes: slice.note.slice(0, 2000),
  }).select("id");
  if (ins?.error && ins.error.code !== "23505") throw new Error(ins.error.message);
  return ins?.data?.[0]?.id ?? null;
}

async function finishInvoices(
  admin: Admin,
  stripe: StripeLike,
  rentalId: string,
  id: PayIdentity,
  prior: any[],
  allocations: RowAllocation[] = [],
): Promise<string[]> {
  let allocs = allocations;
  if (!allocs.length) {
    const namedIds = id.paymentRowIds.length ? id.paymentRowIds : prior.map((r) => r.id);
    const named = namedIds.length ? await rows(admin.from("payments").select(ROW_COLS).eq("rental_id", rentalId).in("id", namedIds)) : prior;
    allocs = named.map((r) => ({
      rowId: r.id,
      type: String(r.type ?? "rent"),
      dueDate: r.due_date ? String(r.due_date).slice(0, 10) : null,
      owedBefore: 0,
      rentOwedBefore: String(r.type ?? "") === "rent" ? num(r.amount) : 0,
      applied: num(r.amount),
      paidInFull: String(r.status) === "paid",
      rentApplied: String(r.type ?? "") === "rent" ? num(r.amount) : 0,
      lateFeeApplied: 0,
      invoiceId: r.stripe_invoice_id ?? null,
    }));
  }
  const extra = id.stripeInvoiceIds;
  const ids = invoicesCoveredBy(allocs, extra);
  // Explicit metadata may name invoices even when allocation was reconstructed on replay.
  for (const inv of extra) if (!ids.includes(inv)) ids.push(inv);
  const marked: string[] = [];
  for (const invoiceId of ids) {
    const result = await markInvoiceOutOfBand(stripe, invoiceId);
    if (result === "marked" || result === "already_paid") marked.push(invoiceId);
  }
  return marked;
}

/**
 * After the legacy one-off path records a rent payment, mark any subscription
 * invoice whose week rent is now covered as paid out of band. Never voids.
 */
export async function markCoveredSubscriptionInvoices(admin: Admin, stripe: StripeLike, rentalId: string): Promise<string[]> {
  const pays = await rows(admin.from("payments").select(ROW_COLS).eq("rental_id", rentalId));
  const marked: string[] = [];
  for (const row of pays) {
    const invoiceId = String(row.stripe_invoice_id ?? "");
    if (!/^in_[A-Za-z0-9]+$/.test(invoiceId)) continue;
    const type = String(row.type ?? "");
    const status = String(row.status ?? "");
    const rentCovered = type === "rent" && (status === "paid" || (owedOn(row) > 0.004 && owedOn(row) <= num(row.late_fees) + 0.005));
    const otherCovered = type !== "rent" && status === "paid";
    if (!rentCovered && !otherCovered) continue;
    const result = await markInvoiceOutOfBand(stripe, invoiceId);
    if (result === "marked" || result === "already_paid") marked.push(invoiceId);
  }
  return marked;
}

/** True when this PaymentIntent should be reconciled here instead of the legacy insert path. */
export function shouldReconcileCustom(meta: Record<string, unknown> | null | undefined): boolean {
  if (!meta) return false;
  if (paymentRowIdsOf({ metadata: meta }).length) return true;
  const reason = String(meta.reason ?? "").trim().toLowerCase();
  return reason === CUSTOM_LINK_REASON;
}
