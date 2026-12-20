import { createFileRoute, Link } from "@tanstack/react-router";
import { SiteLayout } from "@/components/site/SiteLayout";
import { useBusinessPhone } from "@/lib/company.functions";
import { MIN_RENTER_AGE } from "@/lib/renter-age";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms Of Service | REAL RENTALS" },
      { name: "description", content: "The terms that govern your use of REAL RENTALS's website and rental application services." },
      { property: "og:title", content: "Terms Of Service | REAL RENTALS" },
      { property: "og:description", content: "The terms that govern your use of REAL RENTALS's website and rental application services." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://drivereal.com/terms" }],
  }),
  component: TermsPage,
});

function TermsPage() {
  const phone = useBusinessPhone();
  return (
    <SiteLayout>
      <section className="container-real py-14 md:py-20 max-w-3xl">
        <div className="text-[11px] font-semibold tracking-[0.25em] text-real-red">Legal</div>
        <h1 className="mt-3 text-4xl md:text-5xl font-semibold">Terms Of Service</h1>
        <p className="mt-3 text-sm text-muted-foreground">Last updated: November 2026</p>

        <div className="mt-10 space-y-8 text-foreground/85 leading-relaxed">
          <p>By accessing this website or submitting an application, you agree to these Terms of Service.</p>

          <div>
            <h2 className="text-xl font-semibold text-foreground">Eligibility</h2>
            <p className="mt-3">You must be at least {MIN_RENTER_AGE} years old and hold a valid U.S. driver's license to apply for a rental. Approval is subject to verification and vehicle availability.</p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground">Quotes And Applications</h2>
            <p className="mt-3">Quotes are estimates only and not a guarantee of approval, vehicle availability, or pricing. Final terms are provided in the rental agreement executed at pickup.</p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground">Platform Affiliation</h2>
            <p className="mt-3">REAL RENTALS is not affiliated with Uber, Lyft, DoorDash, Instacart, Amazon Flex, or any other gig platform. Platform eligibility depends on each platform's own rules.</p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground">Acceptable Use</h2>
            <p className="mt-3">You agree not to misuse this site, attempt to gain unauthorized access, or submit false information.</p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground">No Deposit & Card On File</h2>
            <p className="mt-3">REAL RENTALS does not collect a security deposit. By signing your rental agreement, you authorize REAL RENTALS to keep a valid payment card on file and to charge that card for tolls, tickets, citations, damage, cleaning, and unpaid rent incurred during your rental, as described in the Rental Agreement. The card on file is an incidentals authorization. It is not a deposit and is not pre-charged at booking. Payment card data is securely tokenized through our payment processor; raw card numbers are not stored by REAL RENTALS.</p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground">Tolls, Tickets & Charges</h2>
            <p className="mt-3">The renter is responsible for all tolls, tickets, citations, and traffic or parking violations incurred during the rental period. For any unpaid item, REAL RENTALS will identify the renter to the issuing authority under the rental agreement (in Florida, via the affidavit process under Fla. Stat. § 316.1001), transferring the citation to the renter. Tolls are billed at the actual amount plus $4.95 per day a toll road is used, capped at $35 per 30-day period. You can avoid the toll fee by using your own SunPass or toll transponder. An administrative fee applies to each ticket, citation, camera fine, or mailed notice. Fees are charged to the payment card on file as described in your rental agreement.</p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground">Insurance</h2>
            <p className="mt-3">Insurance is included. After you sign your rental contract, REAL RENTALS handles your insurance quote and sets up the policy, issued in your name. You do not need to bring or upload your own insurance to apply or to pick up the vehicle. The rental agreement is the contract for the rental. Ask our team before you sign if you want the current details.</p>
          </div>

          <div id="sms" className="scroll-mt-24">
            <h2 className="text-xl font-semibold text-foreground">SMS Text Messaging</h2>
            <ul className="mt-3 list-disc pl-6 space-y-1.5">
              <li>REAL RENTALS is the sender of these messages, from our business number {phone.display}.</li>
              <li>If you opt in, we send transactional and customer-care messages only: application status and required documents, rental details, payment and account reminders and receipts, vehicle pickup and return scheduling, maintenance and service, and replies to your support questions. We do not send marketing or promotional messages.</li>
              <li>Message frequency varies. Message and data rates may apply.</li>
              <li>Reply STOP to cancel at any time. Reply HELP for help, or call {phone.display} or email <a href="mailto:team@drivereal.com" className="text-real-red underline">team@drivereal.com</a>.</li>
              <li>Consent to receive text messages is optional and is not a condition of renting a vehicle or making any purchase.</li>
              <li>Carriers are not liable for delayed or undelivered messages. See our <Link to="/privacy" hash="sms" className="text-real-red underline">Privacy Policy</Link>.</li>
            </ul>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground">Disclaimers</h2>
            <p className="mt-3">The site is provided "as is" without warranties of any kind. To the maximum extent permitted by law, REAL RENTALS disclaims all liability for damages arising from your use of the site.</p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground">Changes</h2>
            <p className="mt-3">We may update these terms at any time. Continued use of the site after changes constitutes acceptance.</p>
          </div>

          <div>
            <h2 className="text-xl font-semibold text-foreground">Contact</h2>
            <p className="mt-3">Questions? See our <Link to="/privacy" className="text-real-red underline">Privacy Policy</Link> or email <a href="mailto:legal@drivereal.com" className="text-real-red underline">legal@drivereal.com</a>.</p>
          </div>
        </div>
      </section>
    </SiteLayout>
  );
}