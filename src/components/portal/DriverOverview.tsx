import { useState } from "react";
import { CalendarDays, Car, CreditCard, Wallet } from "lucide-react";
import { EmptyNote, FeedRow, OverviewSection, SummaryCard } from "@/components/portal/OverviewCards";
import { Thumbnail } from "@/components/Thumbnail";
import type { DriverOverview } from "@/lib/driver-overview";
import type { DriverDashboard } from "@/lib/portal.functions";
import { portalDate } from "@/lib/portal-topbar";
import { fmtDate } from "@/lib/date-format";

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Shared rounded vehicle photo that falls back to the published listing photo, then to an icon. */
function VehicleThumb({ photo, fallback }: { photo: string | null; fallback: string | null }) {
  const [src, setSrc] = useState(photo ?? fallback);
  if (!src) return <Car className="w-4 h-4" strokeWidth={1.75} />;
  return (
    <Thumbnail
      src={src}
      alt=""
      size="sm"
      onError={() => setSrc((cur) => (cur !== fallback && fallback ? fallback : null))}
    />
  );
}

/**
 * Driver portal Overview: My Vehicle, Next Payment, Balance and Weeks Rented,
 * then recent payments and documents. Notifications live only in the top bar
 * bell. Only the driver's own data.
 */
export function DriverOverviewPage({ overview, loading, payments, weeksRented, onNavigate }: {
  overview: DriverOverview | null;
  loading: boolean;
  payments: DriverDashboard["payments"];
  weeksRented?: { weeks: number; since: string | null } | null;
  onNavigate: (tab: string) => void;
}) {
  const o = overview;
  const dash = <span className="text-[#C7C7CC]">-</span>;
  const docs = o?.documents ?? [];
  const owes = o ? o.balance.status === "Due Now" || o.balance.status === "Past Due" : false;
  const canPay = Boolean(o && owes && o.balance.amount >= 0.5);

  return (
    <div className="space-y-6" data-testid="driver-overview">
      {o?.hasRental && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <SummaryCard
            testId="driver-card-vehicle"
            icon={Car}
            iconSlot={o.vehicle ? <VehicleThumb photo={o.vehicle.photo} fallback={o.vehicle.photoFallback} /> : undefined}
            label="My Vehicle"
            value={o.vehicle?.label ?? dash}
            sub={o.vehicle ? [o.vehicle.plate, o.vehicle.last6].filter(Boolean).join(" · ") || "Plate Coming Soon" : ""}
            onView={() => onNavigate("vehicle")}
          />
          <SummaryCard
            testId="driver-card-next"
            icon={CreditCard}
            label="Next Payment"
            value={o.nextPayment.amount != null ? usd(o.nextPayment.amount) : dash}
            sub={o.nextPayment.date ? `Due ${o.nextPayment.dateLabel}` : o.nextPayment.dateLabel}
            onView={() => onNavigate("payments")}
          />
          <SummaryCard
            testId="driver-card-due"
            icon={Wallet}
            tint={!o ? "white" : o.balance.status === "Past Due" ? "red" : owes ? "yellow" : "green"}
            label={o.balance.label}
            value={usd(o.balance.amount)}
            sub={
              <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>{o.balance.status}</span>
                {canPay && (
                  <button type="button" onClick={() => onNavigate("payments")} className="rounded-full bg-[#D03020] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-[#B5281A]">Pay Now</button>
                )}
              </span>
            }
            onView={() => onNavigate("payments")}
          />
          <SummaryCard
            testId="driver-card-weeks"
            icon={CalendarDays}
            label="Weeks Rented"
            value={weeksRented ? `${weeksRented.weeks}` : dash}
            sub={weeksRented?.since ? `Since ${fmtDate(weeksRented.since)}` : ""}
          />
        </div>
      )}

      <div className={`grid grid-cols-1 gap-4 ${o?.hasRental ? "lg:grid-cols-2" : ""}`}>
        {o?.hasRental && (
          <OverviewSection title="Recent Payments" action={{ label: "View All", onClick: () => onNavigate("payments") }} testId="driver-overview-payments">
            {payments.length === 0 ? (
              <EmptyNote>No Payments Yet</EmptyNote>
            ) : (
              payments.slice(0, 5).map((p) => (
                <FeedRow
                  key={p.id}
                  title={`${p.type.charAt(0).toUpperCase()}${p.type.slice(1)}`}
                  detail={p.paid_date ? `Paid ${portalDate(p.paid_date)}` : "Pending"}
                  right={usd(Number(p.amount))}
                  onClick={() => onNavigate("payments")}
                />
              ))
            )}
          </OverviewSection>
        )}
        <OverviewSection title="Documents" action={{ label: "View All", onClick: () => onNavigate("documents") }} testId="driver-overview-documents">
          {loading ? (
            <EmptyNote>Loading...</EmptyNote>
          ) : docs.length === 0 ? (
            <EmptyNote>All Documents Are Current</EmptyNote>
          ) : (
            docs.map((d) => <FeedRow key={d.id} title={d.label} detail={d.detail} dot onClick={() => onNavigate("documents")} />)
          )}
        </OverviewSection>
      </div>
    </div>
  );
}
