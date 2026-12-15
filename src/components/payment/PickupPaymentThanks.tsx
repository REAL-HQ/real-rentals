/**
 * Pickup payment confirmation card (pure: props in, no data reads).
 * Thanks the renter after the pickup balance, confirms the payment, and lists
 * what comes next now that they have the car.
 * Never shows a street address, never mentions autopay or a card on file,
 * never says "deposit".
 */
import type { ReactNode } from "react";
import { CalendarClock, CheckCircle2, LayoutDashboard, Phone, Wrench } from "lucide-react";
import {
  COMPANY_PHONE_DISPLAY,
  COMPANY_PHONE_E164,
  fmtPaidDate,
  money,
} from "@/lib/payment-received";
import { nextPaymentText, type PaymentSuccessView } from "@/lib/payment-success";

export type ThanksState =
  | { kind: "loading" }
  | { kind: "generic" }
  | { kind: "paid"; view: Extract<PaymentSuccessView, { ok: true }> }
  | { kind: "not_paid" };

const REMINDER = "We'll text you a reminder before each payment is due.";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 border-t border-[#E6E6EA] first-of-type:border-t-0">
      <span className="flex-1 text-[13px] text-[#55555E]">{label}</span>
      <span className="text-right text-[13px] font-semibold text-[#111114]">{children}</span>
    </div>
  );
}

export function PickupPaymentThanks({ state }: { state: ThanksState }) {
  if (state.kind === "loading") {
    return (
      <div
        data-testid="pickup-thanks-loading"
        className="rounded-xl border border-[#EDEDF0] bg-white p-8 text-center"
      >
        <p className="text-sm text-[#55555E]">Loading…</p>
      </div>
    );
  }
  const notPaid = state.kind === "not_paid";
  const paid = state.kind === "paid" ? state.view : null;
  const paidOn = paid ? fmtPaidDate(paid.paidAt) : null;
  const steps = [
    {
      icon: CalendarClock,
      title: "Next Payment",
      body: paid ? nextPaymentText(paid.nextPayment) : REMINDER,
    },
    {
      icon: Wrench,
      title: "Monthly Check-In",
      body: "Bring the car in once a month for a quick maintenance check. We'll text you to schedule it.",
    },
    {
      icon: LayoutDashboard,
      title: "Driver Portal",
      body: "See your rental, payments and documents anytime.",
    },
    { icon: Phone, title: "Need Help?", body: "Call or text us if anything comes up with the car." },
  ];

  return (
    <div
      data-testid="pickup-thanks"
      data-state={state.kind}
      className="rounded-xl border border-[#EDEDF0] bg-white px-5 pt-8 pb-7 text-center sm:px-6 md:px-9 md:pt-10 md:pb-8"
    >
      {notPaid ? null : (
        <CheckCircle2 className="mx-auto h-11 w-11 text-[#4CD964]" aria-hidden="true" />
      )}
      <h1
        className={`${notPaid ? "" : "mt-3"} text-2xl md:text-[28px] font-semibold tracking-tight text-[#111114]`}
      >
        {notPaid ? "Payment Not Confirmed" : "Thank You!"}
      </h1>
      <p className="mt-2 text-[15px] leading-snug text-[#55555E]">
        {notPaid
          ? "We couldn't confirm this payment yet. If you just paid, give it a minute and refresh this page."
          : "Thank you for renting with Real Rentals. Enjoy the ride."}
      </p>

      {paid ? (
        <section
          aria-labelledby="payment-heading"
          data-testid="pickup-thanks-receipt"
          className="mt-6 rounded-[10px] border border-[#EDEDF0] bg-[#F6F6F8] px-4 pt-4 pb-3.5 text-left"
        >
          <h2
            id="payment-heading"
            className="mb-2.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#8A8A93]"
          >
            Payment Received
          </h2>
          <Row label="Amount Paid">{money(paid.amount)}</Row>
          {paid.vehicle ? <Row label="Vehicle">{paid.vehicle}</Row> : null}
          {paidOn ? <Row label="Date">{paidOn}</Row> : null}
        </section>
      ) : state.kind === "generic" ? (
        <p
          data-testid="pickup-thanks-generic"
          className="mt-4 text-[15px] leading-snug text-[#28282E]"
        >
          Your payment was received.
        </p>
      ) : null}

      {notPaid ? null : (
        <section aria-labelledby="next-heading" className="mt-6 text-left">
          <h2 id="next-heading" className="mb-2 text-[15px] font-semibold text-[#111114]">
            Next Steps
          </h2>
          {steps.map((s, i) => (
            <div
              key={s.title}
              className={`flex gap-3 py-2.5 ${i ? "border-t border-[#EDEDF0]" : ""}`}
            >
              <div className="mt-px flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#D03020] text-white">
                <s.icon className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h3 className="text-sm font-semibold leading-tight text-[#111114]">{s.title}</h3>
                <p className="mt-0.5 text-[13px] leading-relaxed text-[#55555E]">{s.body}</p>
              </div>
            </div>
          ))}
        </section>
      )}

      <a
        data-testid="driver-portal"
        href="/login?role=driver"
        className="mt-5 inline-flex w-full items-center justify-center rounded-lg border border-[#D03020] bg-[#D03020] px-5 py-3 text-[15px] font-semibold text-white no-underline"
      >
        Driver Portal
      </a>

      <p className="mt-5 text-center text-[13px] leading-normal text-[#55555E]">
        <Phone className="mr-1 inline h-3.5 w-3.5 align-[-2px] text-[#D03020]" aria-hidden="true" />
        Questions? Call or text{" "}
        <a className="font-medium text-[#D03020]" href={`tel:${COMPANY_PHONE_E164}`}>
          {COMPANY_PHONE_DISPLAY}
        </a>
      </p>
    </div>
  );
}
