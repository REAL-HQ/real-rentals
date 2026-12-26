import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { getAgreementByToken, signAgreement, type SigningView } from "@/lib/agreements.functions";
import { recordReservationFeeSmsConsent } from "@/lib/sms-consent-signing.functions";
import { Logo } from "@/components/site/Logo";
import { layoutToText } from "@/lib/agreement-layout";
import { SigningPanel } from "@/components/esign/SigningPanel";
import type { SigningAdoption } from "@/lib/signature-adoption";
import { CheckCircle2, ShieldCheck, Loader2 } from "lucide-react";
import { ReservationFeeNextStep } from "@/components/esign/ReservationFeeNextStep";
import { StandaloneDocumentView } from "@/components/esign/StandaloneDocumentView";
import type { ReservationFeeSigningStep } from "@/lib/reservation-fee";
import { signSessionId } from "@/lib/agreement-opens";
import { STATUS_COLORS } from "@/lib/status-colors";
import { CAR_TAKEN_SIGN_MESSAGE } from "@/lib/first-to-pay";

export const Route = createFileRoute("/sign/$token")({
  head: () => ({
    meta: [
      { title: "Sign Your Rental Agreement — REAL RENTALS" },
      { name: "description", content: "Review and electronically sign your REAL RENTALS vehicle rental agreement." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Sign Your Rental Agreement — REAL RENTALS" },
      { property: "og:description", content: "Review and electronically sign your REAL RENTALS vehicle rental agreement." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SignPage,
});

function SignPage() {
  const { token } = Route.useParams();
  const fetchAgreement = useServerFn(getAgreementByToken);
  const submitSign = useServerFn(signAgreement);
  const recordFeeConsent = useServerFn(recordReservationFeeSmsConsent);

  const [loading, setLoading] = useState(true);
  const [agreement, setAgreement] = useState<SigningView>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [awaitingOthers, setAwaitingOthers] = useState(false);
  // Set only from the server's answer after signing; never from the URL.
  const [portalAccess, setPortalAccess] = useState(false);
  // The $50 Reservation Fee step, from the server's answer after signing only.
  const [feeStep, setFeeStep] = useState<ReservationFeeSigningStep | null>(null);
  const [smsChecked, setSmsChecked] = useState(false);
  const [feeSms, setFeeSms] = useState<{ needed: boolean; ticket: string | null }>({ needed: false, ticket: null });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    // A per-tab id so a refresh within two minutes counts as one open (t854u).
    const session = signSessionId(typeof window !== "undefined" ? window.sessionStorage : null);
    fetchAgreement({ data: { token, session } })
      .then((a) => {
        if (!active) return;
        setAgreement(a);
        if (a?.driver_name) setName(a.driver_name);
        if (a?.status === "signed") setDone(true);
      })
      .catch(() => setAgreement(null))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function onSign(v: { signerName: string; adoption: SigningAdoption }) {
    setError(null);
    setBusy(true);
    try {
      const res = await submitSign({
        data: {
          token,
          signerName: v.signerName,
          agree: true,
          adoption: v.adoption,
          ...(agreement?.source !== "standalone" && agreement?.sms_consent_needed ? { smsConsent: smsChecked } : {}),
        },
      });
      setAwaitingOthers((res as { awaitingOthers?: boolean })?.awaitingOthers === true);
      setPortalAccess(res?.portalAccess === true);
      setFeeStep((res as any)?.reservationFee ?? null);
      setSmsChecked(false);
      setFeeSms({
        needed: (res as { smsConsentNeeded?: boolean })?.smsConsentNeeded === true,
        ticket: (res as { smsConsentTicket?: string | null })?.smsConsentTicket ?? null,
      });
      setDone(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e: any) {
      setError(e?.message || "We couldn't record your signature. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAFAFB]">
      <header className="border-b border-[#EDEDF0] bg-white">
        <div className="max-w-3xl mx-auto px-5 h-16 flex items-center justify-between">
          <Logo />
          <span className="text-[12px] text-[#55555E] flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4" /> Secure signing
          </span>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-5 py-10">
        {loading ? (
          <div className="flex items-center gap-2 text-[#55555E] text-sm">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading your agreement…
          </div>
        ) : !agreement ? (
          /*
           * One answer for every link the server cannot open: already signed
           * (signing clears the link), replaced by a resend, cancelled, or
           * never valid. The server returns the same null for all of them, so
           * this page reveals nothing about whether an agreement exists. A
           * driver who has signed is pointed to the portal, where their own
           * sign-in shows the signed copy; the cleared link is never used as
           * a credential again.
           */
          <div className="rounded-xl border border-[#EDEDF0] bg-white p-8 text-center">
            <h1 className="text-xl font-semibold text-[#111114]">This Link Is No Longer Active</h1>
            <p className="mt-2 text-sm text-[#55555E]">
              This agreement has already been signed, or the link has expired or been replaced. If you've signed, sign in to your driver portal to view your signed copy.
            </p>
            <a
              href="/portal"
              className="inline-block mt-5 rounded-lg bg-[#D03020] text-white text-sm font-semibold px-5 py-2.5"
            >
              Sign In To Your Portal
            </a>
            <p className="mt-4 text-sm text-[#55555E]">
              Still need to sign? Contact our team at{" "}
              <a className="text-[#D03020] font-medium" href="mailto:team@drivereal.com">team@drivereal.com</a> and we'll send a new link.
            </p>
          </div>
        ) : agreement.car_taken && !done ? (
          <div className="rounded-xl border border-[#EDEDF0] bg-white p-8 text-center">
            <h1 className="text-xl font-semibold text-[#111114]">Car No Longer Available</h1>
            <p className="mt-2 text-sm text-[#55555E]">{CAR_TAKEN_SIGN_MESSAGE}</p>
          </div>
        ) : agreement.expired && !done ? (
          <div className="rounded-xl border border-[#EDEDF0] bg-white p-8 text-center">
            <h1 className="text-xl font-semibold text-[#111114]">This Signing Link Has Expired</h1>
            <p className="mt-2 text-sm text-[#55555E]">
              For your security, signing links expire. Email{" "}
              <a className="text-[#D03020] font-medium" href="mailto:team@drivereal.com">team@drivereal.com</a> and we'll send a fresh one.
            </p>
          </div>
        ) : done ? (
          <div className="rounded-xl border border-[#EDEDF0] bg-white p-8 text-center">
            <CheckCircle2 className="w-10 h-10 mx-auto" style={{ color: STATUS_COLORS.green }} />
            <h1 className="mt-3 text-xl font-semibold text-[#111114]">{awaitingOthers ? "Your Signature Is Saved" : agreement?.source === "standalone" ? "Document Signed" : "Agreement Signed"}</h1>
            {awaitingOthers ? (
              <p className="mt-2 text-sm text-[#55555E]">The agreement is signed once every driver has signed. The reservation fee comes after that, and insurance is added after the fee is paid.</p>
            ) : null}
            {feeStep && !awaitingOthers ? (
              <ReservationFeeNextStep
                step={feeStep}
                smsConsent={feeSms.needed && feeSms.ticket ? {
                  checked: smsChecked,
                  onChange: setSmsChecked,
                  onCommit: async (checked) => {
                    await recordFeeConsent({ data: { ticket: feeSms.ticket as string, consent: checked } });
                  },
                } : null}
              />
            ) : null}
            {awaitingOthers ? null : portalAccess ? (
              <>
                <p className="mt-2 text-sm text-[#55555E]">
                  Thank you. Your signed copy is saved to your driver file and available in your portal.
                </p>
                <a
                  href="/portal"
                  className="inline-block mt-5 rounded-lg bg-[#D03020] text-white text-sm font-semibold px-5 py-2.5"
                >
                  Go To Your Portal
                </a>
              </>
            ) : agreement?.source === "standalone" ? (
              <p className="mt-2 text-sm text-[#55555E]">
                {agreement?.from_documents
                  ? "Thank you. Your signed copy is saved, and a copy is being emailed to you."
                  : "Thank you. Your signed copy is saved, and it is being emailed to the insurer with you copied."}
              </p>
            ) : (
              <>
                <p className="mt-2 text-sm text-[#55555E]">
                  Thank you. Your signed copy has been securely saved to your driver file.
                </p>
                <p className="mt-1 text-sm text-[#55555E]">
                  We'll send you access to your driver portal when your account is ready.
                </p>
              </>
            )}
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-semibold text-[#111114]">{agreement.title}</h1>
            <p className="mt-1 text-sm text-[#55555E]">
              {agreement.source === "standalone"
                ? "Review the document, then adopt your signature below."
                : "Please read the agreement carefully, then adopt your signature and initials below."}
            </p>

            {agreement.source === "standalone" && agreement.source_pdf ? (
              <StandaloneDocumentView source={agreement.source_pdf} />
            ) : (
              <div className="mt-5 rounded-xl border border-[#EDEDF0] bg-white p-6 max-h-[60vh] overflow-y-auto">
                <pre className="whitespace-pre-wrap font-sans text-[13.5px] leading-6 text-[#28282E]">{layoutToText(agreement.body)}</pre>
              </div>
            )}

            <div className="mt-5">
              <SigningPanel
                body={agreement.body}
                defaultName={name}
                companySigner={agreement.company_signer_name}
                busy={busy}
                error={error}
                document={agreement.source === "standalone"}
                smsConsent={agreement.source !== "standalone" && agreement.sms_consent_needed ? { checked: smsChecked, onChange: setSmsChecked } : null}
                onSubmit={onSign}
              />
            </div>
          </>
        )}
      </main>
    </div>
  );
}
