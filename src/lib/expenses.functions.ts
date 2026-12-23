import { createServerFn } from "@tanstack/react-start";
import { dedupeLinkedMaintenance, type LinkedMaintenance } from "./accounting-overview";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { requireManager } from "@/lib/roles.server";
import { reimbursementExpenses, type ReimbursementMoneyRow } from "@/lib/renter-reimbursements";
import { logAudit, diffFields } from "@/lib/audit";
import { isCapitalOrOnboardingExpense } from "@/lib/vehicle-purchase-expense";

// Vehicle expenses, receipts and per-vehicle P&L.
//
// Everything here is money, so every handler requires a Manager. A
// Coordinator calling these directly gets Forbidden, and the underlying
// tables refuse them too — the check here is for the paths that run through
// the service role and therefore bypass RLS.

export const EXPENSE_CATEGORIES = [
  { value: "registration", label: "Registration & tags" },
  { value: "insurance", label: "Insurance premium" },
  { value: "maintenance", label: "Routine maintenance" },
  { value: "repair", label: "Repair" },
  { value: "tires", label: "Tires" },
  { value: "fuel", label: "Fuel" },
  { value: "cleaning", label: "Cleaning & detailing" },
  { value: "towing", label: "Towing" },
  { value: "parking", label: "Parking & storage" },
  { value: "tolls", label: "Tolls (absorbed)" },
  { value: "finance", label: "Finance / lease payment" },
  { value: "purchase", label: "Purchase" },
  { value: "onboarding", label: "Onboarding" },
  { value: "gps", label: "GPS & telematics" },
  { value: "reimbursement", label: "Reimbursement" },
  { value: "other", label: "Other" },
] as const;

/** Short help shown under the Category picker (Dolmar, Dec 9 2026). */
export const EXPENSE_CATEGORY_HINTS: Partial<Record<string, string>> = {
  maintenance: "Oil changes, tires and similar.",
};

const CATEGORY_VALUES = EXPENSE_CATEGORIES.map((c) => c.value) as unknown as [string, ...string[]];

export type Expense = {
  id: string;
  vehicle_id: string;
  rental_id: string | null;
  vendor_id: string | null;
  category: string;
  description: string;
  amount: number;
  incurred_on: string;
  payment_method: string | null;
  reference: string | null;
  receipt_path: string | null;
  receipt_name: string | null;
  receipt_mime?: string | null;
  is_recurring: boolean;
  notes: string | null;
  created_at: string;
  vehicle_label?: string | null;
  vehicle_plate?: string | null;
  vehicle_vin?: string | null;
  vendor_name?: string | null;
  receipt_url?: string | null;
};

const expenseInput = z.object({
  vehicleId: z.string().uuid(),
  rentalId: z.string().uuid().nullish(),
  vendorId: z.string().uuid().nullish(),
  category: z.enum(CATEGORY_VALUES),
  description: z.string().trim().min(1).max(300),
  amount: z.number().nonnegative().max(1_000_000),
  incurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.string().trim().max(60).nullish(),
  reference: z.string().trim().max(120).nullish(),
  receiptPath: z.string().trim().max(400).nullish(),
  receiptName: z.string().trim().max(200).nullish(),
  receiptMime: z.string().trim().max(120).nullish(),
  isRecurring: z.boolean().optional(),
  notes: z.string().trim().max(2000).nullish(),
});

function vehicleLabel(v: any): string {
  if (!v) return "Unknown vehicle";
  const plate = v.license_plate ? ` · ${v.license_plate}` : "";
  return `${v.year ?? ""} ${v.make ?? ""} ${v.model ?? ""}`.trim() + plate;
}

// ------------------------------------------------------------------ listing

export const listExpenses = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        vehicleId: z.string().uuid().optional(),
        category: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        limit: z.number().int().min(1).max(500).optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<Expense[]> => {
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let q = supabaseAdmin
      .from("vehicle_expenses")
      .select("*")
      .order("incurred_on", { ascending: false })
      .limit(data.limit ?? 300);
    if (data.vehicleId) q = q.eq("vehicle_id", data.vehicleId);
    if (data.category && data.category !== "all") q = q.eq("category", data.category);
    if (data.from) q = q.gte("incurred_on", data.from);
    if (data.to) q = q.lte("incurred_on", data.to);

    const { data: rows } = await q;
    if (!rows?.length) return [];

    const vehIds = Array.from(new Set(rows.map((r: any) => r.vehicle_id).filter(Boolean)));
    const vendorIds = Array.from(new Set(rows.map((r: any) => r.vendor_id).filter(Boolean)));
    const [{ data: vehicles }, { data: vendors }] = await Promise.all([
      vehIds.length
        ? supabaseAdmin.from("vehicles").select("id,year,make,model,license_plate,vin").in("id", vehIds)
        : Promise.resolve({ data: [] as any[] }),
      vendorIds.length
        ? supabaseAdmin.from("vendors").select("id,name").in("id", vendorIds)
        : Promise.resolve({ data: [] as any[] }),
    ]);
    const vById = new Map((vehicles ?? []).map((v: any) => [v.id, v]));
    const venById = new Map((vendors ?? []).map((v: any) => [v.id, v.name]));

    // Receipts live in a private bucket; hand back short-lived signed URLs so
    // the panel can show a thumbnail without making the bucket public.
    const out: Expense[] = [];
    for (const r of rows as any[]) {
      let receiptUrl: string | null = null;
      if (r.receipt_path) {
        const { data: signed } = await supabaseAdmin.storage
          .from("receipts")
          .createSignedUrl(r.receipt_path, 3600);
        receiptUrl = signed?.signedUrl ?? null;
      }
      out.push({
        ...r,
        amount: Number(r.amount ?? 0),
        vehicle_label: vehicleLabel(vById.get(r.vehicle_id)),
        vehicle_plate: vById.get(r.vehicle_id)?.license_plate ?? null,
        vehicle_vin: vById.get(r.vehicle_id)?.vin ?? null,
        vendor_name: r.vendor_id ? (venById.get(r.vendor_id) ?? null) : null,
        receipt_url: receiptUrl,
      });
    }
    return out;
  });

// ------------------------------------------------------------------ writing

export const createExpense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => expenseInput.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; id: string } | { ok: false; error: string }> => {
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: row, error } = await supabaseAdmin
      .from("vehicle_expenses")
      .insert({
        vehicle_id: data.vehicleId,
        rental_id: data.rentalId ?? null,
        vendor_id: data.vendorId ?? null,
        category: data.category,
        description: data.description,
        amount: data.amount,
        incurred_on: data.incurredOn,
        payment_method: data.paymentMethod ?? null,
        reference: data.reference ?? null,
        receipt_path: data.receiptPath ?? null,
        receipt_name: data.receiptName ?? null,
        receipt_mime: data.receiptMime ?? null,
        is_recurring: data.isRecurring ?? false,
        notes: data.notes ?? null,
        created_by: context.userId,
      })
      .select("id")
      .single();

    if (error || !row) return { ok: false, error: error?.message ?? "Could not save the expense." };

    const { data: veh } = await supabaseAdmin
      .from("vehicles")
      .select("year,make,model,license_plate")
      .eq("id", data.vehicleId)
      .maybeSingle();

    await logAudit(actor, {
      action: "expense.created",
      summary: `Recorded $${data.amount.toFixed(2)} ${data.category} on ${vehicleLabel(veh)} — ${data.description}`,
      entityType: "vehicle_expense",
      entityId: row.id,
      metadata: {
        vehicle_id: data.vehicleId,
        category: data.category,
        amount: data.amount,
        has_receipt: !!data.receiptPath,
      },
    });

    return { ok: true, id: row.id };
  });

export const updateExpense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    expenseInput.partial().extend({ id: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: before } = await supabaseAdmin
      .from("vehicle_expenses")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!before) return { ok: false, error: "That expense no longer exists." };

    const patch: Record<string, unknown> = {};
    if (data.category !== undefined) patch.category = data.category;
    if (data.description !== undefined) patch.description = data.description;
    if (data.amount !== undefined) patch.amount = data.amount;
    if (data.incurredOn !== undefined) patch.incurred_on = data.incurredOn;
    if (data.vendorId !== undefined) patch.vendor_id = data.vendorId ?? null;
    if (data.rentalId !== undefined) patch.rental_id = data.rentalId ?? null;
    if (data.paymentMethod !== undefined) patch.payment_method = data.paymentMethod ?? null;
    if (data.reference !== undefined) patch.reference = data.reference ?? null;
    if (data.receiptPath !== undefined) patch.receipt_path = data.receiptPath ?? null;
    if (data.receiptName !== undefined) patch.receipt_name = data.receiptName ?? null;
    if (data.receiptMime !== undefined) patch.receipt_mime = data.receiptMime ?? null;
    if (data.isRecurring !== undefined) patch.is_recurring = data.isRecurring;
    if (data.notes !== undefined) patch.notes = data.notes ?? null;

    const { error } = await supabaseAdmin.from("vehicle_expenses").update(patch as any).eq("id", data.id);
    if (error) return { ok: false, error: error.message };

    // A replaced or removed receipt leaves its old file behind; remove it so the bucket only holds files a row points at.
    if (data.receiptPath !== undefined && before.receipt_path && before.receipt_path !== (data.receiptPath ?? null)) {
      await supabaseAdmin.storage.from("receipts").remove([before.receipt_path]);
    }

    const changed = diffFields(before, { ...before, ...patch }, [
      "category",
      "description",
      "amount",
      "incurred_on",
      "vendor_id",
      "reference",
      "payment_method",
      "notes",
      "receipt_path",
    ]);

    await logAudit(actor, {
      action: "expense.updated",
      summary: `Edited a ${before.category} expense of $${Number(before.amount).toFixed(2)}`,
      entityType: "vehicle_expense",
      entityId: data.id,
      metadata: { changed },
    });

    return { ok: true };
  });

export const deleteExpense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: before } = await supabaseAdmin
      .from("vehicle_expenses")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();

    // Remove the receipt too, or the bucket fills with files nothing points at.
    if (before?.receipt_path) {
      await supabaseAdmin.storage.from("receipts").remove([before.receipt_path]);
    }
    await supabaseAdmin.from("vehicle_expenses").delete().eq("id", data.id);

    await logAudit(actor, {
      action: "expense.deleted",
      summary: before
        ? `Deleted a $${Number(before.amount).toFixed(2)} ${before.category} expense — ${before.description}`
        : `Deleted expense ${data.id}`,
      entityType: "vehicle_expense",
      entityId: data.id,
      // The whole row, because after a delete there is nothing else left to
      // reconstruct it from.
      metadata: { deleted_row: before ?? null },
    });

    return { ok: true };
  });

// ---------------------------------------------------------------------- P&L

export type VehiclePL = {
  vehicle_id: string;
  year: number | null;
  make: string | null;
  model: string | null;
  license_plate: string | null;
  status: string | null;
  label: string;
  revenue: number;
  expenses: number;
  maintenance: number;
  net: number;
  days_on_rent: number;
  utilization: number | null;
  /** Purchase and Onboarding expenses in the same window, dollars. Overview leaves these out of Expenses. */
  purchase?: number;
};

/** Overview tiles use these totals. A failed read leaves the RPC figures, which omit reimbursements. */
async function addReimbursementExpenses(db: any, rows: VehiclePL[], from: string | null, to: string | null): Promise<VehiclePL[]> {
  const paid: ReimbursementMoneyRow[] = [];
  for (let start = 0; start < 20000; start += 1000) {
    const { data, error } = await db.from("renter_reimbursements").select("id,vehicle_id,amount,paid_on").order("id", { ascending: true }).range(start, start + 999);
    if (error || !data) {
      console.error("[expenses] reimbursement read failed", error?.message ?? "no rows");
      return rows;
    }
    paid.push(...(data as ReimbursementMoneyRow[]));
    if (data.length < 1000) break;
    if (start + 1000 >= 20000) return rows;
  }
  const all = reimbursementExpenses(paid, { from, through: to });
  if (!all.complete) return rows;
  const next = rows.map((row) => {
    const cents = all.parts.filter((part) => part.vehicleId === row.vehicle_id).reduce((sum, part) => sum + part.cents, 0);
    if (!cents) return row;
    const dollars = cents / 100;
    return {
      ...row,
      expenses: Math.round((row.expenses + dollars) * 100) / 100,
      net: Math.round((row.net - dollars) * 100) / 100,
    };
  });
  const listed = new Set(rows.map((row) => row.vehicle_id));
  const loose = all.parts.filter((part) => !part.vehicleId || !listed.has(part.vehicleId)).reduce((sum, part) => sum + part.cents, 0);
  if (loose) {
    const dollars = loose / 100;
    next.push({
      vehicle_id: "",
      year: null,
      make: null,
      model: null,
      license_plate: null,
      status: null,
      label: "Company",
      revenue: 0,
      expenses: dollars,
      maintenance: 0,
      net: -dollars,
      days_on_rent: 0,
      utilization: null,
    });
  }
  return next;
}

/** Purchase and Onboarding expenses in the window, tagged on each vehicle_pl row. Expenses stay as vehicle_pl counted them. */
async function addPurchaseExpenses(db: any, rows: VehiclePL[], from: string | null, to: string | null): Promise<VehiclePL[]> {
  const byCar = new Map<string, number>();
  for (let start = 0; start < 20_000; start += 1000) {
    let query = db.from("vehicle_expenses").select("vehicle_id,category,amount,incurred_on").order("id", { ascending: true }).range(start, start + 999);
    if (from) query = query.gte("incurred_on", from);
    if (to) query = query.lte("incurred_on", to);
    const { data, error } = await query;
    if (error) {
      console.error("[expenses] purchase read failed", error.message);
      return rows;
    }
    for (const row of (data ?? []) as { vehicle_id: string | null; category: string | null; amount: string | number | null }[]) {
      if (!row.vehicle_id || !isCapitalOrOnboardingExpense(row.category)) continue;
      byCar.set(row.vehicle_id, (byCar.get(row.vehicle_id) ?? 0) + Number(row.amount ?? 0));
    }
    if (!data || data.length < 1000) break;
  }
  return rows.map((row) => ({ ...row, purchase: byCar.get(row.vehicle_id) ?? 0 }));
}

/** Maintenance records that have a linked vehicle_expense. Null when the read fails (the caller keeps vehicle_pl as is). */
async function readLinkedMaintenance<T>(db: any, use: (records: LinkedMaintenance[]) => T): Promise<T | null> {
  const ids = new Set<string>();
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await db.from("vehicle_expenses").select("maintenance_record_id").not("maintenance_record_id", "is", null).range(from, from + 999);
    if (error) { console.error("[expenses] linked maintenance read failed", error.message); return null; }
    for (const row of (data ?? []) as { maintenance_record_id: string | null }[]) if (row.maintenance_record_id) ids.add(row.maintenance_record_id);
    if (!data || data.length < 1000) break;
  }
  const records: LinkedMaintenance[] = [];
  const list = [...ids];
  for (let i = 0; i < list.length; i += 200) {
    const { data, error } = await db.from("maintenance_records").select("id, vehicle_id, company_share, total_cost, performed_on, completed_at, created_at").in("id", list.slice(i, i + 200));
    if (error) { console.error("[expenses] linked maintenance read failed", error.message); return null; }
    records.push(...((data ?? []) as LinkedMaintenance[]));
  }
  return use(records);
}

export const getVehiclePL = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ from: z.string().nullish(), to: z.string().nullish() }).parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<{ rows: VehiclePL[]; totals: Omit<VehiclePL, "vehicle_id" | "year" | "make" | "model" | "license_plate" | "status" | "label" | "utilization"> }> => {
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Omit rather than pass null: the generated Args type declares these
    // optional, and the SQL parameters already default to NULL, so leaving
    // them out is what "no bound" means on both sides.
    const { data: rows, error } = await supabaseAdmin.rpc("vehicle_pl", {
      _from: data.from ?? undefined,
      _to: data.to ?? undefined,
    });
    if (error) {
      console.error("[expenses] vehicle_pl failed", error.message);
      return { rows: [], totals: { revenue: 0, expenses: 0, maintenance: 0, net: 0, days_on_rent: 0 } };
    }

    // Utilisation only means something against a window with a known length.
    let windowDays: number | null = null;
    if (data.from && data.to) {
      windowDays =
        Math.round(
          (new Date(data.to).getTime() - new Date(data.from).getTime()) / 86400_000,
        ) + 1;
    }

    const raw: VehiclePL[] = ((rows ?? []) as any[]).map((r) => {
      const days = Number(r.days_on_rent ?? 0);
      return {
        vehicle_id: r.vehicle_id,
        year: r.year,
        make: r.make,
        model: r.model,
        license_plate: r.license_plate,
        status: r.status,
        label: vehicleLabel(r),
        revenue: Number(r.revenue ?? 0),
        expenses: Number(r.expenses ?? 0),
        maintenance: Number(r.maintenance ?? 0),
        net: Number(r.net ?? 0),
        days_on_rent: days,
        utilization: windowDays && windowDays > 0 ? Math.min(1, days / windowDays) : null,
      };
    });

    // vehicle_pl counts a maintenance record AND its linked expense; take the
    // linked records back out of Maintenance (display only, read only, t873u).
    const deduped = (await readLinkedMaintenance(supabaseAdmin, (r) => dedupeLinkedMaintenance(raw, r, data.from ?? null, data.to ?? null).rows)) ?? raw;
    const withPurchases = await addPurchaseExpenses(supabaseAdmin, deduped, data.from ?? null, data.to ?? null);
    const out = await addReimbursementExpenses(supabaseAdmin, withPurchases, data.from ?? null, data.to ?? null);

    const totals = out.reduce(
      (acc, r) => ({
        revenue: acc.revenue + r.revenue,
        expenses: acc.expenses + r.expenses,
        maintenance: acc.maintenance + r.maintenance,
        net: acc.net + r.net,
        days_on_rent: acc.days_on_rent + r.days_on_rent,
      }),
      { revenue: 0, expenses: 0, maintenance: 0, net: 0, days_on_rent: 0 },
    );

    return { rows: out, totals };
  });
