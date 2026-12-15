import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Logo } from "@/components/site/Logo";
import { PickupPaymentThanks, type ThanksState } from "@/components/payment/PickupPaymentThanks";
import { getPaymentSuccess } from "@/lib/payment-success.functions";
import { isCheckoutSessionId } from "@/lib/payment-received";

/**
 * Where a renter lands after paying the balance due at pickup. The Checkout
 * success_url carries ?session_id=cs_… so the page can confirm the amount and
 * car. Without a session id (older links) it shows the same thank-you with
 * generic wording.
 */
export const Route = createFileRoute("/payment-success")({
  validateSearch: (s: Record<string, unknown>): { session_id?: string } => ({
    session_id: isCheckoutSessionId(s.session_id) ? s.session_id : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Payment Received | REAL RENTALS" },
      { name: "robots", content: "noindex, nofollow" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap",
      },
    ],
  }),
  component: PaymentSuccessPage,
});

function PaymentSuccessPage() {
  const { session_id } = Route.useSearch();
  const load = useServerFn(getPaymentSuccess);
  const [state, setState] = useState<ThanksState>(
    session_id ? { kind: "loading" } : { kind: "generic" },
  );

  useEffect(() => {
    if (!session_id) {
      setState({ kind: "generic" });
      return;
    }
    let live = true;
    setState({ kind: "loading" });
    load({ data: { sessionId: session_id } })
      .then((v) => {
        if (!live) return;
        if (v.ok) setState({ kind: "paid", view: v });
        else if (v.reason === "not_paid") setState({ kind: "not_paid" });
        else setState({ kind: "generic" });
      })
      .catch(() => {
        if (live) setState({ kind: "generic" });
      });
    return () => {
      live = false;
    };
  }, [session_id]);

  return (
    <div
      className="min-h-screen bg-[#FAFAFB]"
      style={{ fontFamily: "Inter, system-ui, sans-serif" }}
    >
      <header className="border-b border-[#EDEDF0] bg-white">
        <div className="max-w-3xl mx-auto px-5 h-16 flex items-center">
          <Logo />
        </div>
      </header>
      <main className="max-w-xl mx-auto px-4 py-8 sm:px-5 sm:py-14">
        <PickupPaymentThanks state={state} />
      </main>
    </div>
  );
}
