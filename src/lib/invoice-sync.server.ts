// Keep a renter's Stripe invoice in step with the site ledger: late fees on,
// credits off, before collection. Draft invoices take invoice items. Open
// (finalized) invoices cannot take new lines, so late fees go on a separate
// add-on invoice and credits go on as a credit note. Re-runs are idempotent
// through invoice-item / credit-note metadata.
//
// Never voids a rent invoice. Never talks to live Stripe from tests: callers
// pass a fake client.

type Admin = any;
type StripeLike = any;

const r2 = (n: number) => Math.round(n * 100) / 100;
const cents = (dollars: number) => Math.round(dollars * 100);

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

function alreadyLateFee(items: readonly any[], rentalId: string, dueDate: string, through: string): number {
  let total = 0;
  for (const i of items) {
    const m = metaOf(i);
    if (m.reason !== LATE_FEE_ITEM_REASON && m.reason !== LATE_FEE_ADDON_REASON) continue;
    if (m.rental_id && m.rental_id !== rentalId) continue;
    if (m.due_date && m.due_date !== dueDate) continue;
    if (m.through_date && m.through_date > through) continue;
    total = r2(total + Math.max(0, itemAmountDollars(i)));
  }
  return total;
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
  const haveFees = alreadyLateFee(allItems, input.rentalId, input.dueDate, input.throughDate);
  const feeDelta = r2(Math.max(0, wantFees - haveFees));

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

/** Credits still available for this renter (deal credit lines + open renter_credits). */
export async function loadCreditDollars(admin: Admin, rentalId: string, applicationId: string | null): Promise<{ dollars: number; key: string }> {
  let dollars = 0;
  const keys: string[] = [];
  try {
    const { loadActiveDeals } = await import("@/lib/deal-records.server");
    const deals = await loadActiveDeals(admin, { rentalIds: [rentalId] });
    for (const d of deals) {
      for (const l of d.lines) {
        if (l.kind !== "credit" || !(l.amountCents && l.amountCents > 0)) continue;
        dollars = r2(dollars + l.amountCents / 100);
        keys.push(l.id);
      }
    }
  } catch {
    /* deal tables may be absent */
  }
  if (applicationId) {
    try {
      const res = await admin.from("renter_credits").select("id,amount,status,expires_at").eq("application_id", applicationId).eq("status", "available");
      for (const c of (res?.error ? [] : res?.data ?? []) as any[]) {
        if (c.expires_at && Date.parse(String(c.expires_at)) <= Date.now()) continue;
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
  const credit = await loadCreditDollars(admin, rental.id, rental.application_id ?? null);
  return syncInvoiceAdjustments(stripe, {
    customerId: rental.stripe_customer_id ?? null,
    subscriptionId: rental.stripe_subscription_id ?? null,
    rentalId: rental.id,
    dueDate: input.dueDate,
    throughDate: input.today,
    lateFeesOwed: input.lateFeesOwed,
    creditDollars: credit.dollars,
    creditKey: credit.key,
    invoice: input.invoice ?? null,
  });
}
