import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { layoutToText } from "@/lib/agreement-layout";
import { SigningPanel } from "@/components/esign/SigningPanel";
import { getMyOwnerAgreements, signMyOwnerAgreement, getOwnerAgreementPdf } from "@/lib/owner-agreement.functions";
import { useViewOnly } from "@/components/portal/view-as-context";

/**
 * Owner portal: the owner's agreements. An unsigned one can be read and signed
 * here (portal session, ownership checked on the server); a signed one offers
 * its saved PDF. Renders nothing when there are none (or in View As preview).
 */
export function OwnerAgreementsCard({ preview: previewProp = false }: { preview?: boolean }) {
  // Any staff View As (Demo Owner included) is read-only: never load or sign the signed-in login's own agreements here.
  const viewOnly = useViewOnly();
  const preview = previewProp || viewOnly;
  const fetchFn = useServerFn(getMyOwnerAgreements);
  const signFn = useServerFn(signMyOwnerAgreement);
  const pdfFn = useServerFn(getOwnerAgreementPdf);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["owner", "agreements"], queryFn: () => fetchFn(), enabled: !preview, retry: false });
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = q.data ?? [];
  if (preview || !rows.length) return null;

  return (
    <section className="mb-6 rounded-2xl border border-border bg-white p-5" data-testid="owner-agreements-card">
      <h2 className="text-base font-semibold">Agreement</h2>
      <ul className="mt-3 space-y-3">
        {rows.map((r) => (
          <li key={r.id} className="rounded-xl bg-soft p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex-1">
                <div className="font-medium">{r.title}</div>
                <div className="text-xs text-muted-foreground">{r.agreementNumber ?? ""}</div>
              </div>
              {r.status === "signed" ? (
                <>
                  <span className="rounded-full bg-[rgba(76,217,100,0.14)] px-2 py-0.5 text-[11px] font-medium text-[#1F7F36]">Signed</span>
                  {r.archived && (
                    <button type="button" className="rounded-md border border-border bg-white px-3 py-1.5 text-xs" onClick={async () => {
                      try {
                        const f = await pdfFn({ data: { agreementId: r.id } });
                        const bin = atob(f.base64); const bytes = new Uint8Array(bin.length);
                        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                        const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
                        const a = document.createElement("a"); a.href = url; a.download = f.fileName; a.click();
                        setTimeout(() => URL.revokeObjectURL(url), 60_000);
                      } catch (e: any) { toast.error(e?.message || "Could not download"); }
                    }}>Download</button>
                  )}
                </>
              ) : r.expired ? (
                <span className="text-xs text-muted-foreground">Link expired. Email team@drivereal.com for a new one.</span>
              ) : (
                <button type="button" className="rounded-md bg-[#D03020] px-3 py-1.5 text-xs font-medium text-white" onClick={() => setOpenId(openId === r.id ? null : r.id)}>{openId === r.id ? "Close" : "Review And Sign"}</button>
              )}
            </div>
            {openId === r.id && r.body && (
              <div className="mt-4">
                <div className="max-h-[50vh] overflow-y-auto rounded-xl border border-border bg-white p-4">
                  <pre className="whitespace-pre-wrap font-sans text-[13px] leading-6">{layoutToText(r.body).replace("Renter and REAL RENTALS representative signatures", "Owner and REAL RENTALS representative signatures")}</pre>
                </div>
                <div className="mt-4">
                  <SigningPanel body={r.body} defaultName={r.signerName ?? ""} companySigner={r.companySigner} busy={busy} error={error} agreementNoun="owner agreement"
                    onSubmit={async (v) => {
                      setBusy(true); setError(null);
                      try {
                        await signFn({ data: { agreementId: r.id, signerName: v.signerName, agree: true, adoption: v.adoption } });
                        toast.success("Agreement signed");
                        setOpenId(null);
                        await qc.invalidateQueries({ queryKey: ["owner", "agreements"] });
                      } catch (e: any) { setError(e?.message || "Could not record your signature"); }
                      finally { setBusy(false); }
                    }} />
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
