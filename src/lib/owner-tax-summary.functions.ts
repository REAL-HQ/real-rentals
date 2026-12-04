import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { OwnerTaxSummary } from "@/lib/owner-tax-summary";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OwnerTaxSummaryResponse = { locked: true } | { locked: false; summary: OwnerTaxSummary; feeLabel: string; years: number[] };

// Owner Tax Summary (plan upgrade 11). The signed-in Owner's own record, or
// staff View As through partnerScope. Read-only: reuses buildFinancials.
export const getMyOwnerTaxSummary = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ year: z.number().int().min(2020).max(2100), previewPartnerId: z.string().regex(UUID, "Invalid owner").optional() }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<OwnerTaxSummaryResponse> => {
    const { partnerScope } = await import("@/lib/partner-portal.functions");
    const { admin, partner } = await partnerScope(context.userId, data.previewPartnerId, "tax_summary");
    if (String(partner.status).toLowerCase() !== "active") return { locked: true };
    const { etToday } = await import("@/lib/money-rules");
    const { buildOwnerTaxSummary, monthsBackFor, ownerTaxYears } = await import("@/lib/owner-tax-summary");
    const { accountFeePct, earningsFeeLabel } = await import("@/lib/partner-fee");
    const today = etToday();
    const years = ownerTaxYears(today);
    if (!years.includes(data.year)) throw new Error("Year not available");
    const { buildFinancials } = await import("@/lib/partner-portal.server");
    const f = await buildFinancials(admin, partner, monthsBackFor(data.year, today));
    const feePct = f.feePct === undefined ? accountFeePct({ splitPct: f.splitPct }) : f.feePct;
    return { locked: false, years, feeLabel: earningsFeeLabel(feePct), summary: buildOwnerTaxSummary({ year: data.year, months: f.months, payouts: f.payouts, feePct }) };
  });
