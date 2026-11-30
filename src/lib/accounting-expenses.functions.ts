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

/**
 * Accounting > Expenses > Ledger, one page at a time (t871u/t873u).
 * Manager+, the same check listExpenses has. Read only: no writes, no new SQL
 * objects, no RLS change. Search, filters, sort and paging run here so the
 * browser never downloads the whole ledger. Receipts stay in the private
 * "receipts" bucket and come back as 1 hour signed URLs for this page only.
 */

export type ExpensePageRow = Expense & { vehicle_vin?: string | null; vehicle_plate?: string | null };
export type ExpensePage = {
  rows: ExpensePageRow[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  /** Sum of every filtered row, not just this page. Null past the scan cap. */
  totalAmount: number | null;
  vendors: { id: string; name: string }[];
};

const input = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  through: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  vehicleId: z.string().uuid().nullish(),
  category: z.string().max(40).nullish(),
  vendorId: z.string().uuid().nullish(),
  status: z.enum(["", "receipt", "missing"]).nullish(),
  q: z.string().max(80).nullish(),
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
    return readExpensePage(supabaseAdmin as never, data);
  });

type Db = {
  from: (table: string) => any;
  storage: { from: (bucket: string) => { createSignedUrl: (path: string, secs: number) => Promise<{ data: { signedUrl: string } | null }> } };
};

/** Exported for tests with a fake client. */
export async function readExpensePage(db: Db, data: Input): Promise<ExpensePage> {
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
  const filtered = (select: string, count?: "exact") => {
    let query = db.from("vehicle_expenses").select(select, count ? { count } : undefined);
    if (data.vehicleId) query = query.eq("vehicle_id", data.vehicleId);
    if (data.category && data.category !== "all") query = query.eq("category", data.category);
    if (data.vendorId) query = query.eq("vendor_id", data.vendorId);
    if (data.status === "receipt") query = query.not("receipt_path", "is", null);
    if (data.status === "missing") query = query.is("receipt_path", null);
    if (data.from) query = query.gte("incurred_on", data.from);
    if (data.through) query = query.lte("incurred_on", data.through);
    const or = expenseSearchOr(q, vehicleHits, vendorHits);
    if (or) query = query.or(or);
    return query;
  };

  // One ids-and-amounts scan gives the count, the total and (for vehicle or vendor sorts) the order.
  const scan: { id: string; amount: number; vehicle_id: string; vendor_id: string | null; incurred_on: string }[] = [];
  let capped = false;
  for (let offset = 0; offset < EXPENSE_SCAN_CAP; offset += 1000) {
    const { data: chunk, error } = await filtered("id,amount,vehicle_id,vendor_id,incurred_on").order("incurred_on", { ascending: false }).order("id", { ascending: true }).range(offset, offset + 999);
    if (error) throw new Error("Could not load expenses.");
    scan.push(...((chunk ?? []) as any[]));
    if (!chunk || chunk.length < 1000) break;
    if (offset + 1000 >= EXPENSE_SCAN_CAP) capped = true;
  }
  const total = scan.length;
  const totalAmount = capped ? null : Math.round(scan.reduce((s, r) => s + Number(r.amount ?? 0) * 100, 0)) / 100;
  const asc = data.dir === "asc";
  const sort = data.sort ?? "date";
  const single = data.index != null;
  const bounds = single ? { page: 1, pageSize: 1, offset: data.index!, pages: total } : pageBounds(total, data.page, data.pageSize);

  let rows: any[] = [];
  if (sort === "vehicle" || sort === "vendor") {
    const ids = [...new Set(scan.map((r) => (sort === "vehicle" ? r.vehicle_id : r.vendor_id)).filter(Boolean))] as string[];
    const labels = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      const { data: named } = sort === "vehicle"
        ? await db.from("vehicles").select("id,year,make,model,license_plate").in("id", part)
        : await db.from("vendors").select("id,name").in("id", part);
      for (const n of (named ?? []) as any[]) labels.set(n.id, sort === "vehicle" ? [n.year, n.make, n.model, n.license_plate].filter(Boolean).join(" ") : n.name ?? "");
    }
    const key = (r: (typeof scan)[number]) => labels.get((sort === "vehicle" ? r.vehicle_id : r.vendor_id) ?? "") ?? "~";
    const ordered = [...scan].sort((a, b) => key(a).localeCompare(key(b)) * (asc ? 1 : -1) || b.incurred_on.localeCompare(a.incurred_on) || a.id.localeCompare(b.id));
    const pageIds = ordered.slice(bounds.offset, bounds.offset + bounds.pageSize).map((r) => r.id);
    if (pageIds.length) {
      const { data: full } = await db.from("vehicle_expenses").select("*").in("id", pageIds);
      const byId = new Map(((full ?? []) as any[]).map((r) => [r.id, r]));
      rows = pageIds.map((id) => byId.get(id)).filter(Boolean);
    }
  } else {
    const column = sort === "amount" ? "amount" : sort === "category" ? "category" : "incurred_on";
    let query = filtered("*").order(column, { ascending: asc });
    if (column !== "incurred_on") query = query.order("incurred_on", { ascending: false });
    const { data: page, error } = await query.order("id", { ascending: true }).range(bounds.offset, bounds.offset + bounds.pageSize - 1);
    if (error) throw new Error("Could not load expenses.");
    rows = (page ?? []) as any[];
  }

  const vehIds = [...new Set(rows.map((r) => r.vehicle_id).filter(Boolean))];
  const venIds = [...new Set(rows.map((r) => r.vendor_id).filter(Boolean))];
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
    const v = vById.get(r.vehicle_id);
    out.push({
      ...r,
      amount: Number(r.amount ?? 0),
      vehicle_label: v ? [v.year, v.make, v.model].filter(Boolean).join(" ") || "Vehicle" : "Vehicle",
      vehicle_plate: v?.license_plate ?? null,
      vehicle_vin: v?.vin ?? null,
      vendor_name: r.vendor_id ? venById.get(r.vendor_id) ?? null : null,
      receipt_url: receiptUrl,
    });
  }

  // Vendor filter options: every vendor any expense uses (small table, names only).
  const usedVendors = [...new Set(scan.map((r) => r.vendor_id).filter(Boolean))] as string[];
  let vendorOptions: { id: string; name: string }[] = [];
  if (data.vendorId && !usedVendors.includes(data.vendorId)) usedVendors.push(data.vendorId);
  const { data: allVendors } = await db.from("vendors").select("id,name").order("name").limit(1000);
  vendorOptions = ((allVendors ?? []) as any[]).map((v) => ({ id: v.id, name: v.name ?? "Vendor" }));

  return { rows: out, total, page: bounds.page, pageSize: bounds.pageSize, pages: single ? total : bounds.pages, totalAmount, vendors: vendorOptions };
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
