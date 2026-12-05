import { PhoneLink } from "./PhoneLink";
import { Phone } from "lucide-react";
import { Link, useRouterState } from "@tanstack/react-router";
import { Check, Mail, Wrench, Infinity as InfinityIcon, Zap, Wallet, Shield } from "lucide-react";
import { Logo } from "./Logo";

const trustBar = [
  { label: "No Credit Check", Icon: Check },
  { label: "No Deposit", Icon: Wallet },
  { label: "Insurance Included", Icon: Shield },
  { label: "Unlimited Miles", Icon: InfinityIcon },
  { label: "Maintenance Included", Icon: Wrench },
  { label: "Same Day Approval", Icon: Zap },
];

const barText = "text-[13px] leading-5 text-[#d4d4d4] md:py-1";
const barLink =
  "inline-flex min-h-11 items-center gap-2 text-[13px] leading-5 text-[#d4d4d4] transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white md:min-h-0 md:py-1";

export function Footer() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const matches = useRouterState({ select: (s) => s.matches });
  const isOwners = pathname === "/owners";
  const isCity = matches.some((m) => m.routeId === "/$slug");
  return (
    <footer className={isOwners || isCity ? "" : "mt-24"}>
      {!isOwners && (
      <div className="border-y border-border bg-soft">
        <div className="container-real py-4 flex flex-wrap items-center justify-center gap-x-8 gap-y-2 text-xs md:text-sm text-foreground/80">
          {trustBar.map(({ label, Icon }) => (
            <span key={label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <Icon className="w-3.5 h-3.5 text-real-red" strokeWidth={2.25} />
              <span className="font-medium">{label}</span>
            </span>
          ))}
        </div>
      </div>
      )}
      {!(isOwners || isCity) && (
      <div className="bg-real-red text-white">
        <div className="container-real py-14 md:py-20 flex flex-col items-center gap-8 text-center">
          <div>
            <div className="text-3xl md:text-5xl font-semibold leading-tight">Need A Vehicle To Start Driving This Week?</div>
            <div className="mt-3 text-base md:text-lg text-white/90">Get A Quote In Minutes. Get Approved Fast. Start Earning.</div>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 shrink-0">
            <Link
              to="/apply"
              className="inline-flex items-center justify-center rounded-lg bg-white text-real-red px-10 py-5 text-base md:text-lg font-bold shadow-xl hover:scale-[1.03] hover:shadow-2xl transition active:scale-95 whitespace-nowrap"
            >
              Get My Quote →
            </Link>
            <Link
              to="/owners"
              className="inline-flex items-center justify-center rounded-lg border border-white/40 text-white px-6 py-3 text-sm font-medium hover:bg-white/10 transition active:scale-95"
            >
              Become An Owner
            </Link>
          </div>
        </div>
      </div>
      )}
      <div data-site-footer>
        <div className="h-12 bg-white" aria-hidden="true" />
        <div className="relative bg-[#0f0f0f]">
          <div className="absolute left-1/2 top-0 z-10 -translate-x-1/2 -translate-y-1/2">
            <Logo width={110} offset={false} />
          </div>
          <div className="container-real flex flex-col items-center gap-3 pb-8 pt-16 text-center md:flex-row md:items-start md:justify-between md:gap-16 md:pt-12 md:text-left">
            <div className="flex flex-col items-center gap-1.5 md:items-start">
              <div className={barText}>© 2026 REAL RENTALS. All Rights Reserved.</div>
              <Link to="/privacy" className={barLink}>Privacy Policy</Link>
              <Link to="/terms" className={barLink}>Terms Of Service</Link>
              <Link to="/sms-consent" className={barLink}>SMS Consent</Link>
            </div>
            <div className="flex flex-col items-center gap-1.5 md:items-end">
              <PhoneLink placement="footer" className={barLink}>
                {(display) => (
                  <>
                    <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    {display}
                  </>
                )}
              </PhoneLink>
              <a href="mailto:team@drivereal.com" className={barLink}>
                <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden />
                team@drivereal.com
              </a>
              <div className={barText}>Tampa, Florida</div>
              <div className={barText}>Mon–Fri, 9am – 5pm</div>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}