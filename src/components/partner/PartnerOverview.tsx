import { useState } from "react";
import { Car, DollarSign, Inbox, Lock, Receipt, UserRound, Wrench } from "lucide-react";
import { CardDropdown, EmptyNote, FeedRow, OverviewSection, SummaryCard } from "@/components/portal/OverviewCards";
import { resolvePhotoUrl } from "@/lib/photoUrl";
import type { PartnerFinancials, PartnerPortalData } from "@/lib/partner-portal.functions";
import type { PartnerPortalTab } from "@/lib/partner-portal-nav";
import {
  PARTNER_PERIODS,
  deltaLabel,
  partnerAlerts,
  partnerPayoutSummary,
  partnerPeriodTotals,
  partnerServiceSummary,
  partnerUsd,
  partnerVehicleCounts,
  type PartnerPeriodId,
} from "@/lib/partner-overview";
import { portalDate } from "@/lib/portal-topbar";

type Fin = PartnerFinancials | { locked: true } | null | undefined;

const LOCK_NOTE = "Unlocks At First Listing";

/**
 * Owner portal Overview (Dec 1, 2026): the back office Overview look, with what
 * an owner wants to know: rent collected, their share, vehicles, service and
 * their next payout. Everything comes from the portal data already loaded.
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
  const activity = partnerAlerts(data, fin, at).slice(0, 6);
  const dash = <span className="text-[#C7C7CC]">-</span>;
  const split = fin?.splitPct ?? data.partner.splitPct;

  return (
    <div className="space-y-6" data-testid="partner-overview">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <SummaryCard
          testId="partner-card-rent"
          icon={Receipt}
          tint="green"
          label="Rent Collected"
          value={locked ? "Locked" : totals ? partnerUsd(totals.gross) : dash}
          sub={locked ? LOCK_NOTE : totals ? (deltaLabel(totals.deltaPct) || "No Prior Period") : ""}
          onView={locked ? undefined : () => onGo("earnings")}
          control={locked ? undefined : <CardDropdown label="Period" value={period} options={PARTNER_PERIODS} onChange={setPeriod} />}
        />
        <SummaryCard
          testId="partner-card-share"
          icon={DollarSign}
          label="Your Share"
          value={locked ? "Locked" : totals ? partnerUsd(totals.share) : dash}
          sub={locked ? LOCK_NOTE : totals ? `${split ? `${split}% Of Rent` : "Per Your Agreement"} · Net ${partnerUsd(totals.net)}` : ""}
          onView={locked ? undefined : () => onGo("earnings")}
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <OverviewSection title="Payouts" action={locked ? null : { label: "View All", onClick: () => onGo("payouts") }} testId="partner-overview-payouts">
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
              {!data.partner.payoutsEnabled && (
                <FeedRow title="Bank Details" detail="Add Them To Get Paid" onClick={() => onGo("bank")} right="Add" />
              )}
            </>
          )}
        </OverviewSection>

        <OverviewSection title="Recent Activity" action={{ label: "Inbox", onClick: () => onGo("inbox") }} testId="partner-overview-activity">
          {activity.length === 0 ? (
            <EmptyNote>No Recent Activity</EmptyNote>
          ) : (
            activity.map((a) => (
              <FeedRow key={a.id} title={a.title} detail={[a.body, a.at ? portalDate(a.at) : ""].filter(Boolean).join(" · ")} dot={a.action} onClick={a.tab ? () => onGo(a.tab as PartnerPortalTab) : undefined} />
            ))
          )}
        </OverviewSection>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <OverviewSection title="My Vehicles" action={{ label: "View All", onClick: () => onGo("vehicles") }} testId="partner-overview-vehicles">
          {data.vehicles.length === 0 ? (
            <EmptyNote>No Vehicles Yet</EmptyNote>
          ) : (
            data.vehicles.slice(0, 5).map((v) => {
              const photo = resolvePhotoUrl(v.photoPath);
              const last6 = v.vin ? v.vin.slice(-6) : "";
              return (
                <button key={v.id} type="button" onClick={() => onGo("vehicles")} className="flex w-full items-center gap-3 border-b border-[#F4F4F6] px-4 py-3 text-left last:border-0 hover:bg-[#FAFAFB] sm:px-5">
                  <div className="h-10 w-14 shrink-0 overflow-hidden rounded-lg bg-[#F4F4F6]">
                    {photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : null}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-[#111114]">{v.label}</div>
                    <div className="truncate text-[11px] text-[#55555E]">{[v.plate, last6].filter(Boolean).join(" · ") || "No Plate Yet"}</div>
                  </div>
                  <span className="shrink-0 rounded-md bg-[#F4F4F6] px-2 py-0.5 text-[11px] text-[#55555E]">{v.statusLabel}</span>
                </button>
              );
            })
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

      <nav aria-label="Portal links" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3" data-testid="partner-overview-links">
        {([
          ["vehicles", "My Vehicles", Car],
          ["earnings", "Earnings", DollarSign],
          ["service", "Service", Wrench],
          ["payouts", "Payouts", Receipt],
          ["inbox", "Inbox", Inbox],
          ["account", "Account", UserRound],
        ] as const).map(([tab, label, Icon]) => (
          <button key={tab} type="button" onClick={() => onGo(tab)} className="flex min-w-0 items-center gap-2 rounded-xl border border-[#EDEDF0] bg-white px-3 py-3 text-left text-[13px] font-medium text-[#111114] hover:border-[#D03020]">
            <Icon className="h-4 w-4 shrink-0 text-[#55555E]" strokeWidth={1.75} />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
