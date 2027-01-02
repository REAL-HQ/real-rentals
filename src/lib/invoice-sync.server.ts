// Keep a renter's Stripe invoice in step with the site ledger: late fees on,
// credits off, before collection. Draft invoices take invoice items. Open
// (finalized) invoices cannot take new lines, so late fees go on a separate
// add-on invoice and credits go on as a credit note. Re-runs are idempotent
// through invoice-item / credit-note metadata.
//
// Credits on a Stripe invoice are only the ones that still belong on THAT
// invoice: deal stripe_sync is not not_needed, the credit's Eastern due /
// through date is not before the invoice billing day, and the credit is not
// already paid, allocated, or consumed on a finalized/paid invoice.
//
// Never voids a rent invoice. Never talks to live Stripe from tests: callers
// pass a fake client.

import { easternDateOf } from "@/lib/rent-reminders";
import type { DealLine, DealRecord } from "@/lib/deal-schedule";

type Admin = any;
type StripeLike = any;

const r2 = (n: number) => Math.round(n * 100) / 100;
const cents = (dollars: number) => Math.round(dollars * 100);
const ET = "America/New_York";
const PAID_STATUSES = new Set(["paid", "refunded"]);
const CONSUMED_INVOICE_STATUSES = new Set(["paid", "open", "uncollectible"]);
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export const LATE_FEE_ITEM_REASON = "late_fee_sync";
export const CREDIT_ITEM_REASON = "renter_credit_sync";
export const LATE_FEE_ADDON_REASON = "late_fee_addon";

export type InvoiceSyncResult = {
  invoiceId: string | null;
  status: string | null;
  lateFeeAdded: number;
  creditApplied: number;
  addonInvoiceId: string | null;
  skipped: string | null;
};

function metaOf(obj: any): Record<string, string> {
  const m = obj?.metadata;
  return m && typeof m === "object" ? m : {};
}

async function listItems(stripe: StripeLike, invoiceId: string, customerId: string | null): Promise<any[]> {
  const out: any[] = [];
  if (stripe.invoiceItems?.list) {
    try {
      const listed = await stripe.invoiceItems.list({ invoice: invoiceId, limit: 100 });
      out.push(...((listed?.data ?? []) as any[]));
    } catch {
      /* invoice may not accept item listing */
    }
    if (customerId) {
      try {
        const pending = await stripe.invoiceItems.list({ customer: customerId, pending: true, limit: 100 });
        for (const i of (pending?.data ?? []) as any[]) {
          if (!out.some((x) => x.id === i.id)) out.push(i);
        }
      } catch {
        /* ignore */
      }
    }
  }
  return out;
}

function itemAmountDollars(item: any): number {
  const c = Number(item?.amount ?? 0);
  return Number.isFinite(c) ? r2(c / 100) : 0;
}

/** Metadata reasons that mark a Stripe invoice item or line as a late fee. */
const LATE_FEE_REASONS = new Set([LATE_FEE_ITEM_REASON, LATE_FEE_ADDON_REASON, "late_fee"]);

function addDaysYmd(day: string, days: number): string {
  const t = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(t)) return day;
  return new Date(t + days * 86400000).toISOString().slice(0, 10);
}

/**
 * Is this late-fee item for the rent week due `dueDate`? Items name the week in
 * `due_date`. Older late-fee items (reason "late_fee") name the rent invoice they
 * belong to (`invoice`) and the day the fee is for (`for_date`), which is the day
 * after the due date or later, so a fee assessed across the day boundary still
 * counts for that week.
 */
function lateFeeItemMatchesWeek(m: Record<string, string>, dueDate: string, through: string, invoiceId: string | null, invoiceNumber: string | null): boolean {
  if (m.due_date) return m.due_date === dueDate;
  if (m.invoice || m.invoice_number) {
    return (!!invoiceId && m.invoice === invoiceId) || (!!invoiceNumber && m.invoice_number === invoiceNumber);
  }
  if (m.for_date && YMD.test(m.for_date)) {
    return m.for_date > dueDate && m.for_date <= addDaysYmd(through > dueDate ? through : dueDate, 1);
  }
  return true;
}

function alreadyLateFee(items: readonly any[], rentalId: string, dueDate: string, through: string, invoiceId: string | null = null, invoiceNumber: string | null = null): number {
  let total = 0;
  const seen = new Set<string>();
  for (const i of items) {
    const m = metaOf(i);
    if (!LATE_FEE_REASONS.has(String(m.reason ?? ""))) continue;
    if (m.rental_id && m.rental_id !== rentalId) continue;
    if (!lateFeeItemMatchesWeek(m, dueDate, through, invoiceId, invoiceNumber)) continue;
    if (m.through_date && m.through_date > through) continue;
    // The same item can arrive twice (invoice item list plus invoice lines).
    const key = String(i?.id ?? "");
    const itemKey = String(i?.parent?.invoice_item_details?.invoice_item ?? i?.invoice_item ?? key);
    if (itemKey && seen.has(itemKey)) continue;
    if (itemKey) seen.add(itemKey);
    total = r2(total + Math.max(0, itemAmountDollars(i)));
  }
  return total;
}

/**
 * Late-fee add-on invoices already raised for this rental's rent week (any
 * through date on or after the due date), so a later day's sync never bills the
 * same missed rent's late fee a second time. Void and uncollectible add-ons do
 * not count.
 */
async function existingAddonLateFees(stripe: StripeLike, customerId: string, rentalId: string, dueDate: string): Promise<number | null> {
  if (!stripe.invoices?.list) return 0;
  // A failed lookup returns null (unknown), never 0: treating it as "no add-on yet" raised a
  // second full late-fee invoice on top of an open one. The caller then adds nothing.
  try {
    const listed = await stripe.invoices.list({ customer: customerId, limit: 100 });
    let total = 0;
    for (const inv of (listed?.data ?? []) as any[]) {
      const m = metaOf(inv);
      if (m.reason !== LATE_FEE_ADDON_REASON) continue;
      if (m.rental_id && m.rental_id !== rentalId) continue;
      if (m.due_date && m.due_date !== dueDate) continue;
      if (!m.due_date) continue;
      if (!["draft", "open", "paid"].includes(String(inv.status))) continue;
      total = r2(total + Math.max(0, Number(inv.total ?? inv.amount_due ?? 0) / 100));
    }
    return total;
  } catch (err: any) {
    console.error("[invoice-sync] add-on late fee lookup failed; no late fee added", String(err?.message ?? err ?? ""));
    return null;
  }
}

function alreadyCredit(items: readonly any[], rentalId: string, creditKey: string): number {
  let total = 0;
  for (const i of items) {
    const m = metaOf(i);
    if (m.reason !== CREDIT_ITEM_REASON) continue;
    if (m.rental_id && m.rental_id !== rentalId) continue;
    if (creditKey && m.credit_key && m.credit_key !== creditKey) continue;
    total = r2(total + Math.abs(itemAmountDollars(i)));
  }
  return total;
}

async function findOpenInvoice(stripe: StripeLike, customerId: string, subscriptionId: string | null): Promise<any | null> {
  if (!stripe.invoices?.list) return null;
  const listed = await stripe.invoices.list({
    customer: customerId,
    status: "open",
    limit: 10,
    ...(subscriptionId ? { subscription: subscriptionId } : {}),
  });
  const open = ((listed?.data ?? []) as any[]).filter((i) => String(i.status) === "open");
  if (open.length) return open.sort((a, b) => Number(a.created ?? 0) - Number(b.created ?? 0))[0];
  const drafts = await stripe.invoices.list({
    customer: customerId,
    status: "draft",
    limit: 10,
    ...(subscriptionId ? { subscription: subscriptionId } : {}),
  });
  const draft = ((drafts?.data ?? []) as any[]).filter((i) => String(i.status) === "draft");
  return draft.sort((a, b) => Number(a.created ?? 0) - Number(b.created ?? 0))[0] ?? null;
}

async function addDraftItem(
  stripe: StripeLike,
  invoice: any,
  input: { customerId: string; amountCents: number; description: string; metadata: Record<string, string>; idempotencyKey: string },
): Promise<boolean> {
  if (!stripe.invoiceItems?.create) return false;
  try {
    await stripe.invoiceItems.create(
      {
        customer: input.customerId,
        invoice: invoice.id,
        amount: input.amountCents,
        currency: "usd",
        description: input.description,
        metadata: input.metadata,
      },
      { idempotencyKey: input.idempotencyKey },
    );
    return true;
  } catch (err: any) {
    const msg = String(err?.message ?? err ?? "");
    if (/idempoten/i.test(msg)) return true;
    return false;
  }
}

async function creditOpenInvoice(
  stripe: StripeLike,
  invoice: any,
  amountCents: number,
  metadata: Record<string, string>,
  idempotencyKey: string,
): Promise<boolean> {
  if (!(amountCents > 0)) return false;
  if (stripe.creditNotes?.create) {
    try {
      await stripe.creditNotes.create(
        {
          invoice: invoice.id,
          amount: amountCents,
          reason: "order_change",
          metadata,
        },
        { idempotencyKey },
      );
      return true;
    } catch (err: any) {
      const msg = String(err?.message ?? err ?? "");
      if (/idempoten|already/i.test(msg)) return true;
    }
  }
  return false;
}

async function addonLateFeeInvoice(
  stripe: StripeLike,
  input: { customerId: string; amountCents: number; rentalId: string; dueDate: string; through: string },
): Promise<string | null> {
  if (!stripe.invoices?.create || !(input.amountCents > 0)) return null;
  const key = `late-fee-addon:${input.rentalId}:${input.dueDate}:${input.through}:${input.amountCents}`;
  try {
    if (stripe.invoices.list) {
      const listed = await stripe.invoices.list({ customer: input.customerId, limit: 20 });
      const hit = ((listed?.data ?? []) as any[]).find((inv) => {
        const m = metaOf(inv);
        return m.reason === LATE_FEE_ADDON_REASON && m.rental_id === input.rentalId && m.due_date === input.dueDate && m.through_date === input.through && ["draft", "open", "paid"].includes(String(inv.status));
      });
      if (hit) return String(hit.id);
    }
    const created = await stripe.invoices.create(
      {
        customer: input.customerId,
        collection_method: "charge_automatically",
        auto_advance: true,
        metadata: {
          reason: LATE_FEE_ADDON_REASON,
          rental_id: input.rentalId,
          due_date: input.dueDate,
          through_date: input.through,
        },
      },
      { idempotencyKey: key },
    );
    if (stripe.invoiceItems?.create) {
      await stripe.invoiceItems.create(
        {
          customer: input.customerId,
          invoice: created.id,
          amount: input.amountCents,
          currency: "usd",
          description: `Late Fee Through ${input.through}`,
          metadata: {
            reason: LATE_FEE_ADDON_REASON,
            rental_id: input.rentalId,
            due_date: input.dueDate,
            through_date: input.through,
          },
        },
        { idempotencyKey: key + ":item" },
      );
    }
    if (stripe.invoices.finalizeInvoice && String(created.status ?? "draft") === "draft") {
      await stripe.invoices.finalizeInvoice(created.id);
    }
    return String(created.id);
  } catch (err: any) {
    const msg = String(err?.message ?? err ?? "");
    if (/idempoten/i.test(msg)) return "idempotent";
    console.error("[invoice-sync] late fee add-on invoice failed", msg);
    return null;
  }
}

/**
 * Put `lateFeesOwed` onto the renter's open or draft invoice, and take
 * `creditDollars` off it. Safe to call twice: existing synced items are not
 * added again.
 */
export async function syncInvoiceAdjustments(
  stripe: StripeLike,
  input: {
    customerId: string | null;
    subscriptionId?: string | null;
    rentalId: string;
    dueDate: string;
    throughDate: string;
    lateFeesOwed: number;
    creditDollars?: number;
    creditKey?: string;
    invoice?: any | null;
  },
): Promise<InvoiceSyncResult> {
  const empty: InvoiceSyncResult = { invoiceId: null, status: null, lateFeeAdded: 0, creditApplied: 0, addonInvoiceId: null, skipped: null };
  if (!stripe || !input.customerId) return { ...empty, skipped: "no_stripe_customer" };
  const invoice = input.invoice ?? (await findOpenInvoice(stripe, input.customerId, input.subscriptionId ?? null));
  if (!invoice?.id) return { ...empty, skipped: "no_open_invoice" };
  const status = String(invoice.status ?? "");
  const items = await listItems(stripe, invoice.id, input.customerId);
  // Lines already on the invoice (subscription rent) plus our synced items.
  const invoiceLines = ((invoice.lines?.data ?? []) as any[]);
  const allItems = [...items, ...invoiceLines];

  let lateFeeAdded = 0;
  let creditApplied = 0;
  let addonInvoiceId: string | null = null;
  const wantFees = r2(Math.max(0, input.lateFeesOwed));
  const itemsOnInvoice = alreadyLateFee(allItems, input.rentalId, input.dueDate, input.throughDate, String(invoice.id), invoice.number ? String(invoice.number) : null);
  const addonFees = await existingAddonLateFees(stripe, input.customerId, input.rentalId, input.dueDate);
  const haveFees = r2(itemsOnInvoice + (addonFees ?? 0));
  // Add-on lookup failed: hold. Never bill a late fee we cannot prove is not billed already.
  const feeDelta = addonFees == null ? 0 : r2(Math.max(0, wantFees - haveFees));

  if (feeDelta > 0.004) {
    const metadata = {
      reason: LATE_FEE_ITEM_REASON,
      rental_id: input.rentalId,
      due_date: input.dueDate,
      through_date: input.throughDate,
    };
    const key = `late-fee-sync:${input.rentalId}:${input.dueDate}:${input.throughDate}:${cents(wantFees)}`;
    if (status === "draft") {
      const ok = await addDraftItem(stripe, invoice, {
        customerId: input.customerId,
        amountCents: cents(feeDelta),
        description: `Late Fee Through ${input.throughDate}`,
        metadata,
        idempotencyKey: key,
      });
      if (ok) lateFeeAdded = feeDelta;
    } else if (status === "open") {
      // Finalized invoices cannot take new lines. A separate add-on invoice
      // collects the late fee so a rent-only retry cannot leave it unpaid.
      addonInvoiceId = await addonLateFeeInvoice(stripe, {
        customerId: input.customerId,
        amountCents: cents(feeDelta),
        rentalId: input.rentalId,
        dueDate: input.dueDate,
        through: input.throughDate,
      });
      if (addonInvoiceId) lateFeeAdded = feeDelta;
    }
  }

  const wantCredit = r2(Math.max(0, input.creditDollars ?? 0));
  const creditKey = input.creditKey ?? `${input.rentalId}:${input.dueDate}`;
  const haveCredit = alreadyCredit(allItems, input.rentalId, creditKey);
  const creditDelta = r2(Math.max(0, wantCredit - haveCredit));
  if (creditDelta > 0.004) {
    const metadata = { reason: CREDIT_ITEM_REASON, rental_id: input.rentalId, credit_key: creditKey, due_date: input.dueDate };
    const key = `credit-sync:${creditKey}:${cents(wantCredit)}`;
    if (status === "draft") {
      const ok = await addDraftItem(stripe, invoice, {
        customerId: input.customerId,
        amountCents: -cents(creditDelta),
        description: "Renter Credit",
        metadata,
        idempotencyKey: key,
      });
      if (ok) creditApplied = creditDelta;
    } else if (status === "open") {
      const ok = await creditOpenInvoice(stripe, invoice, cents(creditDelta), metadata, key);
      if (ok) creditApplied = creditDelta;
    }
  }

  return { invoiceId: String(invoice.id), status, lateFeeAdded, creditApplied, addonInvoiceId, skipped: null };
}

const day10 = (v: unknown): string | null => {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? ""));
  return m ? m[1]! : null;
};

/** Eastern calendar day this Stripe invoice bills. Prefer created: period_start is the previous week on renewals. */
export function invoiceBillingDay(invoice: any | null | undefined): string | null {
  if (!invoice) return null;
  if (invoice.created) {
    const n = Number(invoice.created);
    if (Number.isFinite(n) && n > 0) return easternDateOf(n);
  }
  if (invoice.period_start) {
    const n = Number(invoice.period_start);
    if (Number.isFinite(n) && n > 0) return new Intl.DateTimeFormat("en-CA", { timeZone: ET }).format(new Date(n * 1000));
  }
  if (invoice.due_date) {
    const n = Number(invoice.due_date);
    if (Number.isFinite(n) && n > 0) return easternDateOf(n);
    return day10(invoice.due_date);
  }
  return null;
}

export type CreditSyncScope = {
  /** Eastern YYYY-MM-DD of the Stripe invoice being adjusted. */
  billingDay: string;
  today?: string;
  stripe?: StripeLike;
  customerId?: string | null;
  currentInvoiceId?: string | null;
};

function allocatedCents(deal: DealRecord, lineId: string): number {
  return deal.allocations.filter((a) => a.lineId === lineId).reduce((t, a) => t + Math.max(0, a.amountCents), 0);
}

function paymentPaid(p: any): boolean {
  return PAID_STATUSES.has(String(p?.status ?? "").trim().toLowerCase());
}

function rentPaidOn(payments: readonly any[], due: string | null): boolean {
  if (!due) return false;
  return payments.some((p) => String(p.type ?? "rent").toLowerCase() === "rent" && paymentPaid(p) && day10(p.due_date) === due);
}

function rentPaidInWindow(payments: readonly any[], from: string | null, through: string | null): boolean {
  if (!from && !through) return false;
  return payments.some((p) => {
    if (String(p.type ?? "rent").toLowerCase() !== "rent" || !paymentPaid(p)) return false;
    const due = day10(p.due_date);
    if (!due) return false;
    if (from && due < from) return false;
    if (through && due > through) return false;
    return true;
  });
}

/** True when this deal credit must not be pushed onto the invoice for `billingDay`. */
export function dealCreditBlocked(
  deal: DealRecord,
  line: DealLine,
  payments: readonly any[],
  billingDay: string,
  consumedIds: ReadonlySet<string>,
): boolean {
  if (line.kind !== "credit" || !(line.amountCents && line.amountCents > 0)) return true;
  if (deal.status !== "active") return true;
  if (String(deal.stripeSync ?? "not_needed") === "not_needed") return true;
  if (consumedIds.has(line.id)) return true;
  if (allocatedCents(deal, line.id) >= (line.amountCents ?? 0)) return true;
  const due = line.dueOn ?? line.targetDueDate;
  if (due && YMD.test(billingDay) && due < billingDay) return true;
  if (deal.effectiveThrough && YMD.test(billingDay) && deal.effectiveThrough < billingDay) return true;
  if (line.targetPaymentId) {
    const target = payments.find((p) => String(p.id) === line.targetPaymentId);
    if (target && paymentPaid(target)) return true;
  }
  if (rentPaidOn(payments, line.dueOn) || rentPaidOn(payments, line.targetDueDate)) return true;
  if (!line.dueOn && !line.targetDueDate && rentPaidInWindow(payments, deal.effectiveFrom, deal.effectiveThrough)) return true;
  return false;
}

function creditIdsFromKey(key: unknown): string[] {
  return String(key ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function loadConsumedCreditIds(
  stripe: StripeLike | undefined,
  customerId: string | null | undefined,
  currentInvoiceId: string | null | undefined,
): Promise<Set<string>> {
  const out = new Set<string>();
  if (!stripe?.invoices?.list || !customerId) return out;
  try {
    const listed = await stripe.invoices.list({ customer: customerId, limit: 100 });
    for (const inv of (listed?.data ?? []) as any[]) {
      const status = String(inv?.status ?? "");
      if (!CONSUMED_INVOICE_STATUSES.has(status)) continue;
      if (currentInvoiceId && String(inv.id) === currentInvoiceId && status !== "paid") continue;
      const lines = [...((inv.lines?.data ?? []) as any[])];
      if (stripe.invoiceItems?.list && inv.id) {
        try {
          const items = await stripe.invoiceItems.list({ invoice: inv.id, limit: 100 });
          lines.push(...((items?.data ?? []) as any[]));
        } catch {
          /* invoice may not list items */
        }
      }
      for (const item of lines) {
        const m = metaOf(item);
        if (m.reason !== CREDIT_ITEM_REASON) continue;
        for (const id of creditIdsFromKey(m.credit_key)) out.add(id);
      }
    }
  } catch {
    /* Stripe list is best-effort; period and paid guards still apply */
  }
  return out;
}

async function loadRentalPayments(admin: Admin, rentalId: string): Promise<any[]> {
  try {
    const res = await admin.from("payments").select("id,type,status,due_date,paid_date,amount,net_collected").eq("rental_id", rentalId).limit(1000);
    return (res?.error ? [] : res?.data ?? []) as any[];
  } catch {
    return [];
  }
}

/**
 * A bounded deal whose Eastern through-date has passed, and whose period rent is
 * paid, is history: mark it settled so later invoices cannot pick up its credits.
 * Unpaid period charges stay active so the ledger still shows the deal amount.
 */
export async function settleExpiredPaidDeals(admin: Admin, rentalId: string, today: string): Promise<string[]> {
  const settled: string[] = [];
  if (!YMD.test(today)) return settled;
  try {
    const { loadActiveDeals } = await import("@/lib/deal-records.server");
    const deals = await loadActiveDeals(admin, { rentalIds: [rentalId] });
    if (!deals.length) return settled;
    const payments = await loadRentalPayments(admin, rentalId);
    for (const d of deals) {
      if (!d.effectiveThrough || d.effectiveThrough >= today) continue;
      const chargeDays = d.lines.filter((l) => l.dueOn && (l.kind === "prorate" || l.kind === "custom_charge" || l.kind === "installment")).map((l) => l.dueOn!);
      const paid = chargeDays.length
        ? chargeDays.every((day) => rentPaidOn(payments, day))
        : rentPaidInWindow(payments, d.effectiveFrom, d.effectiveThrough);
      if (!paid) continue;
      const up = await admin.from("rental_deals").update({ status: "settled", settled_at: new Date().toISOString() }).eq("id", d.id).eq("status", "active").select("id");
      if (!up?.error && (up?.data ?? []).length) settled.push(d.id);
    }
  } catch {
    /* deal tables may be absent */
  }
  return settled;
}

/** Credits still available for this renter on this invoice (deal credit lines + open renter_credits). */
export async function loadCreditDollars(
  admin: Admin,
  rentalId: string,
  applicationId: string | null,
  scope?: CreditSyncScope,
): Promise<{ dollars: number; key: string }> {
  let dollars = 0;
  const keys: string[] = [];
  const billingDay = scope?.billingDay && YMD.test(scope.billingDay) ? scope.billingDay : (scope?.today && YMD.test(scope.today) ? scope.today : "");
  const consumed = await loadConsumedCreditIds(scope?.stripe, scope?.customerId, scope?.currentInvoiceId);
  const payments = await loadRentalPayments(admin, rentalId);
  try {
    const { loadActiveDeals } = await import("@/lib/deal-records.server");
    const deals = await loadActiveDeals(admin, { rentalIds: [rentalId] });
    for (const d of deals) {
      for (const l of d.lines) {
        if (l.kind !== "credit" || !(l.amountCents && l.amountCents > 0)) continue;
        if (billingDay && dealCreditBlocked(d, l, payments, billingDay, consumed)) continue;
        if (!billingDay && (String(d.stripeSync ?? "not_needed") === "not_needed" || consumed.has(l.id) || allocatedCents(d, l.id) >= (l.amountCents ?? 0))) continue;
        dollars = r2(dollars + l.amountCents / 100);
        keys.push(l.id);
      }
    }
  } catch {
    /* deal tables may be absent */
  }
  if (applicationId) {
    try {
      const res = await admin.from("renter_credits").select("id,amount,status,expires_at,applied_at,applied_to_payment_id,applied_to_rental_id").eq("application_id", applicationId).eq("status", "available");
      for (const c of (res?.error ? [] : res?.data ?? []) as any[]) {
        if (c.expires_at && Date.parse(String(c.expires_at)) <= Date.now()) continue;
        if (c.applied_at || c.applied_to_payment_id || c.applied_to_rental_id) continue;
        if (consumed.has(String(c.id))) continue;
        const n = Number(c.amount);
        if (n > 0) {
          dollars = r2(dollars + n);
          keys.push(String(c.id));
        }
      }
    } catch {
      /* credits table may be absent */
    }
  }
  return { dollars, key: keys.sort().join(",") || rentalId };
}

/** After the late-fee sweep (or invoice.created), sync this rental's invoice. */
export async function syncRentalInvoice(
  admin: Admin,
  stripe: StripeLike,
  rental: { id: string; application_id?: string | null; stripe_customer_id?: string | null; stripe_subscription_id?: string | null },
  input: { today: string; dueDate: string; lateFeesOwed: number; invoice?: any | null },
): Promise<InvoiceSyncResult> {
  const invoice = input.invoice ?? (rental.stripe_customer_id ? await findOpenInvoice(stripe, rental.stripe_customer_id, rental.stripe_subscription_id ?? null) : null);
  const billingDay = invoiceBillingDay(invoice) ?? input.dueDate ?? input.today;
  await settleExpiredPaidDeals(admin, rental.id, input.today);
  const credit = await loadCreditDollars(admin, rental.id, rental.application_id ?? null, {
    billingDay,
    today: input.today,
    stripe,
    customerId: rental.stripe_customer_id ?? null,
    currentInvoiceId: invoice?.id ? String(invoice.id) : null,
  });
  return syncInvoiceAdjustments(stripe, {
    customerId: rental.stripe_customer_id ?? null,
    subscriptionId: rental.stripe_subscription_id ?? null,
    rentalId: rental.id,
    dueDate: input.dueDate,
    throughDate: input.today,
    lateFeesOwed: input.lateFeesOwed,
    creditDollars: credit.dollars,
    creditKey: credit.key,
    invoice: invoice ?? null,
  });
}
