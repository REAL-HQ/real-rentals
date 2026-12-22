import { createFileRoute } from "@tanstack/react-router";
import { SiteLayout } from "@/components/site/SiteLayout";
import { FadeUp } from "@/components/site/FadeUp";
import { MIN_AGE_FAQ, MIN_RENTER_AGE } from "@/lib/renter-age";
import { ADDITIONAL_DRIVER_FAQ_ANSWER, ADDITIONAL_DRIVER_FAQ_QUESTION } from "@/lib/additional-driver-copy";

const faqs = [
  MIN_AGE_FAQ,
  { q: "What is required to get approved?", a: `You must be ${MIN_RENTER_AGE}+, hold a valid US driver's license for at least one year, have a reasonably clean driving record, and a payment method for weekly rent. No credit check required.` },
  { q: "Is a security deposit required?", a: "No. We do not collect a security deposit. We do require a valid payment card on file to cover tolls, citations, damage, cleaning, and unpaid rent per your rental agreement." },
  { q: "What is included in the weekly payment?", a: "Routine maintenance, unlimited miles, and 24/7 driver support. Insurance is included, with the policy in your name. One less bill to worry about. You handle fuel and cleanliness." },
  { q: "Can I drive for Uber, Lyft, and delivery apps?", a: "Most vehicles qualify for Uber and Lyft on the same car. DoorDash, Instacart, Uber Eats, and Amazon Flex are permitted. Some vehicles are delivery-focused, so each listing shows what it's approved for." },
  { q: "Are maintenance and repairs included?", a: "Yes. Routine maintenance and most mechanical repairs are on us, including oil changes, brakes, tires, and scheduled service." },
  { q: "How quickly can I get approved?", a: "Most applications are reviewed the same day, and many drivers pick up the same day or within 24 to 48 hours of applying." },
  { q: "Is insurance included?", a: "Yes. Insurance is included, with the policy in your name. One less bill to worry about." },
  { q: ADDITIONAL_DRIVER_FAQ_QUESTION, a: ADDITIONAL_DRIVER_FAQ_ANSWER },
  { q: "Who pays for tolls and tickets?", a: "You do. Any tolls, tickets, or citations during your rental are your responsibility. Tolls are billed at the actual amount plus $4.95 per day a toll road is used, capped at $35 per 30-day period. You can avoid the toll fee by using your own SunPass or toll transponder. Tickets, citations, camera fines, and mailed notices carry an admin fee. Unpaid items are transferred to the driver on record per your rental agreement." },
  { q: "What happens if my vehicle needs repairs?", a: "Contact support, schedule a swap or service appointment, and we'll get you back on the road quickly. Most routine work is covered." },
  { q: "How do fleet owners earn money?", a: "Vehicle owners place vehicles into the Real Rentals fleet and earn passive monthly income. After expenses, rent collected is split 50/50, and our half is our management fee. We handle driver acquisition, screening, collections, fleet oversight, and maintenance." },
  { q: "How do I pay weekly rent?", a: "Rent is due weekly. You can pay through your payment link or your renter portal." },
  { q: "Can I take the car out of state?", a: "Limited out-of-state driving is allowed with prior approval. Unauthorized travel triggers a fee." },
];

export const Route = createFileRoute("/faq")({
  head: () => ({
    meta: [
      { title: "FAQ | REAL RENTALS" },
      { name: "description", content: "Answers about mileage, insurance included, the no-deposit policy, tolls, maintenance, payments, and platform deactivation." },
      { property: "og:title", content: "FAQ | REAL RENTALS" },
      { property: "og:description", content: "Everything you need to know before applying." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://drivereal.com/faq" }],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: faqs.map((f) => ({
            "@type": "Question",
            name: f.q,
            acceptedAnswer: { "@type": "Answer", text: f.a },
          })),
        }),
      },
    ],
  }),
  component: FAQ,
});

function FAQ() {
  return (
    <SiteLayout>
      <section className="container-real pt-16 md:pt-24 pb-12 text-center">
        <FadeUp>
          <div className="text-[11px] tracking-[0.25em] font-semibold text-real-red ">FAQ</div>
          <h1 className="mt-4 text-4xl md:text-6xl font-semibold">Questions, Answered.</h1>
        </FadeUp>
      </section>
      <section className="container-real pb-24">
        <FadeUp>
          <div className="max-w-3xl mx-auto divide-y divide-border rounded-2xl border border-border">
            {faqs.map((f) => (
              <details key={f.q} className="group p-6">
                <summary className="cursor-pointer flex items-center justify-between text-base font-medium list-none">
                  {f.q}
                  <span className="text-muted-foreground group-open:rotate-45 transition-transform text-2xl leading-none">+</span>
                </summary>
                <p className="mt-3 text-muted-foreground text-sm leading-relaxed">{f.a}</p>
              </details>
            ))}
          </div>
        </FadeUp>
      </section>
    </SiteLayout>
  );
}