import { createFileRoute, Link } from "@tanstack/react-router";
import { Shield, Wrench, Infinity as InfinityIcon, Briefcase, ArrowRight, CalendarDays, FileText, Zap, ClipboardCheck, KeyRound, DollarSign, Users, MapPin, LifeBuoy, ScanSearch, Wallet } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { isAvailableNowListing } from "@/lib/listing-availability";
import { SiteLayout } from "@/components/site/SiteLayout";
import { VehicleCard } from "@/components/site/VehicleCard";
import { MARKETING_FLEET, catalogCardModel, liveAvailabilityNote } from "@/lib/marketing-fleet";
import { FadeUp } from "@/components/site/FadeUp";
import { LocationsSection } from "@/components/site/LocationsSection";
import { ComparisonSection } from "@/components/site/ComparisonSection";
import { TrustedByDrivers } from "@/components/site/TrustedByDrivers";
import { GigLogoMarquee } from "@/components/site/GigLogoMarquee";
import { HeroQuoteBar } from "@/components/site/HeroQuoteBar";
import { StickyCallBar } from "@/components/site/StickyCallBar";
import { DEFAULT_BUSINESS_PHONE } from "@/lib/company";
import { LOGO_URL, OPENING_HOURS, ORG_ID, organizationNode, postalAddress, weeklyOffer } from "@/lib/public-seo";
import fleetPartnerBg from "@/assets/fleet-partner.jpg";
import { APPLICATION_RESUME_ENABLED } from "@/lib/application-resume-flag";
import { MIN_AGE_FAQ, MIN_RENTER_AGE } from "@/lib/renter-age";
import { ADDITIONAL_DRIVER_FAQ_ANSWER, ADDITIONAL_DRIVER_FAQ_QUESTION, ADDITIONAL_DRIVER_INSURANCE_LINE, ADDITIONAL_DRIVER_SHARE_LINE } from "@/lib/additional-driver-copy";

const FAQS = [
  { q: "What is required to get approved?", a: `You must be ${MIN_RENTER_AGE}+, hold a valid US driver's license for at least one year, and have a reasonably clean driving record. No credit check required.` },
  MIN_AGE_FAQ,
  { q: "Is a security deposit required?", a: "No. We do not collect a security deposit. We do keep a payment card on file for tolls, citations, damage, cleaning, and unpaid rent per your rental agreement." },
  { q: "Is insurance included?", a: "Yes. Insurance is included, with the policy in your name. One less bill to worry about." },
  { q: ADDITIONAL_DRIVER_FAQ_QUESTION, a: ADDITIONAL_DRIVER_FAQ_ANSWER },
  { q: "What is included in the weekly payment?", a: "Routine maintenance, unlimited miles, and 24/7 driver support. Insurance is included, with the policy in your name. One less bill to worry about. Gas and tolls are on you." },
  { q: "Can I drive for Uber, Lyft, and delivery apps?", a: "Most vehicles qualify for Uber and Lyft on the same car. DoorDash, Instacart, Uber Eats, and Amazon Flex are permitted. Some vehicles are delivery-focused, so each listing shows what it's approved for." },
  { q: "How quickly can I get approved?", a: "Most applications are reviewed the same day, with same-day pickup available." },
];

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    {
      ...organizationNode(),
      telephone: DEFAULT_BUSINESS_PHONE,
      logo: LOGO_URL,
    },
    {
      "@type": "AutoRental",
      "@id": "https://drivereal.com/#autorental",
      name: "REAL RENTALS",
      url: "https://drivereal.com",
      image: LOGO_URL,
      telephone: DEFAULT_BUSINESS_PHONE,
      email: "team@drivereal.com",
      parentOrganization: { "@id": ORG_ID },
      areaServed: { "@type": "AdministrativeArea", name: "Tampa Bay, FL" },
      address: postalAddress("Tampa", "FL"),
      openingHoursSpecification: OPENING_HOURS,
      makesOffer: weeklyOffer(350),
    },
    {
      "@type": "WebSite",
      "@id": "https://drivereal.com/#website",
      url: "https://drivereal.com",
      name: "REAL RENTALS",
      publisher: { "@id": "https://drivereal.com/#organization" },
    },
    {
      "@type": "FAQPage",
      mainEntity: FAQS.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
    {
      "@type": "HowTo",
      name: "How To Rent A Gig-Ready Vehicle From REAL RENTALS",
      description:
        "Four steps from booking to earning with a rideshare and delivery ready rental vehicle.",
      step: [
        { "@type": "HowToStep", position: 1, name: "Book Your Car", text: "Complete a 5-minute booking online from your phone." },
        { "@type": "HowToStep", position: 2, name: "Get Approved", text: "Most applications reviewed the same day. No credit check." },
        { "@type": "HowToStep", position: 3, name: "Pick Up Vehicle", text: "Schedule pickup, complete onboarding, and grab your keys." },
        { "@type": "HowToStep", position: 4, name: "Start Earning", text: "Drive Uber, Lyft, DoorDash or Instacart immediately." },
      ],
    },
  ],
};

function ContinueApplicationSlot() {
  const [banner, setBanner] = useState<ReactNode>(null);
  useEffect(() => {
    if (APPLICATION_RESUME_ENABLED !== true) return;
    let live = true;
    void import("@/lib/application-resume-client").then(async (mod) => {
      const draft = await mod.loadContinueDraft();
      if (!live || !draft) return;
      const ui = await import("@/components/site/ContinueApplicationBanner");
      if (!live) return;
      setBanner(<ui.ContinueApplicationBanner draft={draft} />);
    });
    return () => {
      live = false;
    };
  }, []);
  return banner;
}

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Weekly Car Rentals for Uber, Lyft & DoorDash in Tampa, FL | REAL RENTALS" },
      { name: "description", content: "Weekly car rentals for Uber, Lyft, DoorDash and gig drivers in Tampa, FL. Insurance included, unlimited miles, maintenance included, no deposit, and fast approval." },
      { property: "og:title", content: "Weekly Car Rentals for Uber, Lyft & DoorDash in Tampa, FL | REAL RENTALS" },
      { property: "og:description", content: "Weekly car rentals for Uber, Lyft, DoorDash and gig drivers in Tampa, FL. Insurance included, unlimited miles, maintenance included, no deposit, and fast approval." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://drivereal.com/" }],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify(STRUCTURED_DATA),
      },
    ],
  }),
  component: Index,
});

function Index() {
  // The fleet section is the marketing catalog, not live inventory. It used
  // to query vehicles_public for status = 'available' and render whatever
  // came back, which meant an empty operational table produced an empty grid
  // — every paid click landing on nothing. The catalog is static and always
  // renders; inventory is only allowed to add a line to it.
  const cards = useMemo(() => MARKETING_FLEET.map((v) => catalogCardModel(v)), []);
  // Body types of the units the back office currently marks available, and
  // nothing else. No row from this read reaches the grid; it can only add a
  // line beside the heading naming which categories are genuinely in stock.
  const [availableByCategory, setAvailableByCategory] = useState<Record<string, number>>({});
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let result = await supabase
          .from("vehicles_public")
          .select("body_type,status,available_from")
          .eq("status", "available");
        // Before the available_from migration the column is missing; fall
        // back to the plain status read.
        if (result.error) {
          result = (await supabase
            .from("vehicles_public")
            .select("body_type")
            .eq("status", "available")) as unknown as typeof result;
        }
        // A failure here is not a page failure. The grid has already
        // rendered; we simply say nothing about availability.
        const { data, error } = result;
        if (cancelled || error || !data) return;
        const tally: Record<string, number> = {};
        for (const row of data as Array<{ body_type: string | null; status?: string | null; available_from?: string | null }>) {
          // Upcoming cars (future available_from) are not available now.
          if (!isAvailableNowListing({ status: row.status ?? "available", available_from: row.available_from ?? null })) continue;
          const key = row.body_type;
          if (key) tally[key] = (tally[key] ?? 0) + 1;
        }
        setAvailableByCategory(tally);
      } catch {
        // Unreachable backend. Same answer: say nothing.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const availabilityNote = liveAvailabilityNote(availableByCategory);

  return (
    <SiteLayout>
      {APPLICATION_RESUME_ENABLED === true ? <ContinueApplicationSlot /> : null}
      <div id="quote">
      <HeroQuoteBar
        eyebrow="Rent. Drive. Earn."
        headline="Start Driving. Start Earning. This Week."
        subhead={
          <>
            {/* ~934px at md:text-xl. max-w-3xl (768px) wrapped "Tampa Bay area."
                onto a second line; xl:whitespace-nowrap keeps this sentence on
                one row from 1280px up, and it still wraps on narrower screens. */}
            <span className="xl:whitespace-nowrap">
              Weekly car rentals for Uber, Lyft, DoorDash and delivery work in{" "}
              <a href="/tampa" className="underline underline-offset-4 hover:text-white">Tampa, FL</a> and the Tampa Bay area.
            </span>
            <br />
            <span className="xl:whitespace-nowrap">
              Unlimited miles. Insurance included. Maintenance included. No deposit. Fast approval.
            </span>
          </>
        }
      />
      </div>


      <section className="bg-white py-8 md:py-10">
        <div className="container-real text-center">
          <div className="text-[11px] font-semibold tracking-[0.25em] text-real-red">Eligible To Drive For</div>
        </div>
        <GigLogoMarquee items={["Uber", "Lyft", "DoorDash", "Instacart", "Amazon Flex", "UberEats", "Grubhub"]} />
        <div className="container-real text-center">
          {/* Not whitespace-nowrap. This sentence is ~790px on one line, which
              made the whole homepage scroll sideways at 375px — measured
              identical on main, so pre-existing, but it is the page paid
              traffic lands on and the fix is one class. */}
          <p className="mt-5 text-xs leading-relaxed text-muted-foreground md:whitespace-nowrap">
            REAL RENTALS is not affiliated with Uber, Lyft, DoorDash, Instacart, or Amazon Flex. Platform eligibility may vary by location and platform rules.
          </p>
        </div>
      </section>

      <section className="bg-soft py-10 md:py-16">
        <div className="container-real">
          <FadeUp className="mb-6 flex items-end justify-between flex-wrap gap-4">
            <div>
              <div className="text-[11px] tracking-[0.25em] font-semibold text-real-red ">Featured Fleet</div>
              <h2 className="mt-3 text-3xl md:text-5xl">Vehicles Built For Gig Work.</h2>
              <p className="mt-3 text-muted-foreground leading-relaxed max-w-xl">
                Browse the types of vehicles we regularly offer. Availability changes daily.
              </p>
              {availabilityNote && (
                <p className="mt-2 text-sm font-medium text-real-red">{availabilityNote}</p>
              )}
            </div>
            <Link to="/fleet" className="text-sm underline-offset-4 hover:underline">View All →</Link>
          </FadeUp>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-7">
            {cards.map((model, i) => (
              <FadeUp key={model.key} delay={i * 60}>
                <VehicleCard model={model} />
              </FadeUp>
            ))}
          </div>
        </div>
      </section>

      <LocationsSection />

      <section className="container-real py-14 md:py-24">
        <FadeUp className="text-center mb-14 max-w-5xl mx-auto">
          <div className="text-[11px] tracking-[0.25em] font-semibold text-real-red ">How It Works</div>
          <h2 className="mt-3 text-3xl md:text-5xl">From Booking To Paycheck.</h2>
          <p className="mt-4 text-muted-foreground leading-relaxed md:whitespace-nowrap">Four simple steps. No credit check. No long wait. Get behind the wheel and start earning this week.</p>
        </FadeUp>
        <div className="relative">
          <div aria-hidden className="hidden md:block absolute top-8 left-[12%] right-[12%] h-px bg-gradient-to-r from-transparent via-real-red/30 to-transparent" />
          <div className="grid grid-cols-1 md:grid-cols-4 gap-6 md:gap-8 relative">
            {[
              { n: "01", I: FileText, t: "Book Your Car", d: "Complete a 5-minute booking online from your phone." },
              { n: "02", I: ClipboardCheck, t: "Get Approved", d: "Most applications reviewed the same day. No credit check." },
              { n: "03", I: KeyRound, t: "Pick Up Vehicle", d: "Schedule pickup, complete onboarding, and grab your keys." },
              { n: "04", I: Zap, t: "Start Earning", d: "Drive Uber, Lyft, DoorDash or Instacart immediately." },
            ].map((s, i) => (
              <FadeUp key={s.n} delay={i * 80}>
                <div className="group relative rounded-2xl bg-white p-7 h-full border border-border hover:border-real-red/40 hover:shadow-lg transition-all duration-300">
                  <div className="flex items-center justify-between">
                    <div className="relative inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-real-red/10 text-real-red transition-colors">
                      <s.I className="w-7 h-7" strokeWidth={1.75} />
                    </div>
                    <div className="text-5xl font-bold text-foreground/5 group-hover:text-real-red/20 transition-colors leading-none">{s.n}</div>
                  </div>
                  <div className="mt-6 text-real-red text-[11px] font-semibold tracking-[0.2em]">STEP {s.n}</div>
                  <div className="mt-2 text-xl font-semibold">{s.t}</div>
                  <div className="mt-2 text-muted-foreground text-sm leading-relaxed">{s.d}</div>
                </div>
              </FadeUp>
            ))}
          </div>
        </div>
        <FadeUp className="mt-12 text-center">
          <Link to="/apply" className="inline-flex items-center gap-2 rounded-lg bg-real-red text-white px-8 py-4 text-sm font-semibold hover:opacity-90 transition active:scale-95">
            Get My Quote <ArrowRight className="w-4 h-4" />
          </Link>
        </FadeUp>
      </section>

      <ComparisonSection />

      <TrustedByDrivers />

      <section className="bg-soft py-10 md:py-16">
        <div className="container-real">
          <FadeUp className="text-center mb-8">
            <h2 className="text-3xl md:text-5xl">Everything You Need. Nothing You Don't.</h2>
            <p className="mt-3 text-sm text-muted-foreground">{ADDITIONAL_DRIVER_SHARE_LINE}</p>
          </FadeUp>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {[
              { I: Wallet, t: "No Deposit", d: "$0 security deposit. We keep a payment card on file for tolls, citations, damage, cleaning, and unpaid rent per your rental agreement." },
              { I: Shield, t: "Insurance Included", d: ADDITIONAL_DRIVER_INSURANCE_LINE },
              { I: InfinityIcon, t: "Unlimited Miles", d: "Drive as much as gig work demands. Your unlimited miles terms are spelled out in your rental agreement." },
              { I: Wrench, t: "Maintenance Handled", d: "Routine maintenance is on us. You drive, we keep it running." },
              { I: Briefcase, t: "Built For Gig Work", d: "Uber, Lyft, DoorDash, Instacart, Amazon Flex and more." },
              { I: CalendarDays, t: "Weekly Payments", d: "Pay weekly rent on a schedule that fits your driving goals." },
            ].map((b, i) => (
              <FadeUp key={b.t} delay={i * 60}>
                <div className="rounded-2xl bg-white p-7 h-full border border-border">
                  <b.I className="w-6 h-6 text-real-red" strokeWidth={1.75} />
                  <div className="mt-5 text-lg font-semibold">{b.t}</div>
                  <div className="mt-2 text-sm text-muted-foreground leading-relaxed">{b.d}</div>
                </div>
              </FadeUp>
            ))}
          </div>
        </div>
      </section>

      <section className="relative isolate text-white overflow-hidden">
        <div
          aria-hidden
          className="absolute inset-0 -z-20 bg-cover bg-center"
          style={{ backgroundImage: `url(${fleetPartnerBg})` }}
        />
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-black via-black/90 to-black/60" />
        <div className="container-real py-16 md:py-24 grid grid-cols-1 lg:grid-cols-5 gap-10 items-center">
          <div className="lg:col-span-3">
            <FadeUp>
              <div className="text-[11px] tracking-[0.25em] font-semibold text-real-red ">Owner Program</div>
              <h2 className="mt-3 text-3xl md:text-5xl leading-tight">Turn Your Vehicle Into<br />Monthly Cash Flow.</h2>
              <p className="mt-5 text-white/80 leading-relaxed max-w-xl">
                <span className="font-semibold text-white">Own a vehicle?</span> Join the Real Rentals Owner Program and earn passive income by placing vehicles into our rideshare fleet.
              </p>
              <div className="mt-7 flex flex-col sm:flex-row gap-3">
                <Link to="/owners" className="inline-flex items-center justify-center rounded-lg bg-real-red text-white px-8 py-4 text-sm font-semibold hover:opacity-90 transition active:scale-95">
                  Become An Owner <ArrowRight className="w-4 h-4 ml-2" />
                </Link>
                <Link to="/owners" className="inline-flex items-center justify-center rounded-lg border border-white/30 text-white px-8 py-4 text-sm font-medium hover:bg-white/10 transition active:scale-95">
                  Learn About The Owner Program
                </Link>
              </div>
            </FadeUp>
          </div>
          <div className="lg:col-span-2">
            <FadeUp delay={80}>
              <div className="rounded-2xl bg-white/5 backdrop-blur-sm border border-white/10 p-6">
                <div className="text-[11px] tracking-wider text-white/60 font-semibold">We Handle Everything</div>
                <ul className="mt-4 grid grid-cols-1 gap-3 text-sm">
                  {[
                    { I: Users, t: "Driver Acquisition" },
                    { I: Shield, t: "Insurance Setup" },
                    { I: ScanSearch, t: "Screening" },
                    { I: DollarSign, t: "Collections" },
                    { I: MapPin, t: "Fleet Oversight" },
                    { I: Briefcase, t: "Fleet Management" },
                    { I: LifeBuoy, t: "Vehicle Support" },
                  ].map((x) => (
                    <li key={x.t} className="flex items-center gap-3">
                      <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-real-red/15 text-real-red">
                        <x.I className="w-4 h-4" strokeWidth={2} />
                      </span>
                      <span className="text-white/90">{x.t}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </FadeUp>
          </div>
        </div>
      </section>

      <section className="bg-soft py-10 md:py-16">
        <div className="container-real">
          <FadeUp className="text-center mb-8">
            <h2 className="text-3xl md:text-5xl">Questions, Answered.</h2>
          </FadeUp>
          <div className="max-w-3xl mx-auto divide-y divide-border bg-white rounded-2xl">
            {FAQS.map((f) => (
              <details key={f.q} className="group p-6">
                <summary className="cursor-pointer flex items-center justify-between text-base font-medium list-none">
                  {f.q}
                  <span className="text-muted-foreground group-open:rotate-45 transition-transform text-xl leading-none">+</span>
                </summary>
                <p className="mt-3 text-muted-foreground text-sm leading-relaxed">{f.a}</p>
              </details>
            ))}
          </div>
          <div className="mt-8 text-center">
            <Link to="/faq" className="text-sm underline-offset-4 hover:underline">See All FAQs →</Link>
          </div>
        </div>
      </section>

      <StickyCallBar
        onApplyClick={() =>
          document.getElementById("quote")?.scrollIntoView({ behavior: "smooth", block: "start" })
        }
      />
    </SiteLayout>
  );
}