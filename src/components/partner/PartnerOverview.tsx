import { useState } from "react";
import { Car, DollarSign, Lock, Receipt, Wrench } from "lucide-react";
import { CardDropdown, EmptyNote, FeedRow, OverviewSection, SummaryCard } from "@/components/portal/OverviewCards";
import type { PartnerFinancials, PartnerPortalData } from "@/lib/partner-portal.functions";
import type { PartnerPortalTab } from "@/lib/partner-portal-nav";
import {
  PARTNER_PERIODS,
  deltaLabel,
  partnerPaidToDate,
  partnerPayoutSummary,
  partnerPeriodTotals,
  partnerServiceSummary,
  partnerUsd,
  partnerVehicleCounts,
  type PartnerPeriodId,
} from "@/lib/partner-overview";
import { portalDate } from "@/lib/portal-topbar";
import { PARTNER_STRIPE_CONNECT_ENABLED } from "@/lib/partner-portal";

type Fin = PartnerFinancials | { locked: true } | null | undefined;

const LOCK_NOTE = "Unlocks At First Listing";

/**
 * Owner portal Overview (Dec 1, 2026): the back office Overview look, with what
 * an owner wants to know: earnings paid to date, this period's share, vehicles,
 * service and their next payment. Below the cards, Payments and Service sit
 * side by side. Everything comes from the portal data already loaded.
 */
export function PartnerOverview({ data, financials, onGo, now }: { data: PartnerPortalData; financials: Fin; onGo: (tab: PartnerPortalTab) => void; now?: Date }) {
  const [period, setPeriod] = useState<PartnerPeriodId>("this_month");
  const at = now ?? new Date();
  const locked = !data.sections.earnings;
  const fin = financials && !("locked" in financials) ? financials : null;
  const loading = !locked && !fin;
  const counts = partnerVehicleCounts(data);
  const totals = fin ? partnerPeriodTotals(fin.months, period, at) : null;
  const service = partnerServiceSummary(data, fin, at);
  const payouts = partnerPayoutSummary(fin, at);
  const paidToDate = partnerPaidToDate(fin);
  const dash = <span className="text-[#C7C7CC]">-</span>;
  const split = fin?.splitPct ?? data.partner.splitPct;

  return (
    <div className="space-y-6" data-testid="partner-overview">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <SummaryCard
          testId="partner-card-earnings"
          icon={DollarSign}
          tint="green"
          label="Earnings To Date"
          value={locked ? "Locked" : fin ? partnerUsd(paidToDate) : dash}
          sub={locked ? LOCK_NOTE : fin ? "Paid To Date" : ""}
          onView={locked ? undefined : () => onGo("earnings")}
        />
        <SummaryCard
          testId="partner-card-revenue"
          icon={Receipt}
          label="Revenue"
          value={locked ? "Locked" : totals ? partnerUsd(totals.share) : dash}
          sub={locked ? LOCK_NOTE : totals ? [totals.label, split ? `${split}% Share` : "Per Your Agreement", deltaLabel(totals.deltaPct)].filter(Boolean).join(" · ") : ""}
          onView={locked ? undefined : () => onGo("earnings")}
          control={locked ? undefined : <CardDropdown label="Period" value={period} options={PARTNER_PERIODS} onChange={setPeriod} />}
        />
        <SummaryCard
          testId="partner-card-vehicles"
          icon={Car}
          label="Vehicles"
          value={`${counts.rented} Of ${counts.total} Rented`}
          sub={[
            counts.listed ? `${counts.listed} Listed` : "",
            counts.preparing ? `${counts.preparing} Getting Ready` : "",
            counts.underReview ? `${counts.underReview} Under Review` : "",
          ].filter(Boolean).join(" · ") || (counts.total === 0 ? "Add Your First Vehicle" : "All Vehicles Rented")}
          onView={() => onGo("vehicles")}
        />
        <SummaryCard
          testId="partner-card-service"
          icon={Wrench}
          tint={service.inService.length > 0 ? "red" : "white"}
          label="Service"
          badge={service.inService.length}
          value={locked ? "Locked" : `${service.inService.length} In Service`}
          sub={locked ? LOCK_NOTE : loading ? "" : `${partnerUsd(service.costs)} Costs Last 90 Days`}
          onView={locked ? undefined : () => onGo("service")}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        <OverviewSection title="Payments" action={locked ? null : { label: "View All", onClick: () => onGo("earnings") }} testId="partner-overview-payouts">
          {locked ? (
            <EmptyNote><Lock className="mx-auto mb-2 h-4 w-4 text-[#D03020]" />{LOCK_NOTE}</EmptyNote>
          ) : (
            <>
              <FeedRow
                title="Next Payout"
                detail={payouts.next ? `For Period Ending ${portalDate(payouts.next.periodEnd)}` : payouts.estimate != null ? "Estimate For This Month" : "None Pending"}
                right={payouts.next ? partnerUsd(payouts.next.amount) : payouts.estimate != null ? partnerUsd(payouts.estimate) : dash}
              />
              <FeedRow
                title="Last Payout"
                detail={payouts.last ? `Paid ${portalDate(payouts.last.paidAt ?? payouts.last.periodEnd)}` : "None Yet"}
                right={payouts.last ? partnerUsd(payouts.last.amount) : dash}
              />
              {PARTNER_STRIPE_CONNECT_ENABLED && !data.partner.payoutsEnabled && (
                <FeedRow title="Bank Details" detail="Add Them To Get Paid" onClick={() => onGo("bank")} right="Add" />
              )}
            </>
          )}
        </OverviewSection>

        <OverviewSection title="Service" action={locked ? null : { label: "View All", onClick: () => onGo("service") }} testId="partner-overview-service">
          {locked ? (
            <EmptyNote>{LOCK_NOTE}</EmptyNote>
          ) : service.inService.length === 0 && service.recent.length === 0 ? (
            <EmptyNote>Nothing In Service</EmptyNote>
          ) : (
            <>
              {service.inService.map((v) => (
                <FeedRow key={v.id} title={v.label} detail="In Service Now" dot onClick={() => onGo("service")} />
              ))}
              {service.recent.map((r) => (
                <FeedRow key={r.id} title={`${r.label} · ${r.vehicleLabel}`} detail={portalDate(r.date)} right={partnerUsd(r.amount)} />
              ))}
            </>
          )}
        </OverviewSection>
      </div>

    </div>
  );
}
