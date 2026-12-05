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

const columnLink =
  "text-sm text-[#6b7280] transition-colors hover:text-[#111111] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]";
const barLink =
  "inline-flex min-h-11 items-center gap-2 text-[13px] text-[#f2f2f2] transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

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
      <div data-site-footer className="bg-white">
        <div className="container-real pb-20 pt-16 text-center md:pb-24 md:pt-20 md:text-left">
          <div className="mx-auto grid max-w-5xl grid-cols-1 gap-12 md:grid-cols-3 md:gap-x-16">
            <p className="mx-auto max-w-xs text-sm leading-relaxed text-[#6b7280] md:mx-0">
              Rideshare-Ready Vehicles For Uber,<br />Lyft, DoorDash & Delivery Work.
            </p>
            <div>
              <div className="mb-4 text-[15px] font-bold text-[#111111]">Contact</div>
              <ul className="space-y-3 text-sm leading-6 text-[#6b7280]">
                <li>Tampa, Florida</li>
                <li>Mon–Fri, 9am – 5pm</li>
              </ul>
            </div>
            <ul className="space-y-3">
              <li><Link to="/privacy" className={columnLink}>Privacy Policy</Link></li>
              <li><Link to="/terms" className={columnLink}>Terms Of Service</Link></li>
              <li><Link to="/sms-consent" className={columnLink}>SMS Consent</Link></li>
            </ul>
          </div>
        </div>
        <div className="relative bg-[#0f0f0f] text-[#f2f2f2]">
          <div className="absolute left-1/2 top-0 z-10 -translate-x-1/2 -translate-y-1/2">
            <Logo width={110} offset={false} />
          </div>
          <div className="container-real flex flex-col items-center gap-1 pb-8 pt-16 text-center md:min-h-[96px] md:flex-row md:items-center md:justify-between md:gap-8 md:py-0 md:pt-0 md:text-left">
            <div className="text-[13px] text-[#e4e4e4]">© 2026 REAL RENTALS. All Rights Reserved.</div>
            <div className="flex flex-col items-center lg:flex-row lg:gap-6">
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
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}