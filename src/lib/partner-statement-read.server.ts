import { createReadOnlyStripe } from "./stripe-reader.server";
import type { PartnerCharge } from "./partner-statement";
import { renterHintOf } from "./renter-lookup";
import { createWindowCache } from "./stripe-window-cache";
import { STRIPE_READER_TTL_MS } from "./stripe-reader";
import { attachInvoiceIdsFromPayments } from "./owner-pnl";

/**
 * Read-only Stripe charges for Partner Statement and Owner P&L.
 * charges.list is the only call, through the shared reader, cache opted in.
 * The reader refuses every other method. No create, update, refund, capture, or config.
 */

type Page<T> = { data: T[]; has_more: boolean };
type CallOptions = { timeout?: number };
type RawCharge = {
  id?: unknown; amount_captured?: unknown; currency?: unknown; status?: unknown; paid?: unknown;
  captured?: unknown; created?: unknown; customer?: unknown; payment_intent?: unknown; invoice?: unknown; livemode?: unknown;
  metadata?: unknown;
};
export type ReadOnlyStripeGateway = {
  charges: { list: (params: { created: { gte: number; lt: number }; limit: number; starting_after?: string }, options?: CallOptions) => Promise<Page<RawCharge>> };
  invoicePayments?: { list: (params: { limit: number; starting_after?: string; status?: string; created?: { gte: number; lt: number } }, options?: CallOptions) => Promise<Page<RawInvoicePayment>> };
};

type RawInvoicePayment = {
  invoice?: unknown; created?: unknown;
  payment?: { payment_intent?: unknown; charge?: unknown } | null;
};

const PAGE = 100;
const MAX_PAGES = 100;
const INCOMPLETE = "Stripe evidence was incomplete or timed out";
export const STRIPE_CHARGE_PAGE_CAP = `Stripe charge list reached its page limit (${MAX_PAGES} pages)`;

export async function readPartnerCharges(
  gateway: ReadOnlyStripeGateway,
  window: { gte: number; lt: number },
  options: { signal?: AbortSignal; timeoutMs?: number; now?: () => number } = {},
): Promise<{ ok: true; charges: PartnerCharge[] } | { ok: false; reason: string; capped?: boolean }> {
  if (!Number.isSafeInteger(window.gte) || !Number.isSafeInteger(window.lt) || window.lt <= window.gte) return { ok: false, reason: "Stripe period is invalid" };
  const now = options.now ?? Date.now;
  const deadline = now() + (options.timeoutMs ?? 20_000);
  try {
    const charges = await pages(gateway.charges.list, { created: window }, options.signal, deadline, now);
    if (!charges) return { ok: false, reason: INCOMPLETE };
    if (charges.capped) return { ok: false, reason: STRIPE_CHARGE_PAGE_CAP, capped: true };
    const linked = await attachInvoiceIds(gateway, charges.rows, window, options.signal, deadline, now);
    if (!linked) return { ok: false, reason: INCOMPLETE };
    return { ok: true, charges: linked };
  } catch {
    return { ok: false, reason: INCOMPLETE };
  }
}

// One live reader per server instance, so the Earnings page's month and year reads share the
// invoice payment cache kept per reader (see invoicePaymentCaches). The reader is stateless.
let liveReader: ReadOnlyStripeGateway | null = null;
function liveReadOnlyStripe(): ReadOnlyStripeGateway {
  liveReader ??= createReadOnlyStripe("live", { cache: true }) as unknown as ReadOnlyStripeGateway;
  return liveReader;
}

export function readLivePartnerCharges(window: { gte: number; lt: number }, signal?: AbortSignal) {
  return readPartnerCharges(liveReadOnlyStripe(), window, { signal });
}

type ChargeRead = Awaited<ReturnType<typeof readPartnerCharges>>;
// The Earnings page reads a whole year (chart) and a month (cards) at the same time. The month sits inside
// the year, so it reuses the year's charge list instead of listing Stripe again.
const liveChargeWindows = createWindowCache<PartnerCharge, ChargeRead>({
  rowsOf: (result) => (result.ok ? result.charges : null),
  narrow: (_result, rows) => ({ ok: true, charges: rows }),
  createdOf: (charge) => charge.created,
});

export function readLivePartnerChargesTimed(window: { gte: number; lt: number }, timeoutMs: number, signal?: AbortSignal) {
  return liveChargeWindows.read(window, (w) => readPartnerCharges(liveReadOnlyStripe(), w, { signal, timeoutMs }));
}

function remaining(deadline: number, now: () => number): number {
  return Math.max(1, Math.min(10_000, deadline - now()));
}
function idOf(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value;
  if (value && typeof value === "object" && "id" in value) return idOf((value as { id?: unknown }).id);
  return null;
}
function subscriptionOf(invoice: unknown): string | null {
  if (!invoice || typeof invoice !== "object") return null;
  const parent = (invoice as { parent?: unknown }).parent;
  const details = parent && typeof parent === "object" ? (parent as { subscription_details?: unknown }).subscription_details : null;
  const nested = details && typeof details === "object" ? idOf((details as { subscription?: unknown }).subscription) : null;
  return nested ?? idOf((invoice as { subscription?: unknown }).subscription);
}

async function pages(
  list: ReadOnlyStripeGateway["charges"]["list"],
  filter: { created: { gte: number; lt: number } },
  signal: AbortSignal | undefined,
  deadline: number,
  now: () => number,
): Promise<{ rows: PartnerCharge[]; capped: boolean } | null> {
  const rows: PartnerCharge[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    if (now() >= deadline) return null;
    signal?.throwIfAborted();
    const result = await list({ ...filter, limit: PAGE, ...(cursor ? { starting_after: cursor } : {}) }, { timeout: remaining(deadline, now) });
    if (!Array.isArray(result.data) || typeof result.has_more !== "boolean") return null;
    for (const row of result.data) {
      const mapped = mapCharge(row);
      if (!mapped) return null;
      rows.push(mapped);
    }
    if (!result.has_more) return { rows, capped: false };
    const next = idOf((result.data.at(-1) as { id?: unknown } | undefined)?.id);
    if (!next || next === cursor) return null;
    cursor = next;
  }
  console.warn(`Owner statement page cap reached (${MAX_PAGES})`);
  return { rows, capped: true };
}

/**
 * Days of invoice payments read before the charge window starts. Stripe creates an invoice's default
 * InvoicePayment when the invoice is finalized, not when it is paid, so an invoice finalized well before
 * it was paid (sent invoices, retries, overdue invoices) has a `created` far earlier than its charge.
 * A year of lookback keeps those links; the list stays bounded, unlike the old unbounded history scan.
 */
export const INVOICE_PAYMENT_LOOKBACK_DAYS = 365;
/** Days of invoice payments read after the charge window ends (an invoice payment recorded after its charge). */
export const INVOICE_PAYMENT_LOOKAHEAD_DAYS = 30;
const DAY_SECONDS = 86_400;

/**
 * Invoice payments that can belong to charges in window: created from 365 days before the window
 * starts through 30 days after it ends. Stripe filters the list, so old history is not paged.
 */
export function invoicePaymentWindow(window: { gte: number; lt: number }): { gte: number; lt: number } {
  return {
    gte: Math.max(0, window.gte - INVOICE_PAYMENT_LOOKBACK_DAYS * DAY_SECONDS),
    lt: window.lt + INVOICE_PAYMENT_LOOKAHEAD_DAYS * DAY_SECONDS,
  };
}

type InvoicePaymentRow = { invoiceId: string | null; intentId: string | null; chargeId: string | null; created: number | null };
type InvoicePaymentRead = { ok: true; rows: InvoicePaymentRow[] } | { ok: false };

async function listInvoicePayments(
  list: NonNullable<ReadOnlyStripeGateway["invoicePayments"]>["list"],
  created: { gte: number; lt: number },
  signal: AbortSignal | undefined,
  deadline: number,
  now: () => number,
): Promise<InvoicePaymentRead> {
  const rows: InvoicePaymentRow[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    if (now() >= deadline) return { ok: false };
    signal?.throwIfAborted();
    const result = await list({ limit: PAGE, status: "paid", created, ...(cursor ? { starting_after: cursor } : {}) }, { timeout: remaining(deadline, now) });
    if (!Array.isArray(result.data) || typeof result.has_more !== "boolean") return { ok: false };
    for (const row of result.data) {
      rows.push({
        invoiceId: idOf(row.invoice),
        intentId: idOf(row.payment?.payment_intent),
        chargeId: idOf(row.payment?.charge),
        created: typeof row.created === "number" && Number.isSafeInteger(row.created) ? row.created : null,
      });
    }
    if (!result.has_more) return { ok: true, rows };
    const next = idOf((result.data.at(-1) as { id?: unknown } | undefined)?.id);
    if (!next || next === cursor) return { ok: false };
    cursor = next;
  }
  return { ok: false };
}

// The Earnings page reads a whole year (chart) and a month (cards) at the same time. The month's invoice
// payment window sits inside the year's, so both reads share one list: each read registers its window,
// waits one timer turn for a sibling read to register, then the narrower read joins the wider one
// instead of paging Stripe again, whichever of the two started first. A read whose window is covered by
// a fresh earlier read reuses it straight away.
// The cache is kept per Stripe reader, so different readers (and tests) never see each other's lists.
// Same freshness as the Stripe reader cache. A failed read is never reused.
type InvoicePaymentEntry = {
  window: { gte: number; lt: number };
  at: number;
  seq: number;
  result: Promise<InvoicePaymentRead>;
  settle: (result: InvoicePaymentRead) => void;
};
const invoicePaymentCaches = new WeakMap<object, InvoicePaymentEntry[]>();
let invoicePaymentSeq = 0;

const coversWindow = (outer: { gte: number; lt: number }, inner: { gte: number; lt: number }) => outer.gte <= inner.gte && outer.lt >= inner.lt;
const spanOf = (window: { gte: number; lt: number }) => window.lt - window.gte;

function freshInvoicePaymentEntries(gateway: object): InvoicePaymentEntry[] {
  const t = Date.now();
  const entries = (invoicePaymentCaches.get(gateway) ?? []).filter((entry) => t - entry.at < STRIPE_READER_TTL_MS);
  invoicePaymentCaches.set(gateway, entries);
  return entries;
}

function forgetInvoicePaymentEntry(gateway: object, entry: InvoicePaymentEntry) {
  invoicePaymentCaches.set(gateway, (invoicePaymentCaches.get(gateway) ?? []).filter((e) => e !== entry));
}

async function readInvoicePaymentsShared(
  gateway: object,
  window: { gte: number; lt: number },
  load: (window: { gte: number; lt: number }) => Promise<InvoicePaymentRead>,
): Promise<InvoicePaymentRead> {
  const hit = freshInvoicePaymentEntries(gateway).find((entry) => coversWindow(entry.window, window));
  if (hit) {
    const shared = await hit.result;
    if (shared.ok) return shared;
    forgetInvoicePaymentEntry(gateway, hit);
  }

  let settle!: (result: InvoicePaymentRead) => void;
  const result = new Promise<InvoicePaymentRead>((resolve) => { settle = resolve; });
  const entry: InvoicePaymentEntry = { window, at: Date.now(), seq: ++invoicePaymentSeq, result, settle };
  invoicePaymentCaches.set(gateway, [...freshInvoicePaymentEntries(gateway), entry].slice(-8));

  // Give a sibling read started in the same turn (the year, when the month got here first) time to register.
  await new Promise((resolve) => setTimeout(resolve, 0));

  // Join a covering read that is wider, or the same window registered earlier. Never a narrower one,
  // so two reads can never wait on each other.
  const leader = freshInvoicePaymentEntries(gateway)
    .filter((other) => other !== entry && coversWindow(other.window, window)
      && (spanOf(other.window) > spanOf(window) || (spanOf(other.window) === spanOf(window) && other.seq < entry.seq)))
    .sort((a, b) => spanOf(b.window) - spanOf(a.window) || a.seq - b.seq)[0];
  if (leader) {
    const shared = await leader.result;
    if (shared.ok) {
      entry.settle(shared);
      return shared;
    }
    forgetInvoicePaymentEntry(gateway, leader);
  }

  try {
    const loaded = await load(window);
    entry.settle(loaded);
    if (!loaded.ok) forgetInvoicePaymentEntry(gateway, entry);
    return loaded;
  } catch (error) {
    entry.settle({ ok: false });
    forgetInvoicePaymentEntry(gateway, entry);
    throw error;
  }
}

async function attachInvoiceIds(
  gateway: ReadOnlyStripeGateway,
  charges: PartnerCharge[],
  window: { gte: number; lt: number },
  signal: AbortSignal | undefined,
  deadline: number,
  now: () => number,
): Promise<PartnerCharge[] | null> {
  const list = gateway.invoicePayments?.list;
  if (!list) return charges;
  // Nothing to link: every charge already names its invoice (or there are no charges).
  if (charges.every((charge) => !!charge.invoiceId)) return charges;
  const created = invoicePaymentWindow(window);
  const read = await readInvoicePaymentsShared(gateway, created, (w) => listInvoicePayments(list, w, signal, deadline, now));
  if (!read.ok) return null;
  // Keep rows inside this read's own invoice window, plus rows with no created second (never dropped before).
  const rows = read.rows.filter((row) => row.created === null || (row.created >= created.gte && row.created < created.lt));
  return attachInvoiceIdsFromPayments(charges, rows);
}

function mapCharge(row: RawCharge): PartnerCharge | null {
  if ((row.livemode !== undefined && row.livemode !== true) || typeof row.id !== "string" || !row.id) return null;
  if (typeof row.created !== "number" || !Number.isSafeInteger(row.created) || typeof row.currency !== "string") return null;
  if (typeof row.amount_captured !== "number" || !Number.isSafeInteger(row.amount_captured)) return null;
  const invoice = row.invoice;
  return {
    id: row.id,
    customerId: idOf(row.customer),
    paymentIntentId: idOf(row.payment_intent),
    invoiceId: typeof invoice === "string" ? invoice : idOf(invoice),
    subscriptionId: subscriptionOf(invoice),
    amountCents: row.amount_captured,
    currency: row.currency.toLowerCase(),
    succeeded: row.paid === true && row.captured === true && row.status === "succeeded" && row.amount_captured > 0,
    created: row.created,
    paymentIds: paymentIdsOf(row.metadata),
    ...renterHintField(row.metadata, invoice),
  };
}

function renterHintField(metadata: unknown, invoice: unknown): { renterHint?: PartnerCharge["renterHint"] } {
  const invoiceMeta = invoice && typeof invoice === "object" ? (invoice as { metadata?: unknown }).metadata : null;
  const lineMeta = invoice && typeof invoice === "object" ? (invoice as { subscription_details?: { metadata?: unknown } }).subscription_details?.metadata : null;
  const hint = renterHintOf(metadata, invoiceMeta, lineMeta);
  return hint ? { renterHint: hint } : {};
}

function paymentIdsOf(metadata: unknown): string[] {
  const raw = metadata && typeof metadata === "object" ? (metadata as { paymentIds?: unknown }).paymentIds : null;
  if (typeof raw !== "string") return [];
  return raw.split(",").map((part) => part.trim()).filter(Boolean);
}
