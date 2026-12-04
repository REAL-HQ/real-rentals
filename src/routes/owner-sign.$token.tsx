import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/site/Logo";
import { layoutToText } from "@/lib/agreement-layout";
import { SigningPanel } from "@/components/esign/SigningPanel";
import type { SigningAdoption } from "@/lib/signature-adoption";
import { getOwnerAgreementByToken, signOwnerAgreement, type OwnerSigningView } from "@/lib/owner-agreement.functions";

export const Route = createFileRoute("/owner-sign/$token")({
  head: () => ({
    meta: [
      { title: "Sign Your Owner Agreement | REAL RENTALS" },
      { name: "description", content: "Review and electronically sign your REAL RENTALS vehicle management agreement." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: OwnerSignPage,
});

function OwnerSignPage() {
  const { token } = Route.useParams();
  const fetchFn = useServerFn(getOwnerAgreementByToken);
  const signFn = useServerFn(signOwnerAgreement);
  const [loading, setLoading] = useState(true);
  const [ag, setAg] = useState<OwnerSigningView>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const valid = /^[0-9a-f]{64}$/.test(token);
    (valid ? fetchFn({ data: { token } }) : Promise.resolve(null))
      .then((a) => { if (active) { setAg(a); if (a?.status === "signed") setDone(true); } })
      .catch(() => active && setAg(null))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function onSign(v: { signerName: string; adoption: SigningAdoption }) {
    setError(null);
    setBusy(true);
    try {
      await signFn({ data: { token, signerName: v.signerName, agree: true, adoption: v.adoption } });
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
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-5">
          <Logo />
          <span className="flex items-center gap-1.5 text-[12px] text-[#55555E]"><ShieldCheck className="h-4 w-4" /> Secure Signing</span>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-10">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-[#55555E]"><Loader2 className="h-4 w-4 animate-spin" /> Loading your agreement…</div>
        ) : !ag ? (
          <div className="rounded-xl border border-[#EDEDF0] bg-white p-8 text-center" data-testid="owner-sign-inactive">
            <h1 className="text-xl font-semibold text-[#111114]">This Link Is No Longer Active</h1>
            <p className="mt-2 text-sm text-[#55555E]">This agreement has already been signed, or the link has expired or been replaced. If you've signed, sign in to your owner portal to view your signed copy.</p>
            <a href="/login" className="mt-5 inline-block rounded-lg bg-[#D03020] px-5 py-2.5 text-sm font-semibold text-white">Sign In</a>
          </div>
        ) : ag.expired && !done ? (
          <div className="rounded-xl border border-[#EDEDF0] bg-white p-8 text-center">
            <h1 className="text-xl font-semibold text-[#111114]">This Signing Link Has Expired</h1>
            <p className="mt-2 text-sm text-[#55555E]">Email <a className="font-medium text-[#D03020]" href="mailto:team@drivereal.com">team@drivereal.com</a> and we'll send a new one.</p>
          </div>
        ) : done ? (
          <div className="rounded-xl border border-[#EDEDF0] bg-white p-8 text-center" data-testid="owner-sign-done">
            <CheckCircle2 className="mx-auto h-10 w-10 text-[#4CD964]" />
            <h1 className="mt-3 text-xl font-semibold text-[#111114]">Agreement Signed</h1>
            <p className="mt-2 text-sm text-[#55555E]">Thank you. Your signed copy is saved and available in your owner portal.</p>
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-semibold text-[#111114]">{ag.title}</h1>
            <p className="mt-1 text-sm text-[#55555E]">Please read the agreement carefully, then adopt your signature and initials below.</p>
            <div className="mt-5 max-h-[60vh] overflow-y-auto rounded-xl border border-[#EDEDF0] bg-white p-6">
              <pre className="whitespace-pre-wrap font-sans text-[13.5px] leading-6 text-[#28282E]">{layoutToText(ag.body).replace("Renter and REAL RENTALS representative signatures", "Owner and REAL RENTALS representative signatures")}</pre>
            </div>
            <div className="mt-5">
              <SigningPanel body={ag.body} defaultName={ag.signerName ?? ""} companySigner={ag.companySigner} busy={busy} error={error} agreementNoun="owner agreement" onSubmit={onSign} />
            </div>
          </>
        )}
      </main>
    </div>
  );
}
