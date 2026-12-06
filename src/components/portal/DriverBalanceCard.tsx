import { Button } from "@/components/ui/button";
import { FlatCard } from "@/components/portal/ui";
import type { DriverBalanceSummary } from "@/lib/driver-balance";
import { portalDate } from "@/lib/portal-topbar";

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/**
 * Balance summary on the driver home. The figures are a DriverBalanceSummary
 * from the shared ledger. Pay Now opens the existing Payments pay flow.
 * View Activity opens that same page, where payment history already lives.
 */
export function DriverBalanceCard({
  summary,
  canPay,
  onPay,
  onActivity,
}: {
  summary: DriverBalanceSummary;
  canPay: boolean;
  onPay: () => void;
  onActivity: () => void;
}) {
  const next = summary.nextPayment;
  return (
    <div data-testid="driver-balance-card">
      <FlatCard padded={false} className="p-5 sm:p-6">
        <p className="text-[13px] font-medium text-[#55555E]">Balance Due Now</p>
        <p className="mt-1 text-[32px] font-semibold leading-none tracking-tight text-[#111114] tabular-nums sm:text-[40px]">
          {usd(summary.balanceDueNow)}
        </p>
        {summary.items.length > 0 && (
          <ul className="mt-4 space-y-2">
            {summary.items.map((line, index) => (
              <li key={`${line.label}-${index}`} className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="text-[#55555E]">{line.label}</span>
                <span className="tabular-nums text-[#111114]">{usd(line.amount)}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-[#EDEDF0] pt-4">
          <div>
            <p className="text-[13px] text-[#55555E]">Next Payment</p>
            <p className="mt-1 text-[18px] font-semibold tabular-nums text-[#111114]">
              {next ? usd(next.amount) : "-"}
            </p>
            <p className="mt-0.5 text-[13px] text-[#55555E]">{next ? `Due ${portalDate(next.date)}` : ""}</p>
          </div>
          <div>
            <p className="text-[13px] text-[#55555E]">Credits</p>
            <p className="mt-1 text-[18px] font-semibold tabular-nums text-[#111114]">{usd(summary.creditsTotal)}</p>
            {summary.credits.length > 0 && (
              <ul className="mt-1 space-y-0.5">
                {summary.credits.map((line, index) => (
                  <li key={`${line.label}-${index}`} className="text-[13px] text-[#55555E]">
                    {line.label}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {canPay && (
          <Button
            type="button"
            onClick={onPay}
            data-testid="driver-balance-pay"
            className="mt-5 h-12 w-full bg-[#D03020] text-base font-semibold text-white hover:bg-[#B5281A]"
          >
            Pay Now
          </Button>
        )}
        <button
          type="button"
          onClick={onActivity}
          data-testid="driver-balance-activity"
          className="mt-1 flex min-h-11 w-full items-center justify-center text-[13px] font-medium text-[#55555E] hover:text-[#111114]"
        >
          View Activity
        </button>
      </FlatCard>
    </div>
  );
}
