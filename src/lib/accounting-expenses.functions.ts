import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { requireManager } from "@/lib/roles.server";
import type { Expense } from "@/lib/expenses.functions";
import { duplicateWindow, looksLikeDuplicate, type DuplicateCandidate } from "@/lib/expense-intake";
import {
  EXPENSE_SCAN_CAP,
  EXPENSE_SORTS,
  cleanSearch,
  expenseSearchOr,
  pageBounds,
  vehicleSearchOr,
  vehicleWordsMatch,
} from "@/lib/accounting-expense-query";
import { etYmd, shiftFinanceDate } from "@/lib/owner-pnl";
import type { OwnerFeeTxn } from "@/lib/owner-pnl-fees";
import {
  assembleLedger,
  ledgerFeeWindow,
  sortLedger,
  type LedgerDraft,
  type LedgerSource,
} from "@/lib/accounting-expense-ledger";

/**
 * Accounting > Expenses > Ledger, one page at a time (t871u/t873u).
 * Manager+, the same check listExpenses has. Read only: no writes, no new SQL
 * objects, no RLS change. Search, filters, sort and paging run here so the
 * browser never downloads the whole ledger. Receipts stay in the private
 * "receipts" bucket and come back as 1 hour signed URLs for this page only.
 */

export type ExpensePageRow = Expense & {
  vehicle_vin?: string | null;
  vehicle_plate?: string | null;
  source: LedgerSource;
  source_label: string;
  /** Display category. Toll bills say Tolls, not the manual "Tolls (Absorbed)" label. */
  category_label: string;
  /** Edit and delete exist only for manual vehicle_expenses rows. */
  editable: boolean;
  /** Tolls And Tickets, or Charges while that screen is off. */
  href: string | null;
  stripe_id: string | null;
  status_note: string | null;
  /** Toll or ticket expense the renter paid back, cents. The amount is the whole bill; totals leave this out. */
  repaid_cents?: number;
  /** Dated after today (ET): tagged Upcoming, left out of totalAmount. */
  upcoming?: boolean;
};
export type ExpensePage = {
  rows: ExpensePageRow[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  /** Sum of every filtered row dated through today (ET), not just this page. Null when a scan or the fee read is incomplete. */
  totalAmount: number | null;
  /** Filtered rows dated after today (ET), dollars. Listed and tagged Upcoming, not in totalAmount. */
  upcomingAmount?: number | null;
  /** Toll and ticket rows included above, cents. Null when that scan was cut off. */
  tollsCents: number | null;
  /** The same toll and ticket rows by month (YYYY-MM), cents. Null when tollsCents is null. */
  tollsByMonth: Record<string, number> | null;
  /** The same rows by day (YYYY-MM-DD), cents. Null when tollsCents is null. */
  tollsByDay?: Record<string, number> | null;
  /** Stripe fee rows included above, cents. Null when the fee read failed. Already inside totalAmount. */
  feesCents: number | null;
  /** Manual rows included above, cents. Null when that scan was cut off. */
  manualCents: number | null;
  /** Purchase and Onboarding rows in totalAmount, cents. Null when totalAmount is null. */
  investedCents: number | null;
  feesKnown: boolean;
  vendors: { id: string; name: string }[];
};

export type ExpenseFeeRead = (window: { gte: number; lt: number }) => Promise<{ ok: true; txns: OwnerFeeTxn[] } | { ok: false }>;
export type ExpensePageDeps = { readFeeLines?: ExpenseFeeRead; now?: Date };

const input = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  through: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  vehicleId: z.string().uuid().nullish(),
  category: z.string().max(40).nullish(),
  vendorId: z.string().uuid().nullish(),
  status: z.enum(["", "receipt", "missing"]).nullish(),
  q: z.string().max(80).nullish(),
  /** Manual, Toll Charge, Ticket, or Stripe. Any other value matches no row. */
  source: z.string().max(40).nullish(),
  sort: z.enum(EXPENSE_SORTS).nullish(),
  dir: z.enum(["asc", "desc"]).nullish(),
  page: z.number().int().min(1).max(100_000).nullish(),
  pageSize: z.number().int().min(1).max(100).nullish(),
  /** Open one row by its 0-based position (Expense Details Previous / Next). */
  index: z.number().int().min(0).max(1_000_000).nullish(),
});
type Input = z.infer<typeof input>;

export const listExpensePage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => input.parse(d ?? {}))
  .handler(async ({ data, context }): Promise<ExpensePage> => {
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Same period-scoped fee read the Expenses card uses. The window is the
    // selected period (All Time included), never an extra unscoped Stripe list.
    const { readLiveOwnerPnlFeeLines } = await import("./owner-pnl-fees-read.server");
    return readExpensePage(supabaseAdmin as never, data, {
      readFeeLines: (window) => readLiveOwnerPnlFeeLines(window, 45_000),
    });
  });

type Db = {
  from: (table: string) => any;
  storage: { from: (bucket: string) => { createSignedUrl: (path: string, secs: number) => Promise<{ data: { signedUrl: string } | null }> } };
};

const EXPENSE_COLUMNS = "id,vehicle_id,vendor_id,rental_id,category,description,amount,incurred_on,payment_method,reference,receipt_path,receipt_name,receipt_mime,is_recurring,notes,created_at";
/** amount is the expense. admin_fee (renter revenue) and payment_id are read only to find how much of the bill the renter has paid back. */
const TOLL_COLUMNS = "id,vehicle_id,charge_type,amount,admin_fee,payment_id,agency,agency_due_date,created_at,status,reference_number,notes";
const TOLL_TYPES = ["toll", "ticket", "tickets", "citation", "citations", "red_light", "speeding", "parking", "impound"];

async function scan(
  db: Db,
  table: string,
  select: string,
  narrow: (query: any) => any,
  order: string,
): Promise<{ rows: any[]; capped: boolean }> {
  const rows: any[] = [];
  let capped = false;
  for (let offset = 0; offset < EXPENSE_SCAN_CAP; offset += 1000) {
    const { data: chunk, error } = await narrow(db.from(table).select(select)).order(order, { ascending: false }).order("id", { ascending: true }).range(offset, offset + 999);
    if (error) throw new Error("Could not load expenses.");
    const page = (chunk ?? []) as any[];
    rows.push(...page);
    if (page.length < 1000) break;
    if (offset + 1000 >= EXPENSE_SCAN_CAP) capped = true;
  }
  return { rows, capped };
}

/** Exported for tests with a fake client. No writes. */
export async function readExpensePage(db: Db, data: Input, deps: ExpensePageDeps = {}): Promise<ExpensePage> {
  const q = cleanSearch(data.q);
  let vehicleHits: string[] = [];
  let vendorHits: string[] = [];
  if (q) {
    const words = q.split(" ").filter(Boolean).slice(0, 4);
    const ors = words.map((w) => vehicleSearchOr(w)).filter(Boolean).join(",");
    const [veh, ven] = await Promise.all([
      ors ? db.from("vehicles").select("id,year,make,model,license_plate,vin,unit_number").or(ors).limit(2000) : Promise.resolve({ data: [] }),
      db.from("vendors").select("id").ilike("name", `%${q}%`).limit(500),
    ]);
    vehicleHits = ((veh.data ?? []) as any[])
      .filter((v) => vehicleWordsMatch([v.year, v.make, v.model, v.license_plate, v.vin, v.unit_number].filter(Boolean).join(" "), q))
      .map((v) => v.id);
    vendorHits = ((ven.data ?? []) as any[]).map((v) => v.id);
  }

  const ledgerCategory = data.category && data.category !== "all" && data.category !== "ticket" && data.category !== "fees" ? data.category : null;
  const expenses = await scan(db, "vehicle_expenses", EXPENSE_COLUMNS, (query) => {
    if (data.vehicleId) query = query.eq("vehicle_id", data.vehicleId);
    if (ledgerCategory) query = query.eq("category", ledgerCategory);
    if (data.vendorId) query = query.eq("vendor_id", data.vendorId);
    if (data.status === "receipt") query = query.not("receipt_path", "is", null);
    if (data.status === "missing") query = query.is("receipt_path", null);
    if (data.from) query = query.gte("incurred_on", data.from);
    if (data.through) query = query.lte("incurred_on", data.through);
    const or = expenseSearchOr(q, vehicleHits, vendorHits);
    if (or) query = query.or(or);
    return query;
  }, "incurred_on");

  const dedupeFrom = data.from ? shiftFinanceDate(data.from, -14) : null;
  const dedupeThrough = data.through ? shiftFinanceDate(data.through, 14) : null;
  const dedupe = await scan(db, "vehicle_expenses", "id,vehicle_id,category,amount,incurred_on,reference", (query) => {
    query = query.in("category", ["tolls", "parking"]);
    if (data.vehicleId) query = query.eq("vehicle_id", data.vehicleId);
    if (dedupeFrom) query = query.gte("incurred_on", dedupeFrom);
    if (dedupeThrough) query = query.lte("incurred_on", dedupeThrough);
    return query;
  }, "incurred_on");

  // No date filter here. The ledger date is agency_due_date when it is a
  // calendar day, otherwise the Eastern date of created_at, and that choice
  // is applied after the rows are read.
  const tolls = await scan(db, "toll_charges", TOLL_COLUMNS, (query) => {
    query = query.in("charge_type", TOLL_TYPES);
    if (data.vehicleId) query = query.eq("vehicle_id", data.vehicleId);
    return query;
  }, "created_at");

  const refs = [...new Set(tolls.rows.flatMap((row) => [row.reference_number, row.id].filter((value) => typeof value === "string" && value.trim())))] as string[];
  const linked: any[] = [];
  for (let i = 0; i < refs.length; i += 100) {
    const part = refs.slice(i, i + 100);
    const { data: found, error } = await db.from("vehicle_expenses").select("id,vehicle_id,category,amount,incurred_on,reference").in("reference", part).limit(1000);
    if (error) throw new Error("Could not load expenses.");
    linked.push(...((found ?? []) as any[]));
  }

  // The payments rows the bills are billed on: what the renter has paid back is not a cost (accounting-expense-ledger.ts).
  const paymentIds = [...new Set(tolls.rows.map((row) => row.payment_id).filter((value) => typeof value === "string" && value.trim()))] as string[];
  const tollPayments: any[] = [];
  for (let i = 0; i < paymentIds.length; i += 100) {
    const { data: found, error } = await db.from("payments").select("id,status,amount,net_collected,refunded_amount,notes").in("id", paymentIds.slice(i, i + 100)).limit(1000);
    if (error) throw new Error("Could not load expenses.");
    tollPayments.push(...((found ?? []) as any[]));
  }

  let feeTxns: OwnerFeeTxn[] | null = null;
  const feeWindow = ledgerFeeWindow(data.from ?? null, data.through ?? null, deps.now ?? new Date());
  if (deps.readFeeLines && feeWindow) {
    try {
      const read = await deps.readFeeLines(feeWindow);
      feeTxns = read.ok ? read.txns : null;
    } catch {
      feeTxns = null;
    }
  }

  const paidBack = await scan(db, "renter_reimbursements", "id,vehicle_id,amount,paid_on", (query) => {
    if (data.vehicleId) query = query.eq("vehicle_id", data.vehicleId);
    if (data.from) query = query.gte("paid_on", data.from);
    if (data.through) query = query.lte("paid_on", data.through);
    return query;
  }, "paid_on");

  const assembled = assembleLedger({
    expenses: expenses.rows,
    tolls: tolls.rows,
    tollPayments,
    reimbursements: paidBack.rows,
    dedupeExpenses: [...dedupe.rows, ...linked],
    feeTxns,
    feeWindow,
    expensesCapped: expenses.capped,
    tollsCapped: tolls.capped || dedupe.capped,
    reimbursementsCapped: paidBack.capped,
    today: etYmd(deps.now ?? new Date()),
    filters: {
      from: data.from,
      through: data.through,
      vehicleId: data.vehicleId,
      category: data.category && data.category !== "all" ? data.category : null,
      vendorId: data.vendorId,
      status: data.status,
      source: data.source,
      q,
      vehicleHits,
      vendorHits,
    },
  });

  const sort = data.sort ?? "date";
  const dir = data.dir === "asc" ? "asc" : "desc";
  let ordered = assembled.rows;
  if (sort === "vehicle" || sort === "vendor") {
    const ids = [...new Set(ordered.map((row) => (sort === "vehicle" ? row.vehicle_id : row.vendor_id)).filter(Boolean))] as string[];
    const labels = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      const { data: named } = sort === "vehicle"
        ? await db.from("vehicles").select("id,year,make,model,license_plate").in("id", part)
        : await db.from("vendors").select("id,name").in("id", part);
      for (const n of (named ?? []) as any[]) labels.set(n.id, sort === "vehicle" ? [n.year, n.make, n.model, n.license_plate].filter(Boolean).join(" ") : n.name ?? "");
    }
    ordered = sortLedger(ordered, sort, dir, sort === "vehicle" ? { vehicle: labels } : { vendor: labels });
  } else {
    ordered = sortLedger(ordered, sort, dir);
  }

  const total = ordered.length;
  const single = data.index != null;
  const bounds = single ? { page: 1, pageSize: 1, offset: data.index!, pages: total } : pageBounds(total, data.page, data.pageSize);
  const pageRows = ordered.slice(bounds.offset, bounds.offset + bounds.pageSize);
  const out = await hydrate(db, pageRows);

  const { data: allVendors } = await db.from("vendors").select("id,name").order("name").limit(1000);
  const vendorOptions = ((allVendors ?? []) as any[]).map((v) => ({ id: v.id, name: v.name ?? "Vendor" }));
  return {
    rows: out,
    total,
    page: bounds.page,
    pageSize: bounds.pageSize,
    pages: single ? total : bounds.pages,
    totalAmount: assembled.totalCents === null ? null : assembled.totalCents / 100,
    upcomingAmount: assembled.upcomingCents === null ? null : assembled.upcomingCents / 100,
    tollsCents: assembled.tollsCents,
    tollsByMonth: assembled.tollsByMonth,
    tollsByDay: assembled.tollsByDay ?? null,
    feesCents: assembled.feesCents,
    manualCents: assembled.manualCents,
    investedCents: assembled.investedCents,
    feesKnown: assembled.feesKnown,
    vendors: vendorOptions,
  };
}

export type ExpenseTollTotals = {
  /** Same as listExpensePage tollsCents for the same from, through and vehicle. */
  tollsCents: number | null;
  tollsByMonth: Record<string, number> | null;
  tollsByDay: Record<string, number> | null;
};

const tollTotalsInput = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  through: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  vehicleId: z.string().uuid().nullish(),
});

/**
 * Toll and ticket totals only, for the Earnings cards and chart. Same manager check and the same
 * toll rows, dedupe, repayments and assembleLedger as listExpensePage, without the expense scan,
 * reimbursements, vendors, receipts or the Stripe fee read. Read only.
 */
export const listExpenseTollTotals = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => tollTotalsInput.parse(d ?? {}))
  .handler(async ({ data, context }): Promise<ExpenseTollTotals> => {
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return readExpenseTollTotals(supabaseAdmin as never, data);
  });

/** Exported for tests with a fake client. No writes, no Stripe. */
export async function readExpenseTollTotals(
  db: Db,
  data: z.infer<typeof tollTotalsInput>,
  deps: { now?: Date } = {},
): Promise<ExpenseTollTotals> {
  const dedupeFrom = data.from ? shiftFinanceDate(data.from, -14) : null;
  const dedupeThrough = data.through ? shiftFinanceDate(data.through, 14) : null;
  const [tolls, dedupe] = await Promise.all([
    // No date filter here, as in readExpensePage: the ledger date is chosen after the rows are read.
    scan(db, "toll_charges", TOLL_COLUMNS, (query) => {
      query = query.in("charge_type", TOLL_TYPES);
      if (data.vehicleId) query = query.eq("vehicle_id", data.vehicleId);
      return query;
    }, "created_at"),
    scan(db, "vehicle_expenses", "id,vehicle_id,category,amount,incurred_on,reference", (query) => {
      query = query.in("category", ["tolls", "parking"]);
      if (data.vehicleId) query = query.eq("vehicle_id", data.vehicleId);
      if (dedupeFrom) query = query.gte("incurred_on", dedupeFrom);
      if (dedupeThrough) query = query.lte("incurred_on", dedupeThrough);
      return query;
    }, "incurred_on"),
  ]);

  const refs = [...new Set(tolls.rows.flatMap((row) => [row.reference_number, row.id].filter((value) => typeof value === "string" && value.trim())))] as string[];
  const paymentIds = [...new Set(tolls.rows.map((row) => row.payment_id).filter((value) => typeof value === "string" && value.trim()))] as string[];
  const chunks = <T,>(items: T[]) => Array.from({ length: Math.ceil(items.length / 100) }, (_, i) => items.slice(i * 100, i * 100 + 100));
  const [linkedParts, paymentParts] = await Promise.all([
    Promise.all(chunks(refs).map(async (part) => {
      const { data: found, error } = await db.from("vehicle_expenses").select("id,vehicle_id,category,amount,incurred_on,reference").in("reference", part).limit(1000);
      if (error) throw new Error("Could not load expenses.");
      return (found ?? []) as any[];
    })),
    Promise.all(chunks(paymentIds).map(async (part) => {
      const { data: found, error } = await db.from("payments").select("id,status,amount,net_collected,refunded_amount,notes").in("id", part).limit(1000);
      if (error) throw new Error("Could not load expenses.");
      return (found ?? []) as any[];
    })),
  ]);
  const linked = linkedParts.flat();
  const tollPayments = paymentParts.flat();

  // readExpensePage also puts its manual expense rows in the dedupe pool. Those rows are dated inside
  // [from, through], and the dedupe scan above already reads every tolls/parking expense from 14 days
  // before to 14 days after, so the amount-and-date matches are the same. A reference match can be an
  // expense of any category: inside the period it came from the expense scan, outside it only from the
  // linked lookup, which has no date filter and is read here too. So the pool matches are identical.
  const assembled = assembleLedger({
    expenses: [],
    tolls: tolls.rows,
    tollPayments,
    reimbursements: [],
    dedupeExpenses: [...dedupe.rows, ...linked],
    feeTxns: null,
    feeWindow: null,
    tollsCapped: tolls.capped || dedupe.capped,
    today: etYmd(deps.now ?? new Date()),
    filters: {
      from: data.from,
      through: data.through,
      vehicleId: data.vehicleId,
    },
  });
  return {
    tollsCents: assembled.tollsCents,
    tollsByMonth: assembled.tollsByMonth,
    tollsByDay: assembled.tollsByDay ?? null,
  };
}

async function hydrate(db: Db, rows: LedgerDraft[]): Promise<ExpensePageRow[]> {
  const vehIds = [...new Set(rows.map((r) => r.vehicle_id).filter(Boolean))] as string[];
  const venIds = [...new Set(rows.map((r) => r.vendor_id).filter(Boolean))] as string[];
  const [{ data: vehicles }, { data: vendors }] = await Promise.all([
    vehIds.length ? db.from("vehicles").select("id,year,make,model,license_plate,vin").in("id", vehIds) : Promise.resolve({ data: [] }),
    venIds.length ? db.from("vendors").select("id,name").in("id", venIds) : Promise.resolve({ data: [] }),
  ]);
  const vById = new Map(((vehicles ?? []) as any[]).map((v) => [v.id, v]));
  const venById = new Map(((vendors ?? []) as any[]).map((v) => [v.id, v.name as string]));
  const out: ExpensePageRow[] = [];
  for (const r of rows) {
    let receiptUrl: string | null = null;
    if (r.receipt_path) {
      const { data: signed } = await db.storage.from("receipts").createSignedUrl(r.receipt_path, 3600);
      receiptUrl = signed?.signedUrl ?? null;
    }
    const v = r.vehicle_id ? vById.get(r.vehicle_id) : null;
    out.push({
      id: r.id,
      vehicle_id: r.vehicle_id ?? "",
      rental_id: r.rental_id,
      vendor_id: r.vendor_id,
      category: r.category,
      description: r.description,
      amount: r.amount,
      incurred_on: r.incurred_on,
      payment_method: r.payment_method,
      reference: r.reference,
      receipt_path: r.receipt_path,
      receipt_name: r.receipt_name,
      receipt_mime: r.receipt_mime,
      is_recurring: r.is_recurring,
      notes: r.notes,
      created_at: r.created_at,
      vehicle_label: v ? [v.year, v.make, v.model].filter(Boolean).join(" ") || "Vehicle" : r.vehicle_id ? "Vehicle" : "Company",
      vehicle_plate: v?.license_plate ?? null,
      vehicle_vin: v?.vin ?? null,
      vendor_name: r.vendor_id ? venById.get(r.vendor_id) ?? null : null,
      receipt_url: receiptUrl,
      source: r.source,
      source_label: r.sourceLabel,
      category_label: r.categoryLabel,
      editable: r.editable,
      href: r.href,
      stripe_id: r.stripeId,
      status_note: r.statusNote,
      repaid_cents: r.repaidCents ?? 0,
      ...(r.upcoming ? { upcoming: true } : {}),
    });
  }
  return out;
}

const dupInput = z.object({
  vehicleId: z.string().uuid(),
  amount: z.number().nonnegative().max(1_000_000),
  incurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  excludeId: z.string().uuid().nullish(),
});

/**
 * Add Expense duplicate check (t871u): same car, same amount, within 3 days.
 * Manager+, read only, ids and a few fields, at most 5 rows. The modal shows
 * them as Possible Duplicate and Save still needs an explicit second press.
 */
export const findExpenseDuplicates = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => dupInput.parse(d))
  .handler(async ({ data, context }): Promise<DuplicateCandidate[]> => {
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return readExpenseDuplicates(supabaseAdmin as never, data);
  });

/** Exported for tests with a fake client. */
export async function readExpenseDuplicates(db: Pick<Db, "from">, data: z.infer<typeof dupInput>): Promise<DuplicateCandidate[]> {
  const win = duplicateWindow(data.incurredOn);
  const { data: rows, error } = await db
    .from("vehicle_expenses")
    .select("id,incurred_on,amount,description,vehicle_id")
    .eq("vehicle_id", data.vehicleId)
    .eq("amount", data.amount)
    .gte("incurred_on", win.from)
    .lte("incurred_on", win.through)
    .order("incurred_on", { ascending: false })
    .limit(5);
  if (error) throw new Error("Duplicates could not be checked");
  const draft = { vehicleId: data.vehicleId, amount: String(data.amount), incurredOn: data.incurredOn };
  return ((rows ?? []) as DuplicateCandidate[])
    .map((r) => ({ ...r, amount: Number(r.amount) }))
    .filter((r) => r.id !== data.excludeId && looksLikeDuplicate(draft, r));
}

/** Vendor choices for Add Expense and Edit Expense. Manager+, names only. */
export const listExpenseVendors = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ id: string; name: string }[]> => {
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.from("vendors").select("id,name").order("name").limit(1000);
    return ((data ?? []) as { id: string; name: string | null }[]).map((v) => ({ id: v.id, name: v.name ?? "Vendor" }));
  });
