import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  OWNER_TERM_FIELDS,
  defaultOwnerTerms,
  ownerDateLabel,
  ownerFormProblems,
  ownerSharePct,
  ownerStatusLabel,
  type OwnerAgreementForm,
  type OwnerTerms,
  type OwnerVehicle,
} from "@/lib/owner-agreement";
import { DOCUMENT_TEMPLATES } from "@/lib/document-templates";
import {
  previewOwnerAgreement,
  sendOwnerAgreement,
  listOwnerAgreementsFn,
  getOwnerAgreementLink,
  emailOwnerAgreementLink,
  voidOwnerAgreement,
  retryOwnerAgreementArchive,
  getOwnerAgreementPdf,
  type OwnerAgreementRow,
} from "@/lib/owner-agreement.functions";

type OwnerOption = { id: string; name: string; email: string | null; phone: string | null; business_name?: string | null; address_line1?: string | null; address_line2?: string | null; city?: string | null; state?: string | null; postal_code?: string | null };

const input = "w-full rounded-md border border-border bg-white px-3 py-2 text-sm";
const label = "text-[11px] font-semibold text-[#55555E]";

function todayEt(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

function emptyVehicle(): OwnerVehicle {
  return { vehicleId: null, yearMakeModel: "", color: "", vin: "", plate: "" };
}

function addressOf(o: OwnerOption): string {
  const cityLine = [o.city, [o.state, o.postal_code].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [o.address_line1, o.address_line2, cityLine].filter(Boolean).join(", ");
}

function openPdf(base64: string, fileName?: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  if (fileName) {
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
  } else window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function StatusBadge({ status, archiveStatus }: { status: string; archiveStatus?: string | null }) {
  const text = ownerStatusLabel(status, archiveStatus);
  const tone = text.startsWith("Signed") ? "bg-[#E8F5EE] text-[#127A3E]" : text === "Voided" ? "bg-[#F4F4F6] text-[#55555E]" : text === "Viewed" ? "bg-[#EAF1FF] text-[#1D4ED8]" : "bg-[#FFF5E5] text-[#9A5B00]";
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${tone}`}>{text}</span>;
}

/**
 * Admin Documents: pick a template, fill the blanks, name who it goes to,
 * preview, then Send. Owner Agreement is built here; the rental agreement,
 * swap addendum and uploaded PDFs keep their existing send paths (listed with
 * where to send them) so rental flows are unchanged.
 */
export function DocumentsPanel() {
  const [template, setTemplate] = useState<string | null>(null);
  const [owners, setOwners] = useState<OwnerOption[]>([]);
  const [rows, setRows] = useState<OwnerAgreementRow[]>([]);
  const listFn = useServerFn(listOwnerAgreementsFn);
  const presetPartner = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("partner") : null;

  async function reload() {
    try {
      setRows(await listFn({ data: {} }));
    } catch {
      setRows([]);
    }
  }
  useEffect(() => {
    supabase.from("partners").select("id,name,email,phone,business_name,address_line1,address_line2,city,state,postal_code").order("name")
      .then(({ data }) => setOwners((data as OwnerOption[] | null) ?? []));
    void reload();
    if (presetPartner) setTemplate("owner_agreement");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-6" data-testid="documents-panel">
      <section>
        <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Templates</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {DOCUMENT_TEMPLATES.map((t) => (
            <div key={t.id} className={`rounded-xl border bg-white p-4 ${template === t.id ? "border-[#D03020]" : "border-border"}`} data-testid={`doc-template-${t.id}`}>
              <div className="font-medium">{t.label}</div>
              <p className="mt-1 text-xs text-muted-foreground">{t.description}</p>
              {t.sendHere ? (
                <button type="button" onClick={() => setTemplate(t.id)} className="mt-3 rounded-md bg-[#D03020] px-3 py-1.5 text-xs font-medium text-white">Fill And Send</button>
              ) : (
                <p className="mt-3 text-[11px] text-[#55555E]">{t.sendFrom}</p>
              )}
            </div>
          ))}
        </div>
      </section>

      {template === "owner_agreement" && (
        <OwnerAgreementComposer owners={owners} presetPartnerId={presetPartner} onSent={() => { void reload(); }} onClose={() => setTemplate(null)} />
      )}

      <section>
        <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Sent Owner Agreements</h2>
        <SentOwnerAgreements rows={rows} owners={owners} onChanged={reload} />
      </section>
    </div>
  );
}

export function OwnerAgreementComposer({ owners, presetPartnerId, onSent, onClose }: { owners: OwnerOption[]; presetPartnerId?: string | null; onSent: () => void; onClose: () => void }) {
  const [partnerId, setPartnerId] = useState<string>(presetPartnerId ?? "");
  const [ownerName, setOwnerName] = useState("");
  const [ownerTitle, setOwnerTitle] = useState("");
  const [address, setAddress] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(todayEt());
  const [vehicles, setVehicles] = useState<OwnerVehicle[]>([emptyVehicle()]);
  const [terms, setTerms] = useState<OwnerTerms>(defaultOwnerTerms());
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentLink, setSentLink] = useState<string | null>(null);
  const previewFn = useServerFn(previewOwnerAgreement);
  const sendFn = useServerFn(sendOwnerAgreement);

  useEffect(() => {
    const o = owners.find((x) => x.id === partnerId);
    if (!o) return;
    setOwnerName(o.business_name || o.name || "");
    setEmail(o.email ?? "");
    setPhone(o.phone ?? "");
    setAddress(addressOf(o));
    supabase.from("vehicles").select("id,year,make,model,trim,color,vin,license_plate,plate_state").eq("partner_id", partnerId)
      .then(({ data }) => {
        const vs = ((data as any[] | null) ?? []).map((v) => ({
          vehicleId: v.id as string,
          yearMakeModel: [v.year, v.make, v.model, v.trim].filter(Boolean).join(" "),
          color: v.color ?? "",
          vin: v.vin ?? "",
          plate: [v.license_plate, v.plate_state].filter(Boolean).join(" / "),
        }));
        if (vs.length) setVehicles(vs);
      });
  }, [partnerId, owners]);

  const form: OwnerAgreementForm = useMemo(
    () => ({ partnerId, ownerName, ownerTitle, address, email, phone, effectiveDate, vehicles, terms }),
    [partnerId, ownerName, ownerTitle, address, email, phone, effectiveDate, vehicles, terms],
  );
  // Any edit after a preview means the preview no longer matches.
  useEffect(() => setFingerprint(null), [form]);
  const problems = ownerFormProblems(form);

  async function preview() {
    setBusy(true);
    try {
      const r = await previewFn({ data: form });
      setFingerprint(r.fingerprint);
      openPdf(r.pdfBase64);
    } catch (e: any) {
      toast.error(e?.message || "Could not build the preview");
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!fingerprint) return;
    setBusy(true);
    try {
      const r = await sendFn({ data: { form, fingerprint } });
      setSentLink(r.url);
      toast.success(`Agreement ${r.agreementNumber} is ready. Copy the link or use Email Link.`);
      onSent();
    } catch (e: any) {
      toast.error(e?.message || "Could not send the agreement");
    } finally {
      setBusy(false);
    }
  }

  const setTerm = (k: keyof OwnerTerms, v: string) => setTerms((t) => ({ ...t, [k]: v === "" ? Number.NaN : Number(v) }));
  const ownerShare = Number.isFinite(terms.feePct) ? ownerSharePct(terms.feePct) : null;

  return (
    <section className="rounded-xl border border-border bg-soft p-4" data-testid="owner-agreement-composer">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">Owner Agreement</h2>
        <button type="button" onClick={onClose} className="rounded-md border border-border bg-white px-3 py-1 text-xs">Close</button>
      </div>

      <h3 className="mt-4 text-sm font-semibold">1. Recipient</h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <label className="block"><span className={label}>Owner Record</span>
          <Select value={partnerId || "none"} onValueChange={(v) => setPartnerId(v === "none" ? "" : v)}>
            <SelectTrigger className="mt-1 bg-white text-foreground" data-testid="owner-agreement-owner"><SelectValue placeholder="Choose Owner" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No Owner Record</SelectItem>
              {owners.map((o) => <SelectItem key={o.id} value={o.id}>{o.name}{o.email ? ` (${o.email})` : ""}</SelectItem>)}
            </SelectContent>
          </Select>
        </label>
        <label className="block"><span className={label}>Owner Name</span><input className={`mt-1 ${input}`} value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Person Or Company" /></label>
        <label className="block"><span className={label}>Signer Title</span><input className={`mt-1 ${input}`} value={ownerTitle} onChange={(e) => setOwnerTitle(e.target.value)} placeholder="If An Entity" /></label>
        <label className="block"><span className={label}>Email</span><input className={`mt-1 ${input}`} value={email} onChange={(e) => setEmail(e.target.value)} type="email" /></label>
        <label className="block"><span className={label}>Phone</span><input className={`mt-1 ${input}`} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        <label className="block sm:col-span-2"><span className={label}>Address</span><input className={`mt-1 ${input}`} value={address} onChange={(e) => setAddress(e.target.value)} /></label>
      </div>

      <h3 className="mt-5 text-sm font-semibold">2. Agreement Details</h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-4">
        <label className="block"><span className={label}>Effective Date</span><input className={`mt-1 ${input}`} type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
          <span className="mt-1 block text-[11px] text-muted-foreground">{ownerDateLabel(effectiveDate)}</span></label>
        {OWNER_TERM_FIELDS.map((f) => (
          <label key={f.key} className="block"><span className={label}>{f.label}{f.unit === "pct" ? " (%)" : f.unit === "usd" ? " ($)" : f.unit === "day" ? " (Of Month)" : " (Days)"}</span>
            <input className={`mt-1 ${input}`} inputMode="decimal" data-testid={`owner-term-${f.key}`} value={Number.isFinite(terms[f.key]) ? String(terms[f.key]) : ""} onChange={(e) => setTerm(f.key, e.target.value.replace(/[^0-9.]/g, ""))} />
            {f.key === "feePct" && <span className="mt-1 block text-[11px] text-muted-foreground" data-testid="owner-share">Owner Share: {ownerShare === null ? "-" : `${ownerShare}%`}</span>}
          </label>
        ))}
      </div>

      <h3 className="mt-5 text-sm font-semibold">3. Vehicles (Schedule A)</h3>
      <div className="mt-2 space-y-2">
        {vehicles.map((v, i) => (
          <div key={i} className="grid gap-2 rounded-lg bg-white p-3 sm:grid-cols-5">
            <input className={input} placeholder="Year Make Model Trim" value={v.yearMakeModel} onChange={(e) => setVehicles((vs) => vs.map((x, j) => (j === i ? { ...x, yearMakeModel: e.target.value } : x)))} />
            <input className={input} placeholder="Color" value={v.color} onChange={(e) => setVehicles((vs) => vs.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} />
            <input className={input} placeholder="VIN" value={v.vin} onChange={(e) => setVehicles((vs) => vs.map((x, j) => (j === i ? { ...x, vin: e.target.value.toUpperCase() } : x)))} />
            <input className={input} placeholder="Plate / State" value={v.plate} onChange={(e) => setVehicles((vs) => vs.map((x, j) => (j === i ? { ...x, plate: e.target.value } : x)))} />
            <button type="button" disabled={vehicles.length < 2} onClick={() => setVehicles((vs) => vs.filter((_, j) => j !== i))} className="rounded-md border border-border px-3 py-1 text-xs disabled:opacity-40">Remove</button>
          </div>
        ))}
        <button type="button" onClick={() => setVehicles((vs) => [...vs, emptyVehicle()])} className="rounded-md border border-border bg-white px-3 py-1 text-xs">Add Vehicle</button>
      </div>

      <h3 className="mt-5 text-sm font-semibold">4. Preview And Send</h3>
      {problems.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-[#D03020]" data-testid="owner-agreement-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      <p className="mt-2 text-xs text-muted-foreground">Countersigned by Keisha Cross, Authorized Representative. Send creates the signing link only. Nothing is emailed until you click Email Link.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy || problems.length > 0} onClick={preview} className="rounded-md border border-border bg-white px-4 py-2 text-sm disabled:opacity-40">Preview</button>
        <button type="button" disabled={busy || !fingerprint || problems.length > 0} onClick={send} data-testid="owner-agreement-send" className="rounded-md bg-[#D03020] px-4 py-2 text-sm font-medium text-white disabled:opacity-40">Send</button>
      </div>
      {!fingerprint && problems.length === 0 && <p className="mt-1 text-[11px] text-muted-foreground">Preview first. Any change needs a new preview.</p>}
      {sentLink && (
        <div className="mt-3 flex items-center gap-2 text-xs">
          <input readOnly value={sentLink} className={input} />
          <button type="button" onClick={() => { void navigator.clipboard.writeText(sentLink); toast.success("Link copied"); }} className="rounded-md border border-border bg-white px-3 py-2">Copy Link</button>
        </div>
      )}
    </section>
  );
}

function fmtDay(ts: string | null): string {
  if (!ts) return "-";
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(ts));
  return ownerDateLabel(ymd);
}

export function SentOwnerAgreements({ rows, owners, onChanged }: { rows: OwnerAgreementRow[]; owners: OwnerOption[]; onChanged: () => void }) {
  const linkFn = useServerFn(getOwnerAgreementLink);
  const emailFn = useServerFn(emailOwnerAgreementLink);
  const voidFn = useServerFn(voidOwnerAgreement);
  const retryFn = useServerFn(retryOwnerAgreementArchive);
  const pdfFn = useServerFn(getOwnerAgreementPdf);
  const [busy, setBusy] = useState<string | null>(null);
  const names = new Map(owners.map((o) => [o.id, o.name]));

  async function act(id: string, f: () => Promise<unknown>, ok?: string) {
    setBusy(id);
    try {
      await f();
      if (ok) toast.success(ok);
      onChanged();
    } catch (e: any) {
      toast.error(e?.message || "Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  if (!rows.length) return <p className="text-sm text-muted-foreground" data-testid="owner-agreements-empty">No Owner Agreements Sent Yet</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-white">
      <table className="w-full text-sm" data-testid="owner-agreements-table">
        <thead className="bg-[#FAFAFB] text-left text-[11px] text-[#55555E]">
          <tr><th className="p-3">Number</th><th className="p-3">Owner</th><th className="p-3">Fee</th><th className="p-3">Sent</th><th className="p-3">Signed</th><th className="p-3">Status</th><th className="p-3">Actions</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const open = r.status === "sent" || r.status === "viewed";
            return (
              <tr key={r.id} className="border-t border-border">
                <td className="p-3 tabular-nums">{r.agreementNumber ?? "-"}</td>
                <td className="p-3">{r.ownerName ?? (r.partnerId ? names.get(r.partnerId) : null) ?? "-"}<div className="text-[11px] text-muted-foreground">{r.email ?? ""}</div></td>
                <td className="p-3 tabular-nums">{r.feePct === null ? "-" : `${r.feePct}%`}</td>
                <td className="p-3">{fmtDay(r.sentAt)}</td>
                <td className="p-3">{fmtDay(r.signedAt)}</td>
                <td className="p-3"><StatusBadge status={r.status} archiveStatus={r.archiveStatus} /></td>
                <td className="p-3">
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {open && <button type="button" disabled={busy === r.id} className="rounded-md border border-border px-2 py-1" onClick={() => act(r.id, async () => { const l = await linkFn({ data: { agreementId: r.id } }); await navigator.clipboard.writeText(l.url); }, "Link copied")}>Copy Link</button>}
                    {open && <button type="button" disabled={busy === r.id} className="rounded-md border border-border px-2 py-1" onClick={() => act(r.id, () => emailFn({ data: { agreementId: r.id } }), "Link emailed")}>Email Link</button>}
                    {open && <button type="button" disabled={busy === r.id} className="rounded-md border border-border px-2 py-1" onClick={() => { if (confirm("Void this agreement? The link stops working.")) void act(r.id, () => voidFn({ data: { agreementId: r.id } }), "Agreement voided"); }}>Void</button>}
                    {r.status === "signed" && r.archiveStatus === "archived" && <button type="button" disabled={busy === r.id} className="rounded-md border border-border px-2 py-1" onClick={() => act(r.id, async () => { const f = await pdfFn({ data: { agreementId: r.id } }); openPdf(f.base64, f.fileName); })}>Download</button>}
                    {r.status === "signed" && r.archiveStatus !== "archived" && <button type="button" disabled={busy === r.id} className="rounded-md border border-border px-2 py-1" onClick={() => act(r.id, () => retryFn({ data: { agreementId: r.id } }), "PDF saved")}>Retry PDF</button>}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default DocumentsPanel;
