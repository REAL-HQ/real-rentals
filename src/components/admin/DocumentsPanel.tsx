import { useAdminSearchState } from "@/lib/use-admin-search-state";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearch as useRouterSearch } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { DOCUMENT_TEMPLATES, LINK_LABEL, SENT_TYPES, documentTemplate, parseDocumentsView, type DocumentsView } from "@/lib/document-templates";
import type { SentDocumentRow } from "@/lib/sent-documents.functions";
import { templateDoc } from "@/lib/template-docs";
import { TemplateDocComposer } from "@/components/admin/TemplateDocComposer";
import { LinkedTemplateComposer, PdfDocumentComposer, SentDocuments } from "@/components/admin/DocumentsComposers";
import { previewOwnerAgreement, sendOwnerAgreement } from "@/lib/owner-agreement.functions";
import { SentDocumentViewer, type ViewerSeed } from "@/components/admin/SentDocumentViewer";
import { docParam, parseDocParam, templateViewable, type ViewerSource } from "@/lib/document-viewer";
import { ROW_OPEN_CLASS, rowOpenProps } from "@/lib/row-click";
import { DatePickerInput } from "@/components/ui/date-picker-input";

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
  const tone = text.startsWith("Signed") ? "bg-[rgba(76,217,100,0.14)] text-[#1F7F36]" : text === "Voided" ? "bg-[#F4F4F6] text-[#55555E]" : text === "Viewed" ? "bg-[rgba(0,122,255,0.12)] text-[#0062CC]" : "bg-[rgba(255,204,51,0.20)] text-[#946800]";
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${tone}`}>{text}</span>;
}

const tabTrigger = "rounded-md px-3 py-1.5 text-[13px] font-medium whitespace-nowrap shadow-none data-[state=active]:bg-white data-[state=active]:text-[#111114] data-[state=active]:shadow-sm data-[state=inactive]:text-[#55555E] hover:text-[#111114]";

/**
 * Sent | Templates, plus All Types on Sent, in the page title row
 * (admin.tsx's #documents-header-actions). Same pill as the other admin toggles.
 */
function DocumentsHeader({ view, type, onType }: { view: DocumentsView; type: string; onType: (next: string) => void }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { setHost(document.getElementById("documents-header-actions")); }, []);
  const bar = (
    <>
      <TabsList aria-label="Documents" data-testid="documents-view-tabs" className="h-auto w-max shrink-0 rounded-lg bg-[#F0F0F2] p-0.5 text-[#55555E]">
        <TabsTrigger value="sent" className={tabTrigger}>Sent</TabsTrigger>
        <TabsTrigger value="templates" className={tabTrigger}>Templates</TabsTrigger>
      </TabsList>
      {view === "sent" && (
        <div className="w-48 shrink-0">
          <Select value={type} onValueChange={onType}>
            <SelectTrigger className="bg-white text-foreground" data-testid="documents-sent-type"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              {SENT_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}
    </>
  );
  if (!host) return <div className="flex flex-wrap items-center justify-end gap-2">{bar}</div>;
  return createPortal(bar, host);
}

/**
 * Admin Documents (Dolmar t957u): Sent list, or pick a template, fill its blanks,
 * name who it goes to (optionally linked to a driver, owner or rental), preview,
 * then Send. Rental, swap and Florida addendum use the same dialogs as the
 * renter's profile and the rental, so those flows are unchanged.
 * The open tab is ?view=sent (default) or ?view=templates.
 */
export function DocumentsPanel({ preview, isOwner = false }: { preview?: { view: DocumentsView; rows?: SentDocumentRow[] }; isOwner?: boolean } = {}) {
  const search = useRouterSearch({ strict: false }) as { view?: string; partner?: string; doc?: string };
  const navigate = useNavigate();
  const presetPartner = search?.partner || null;
  const [template, setTemplate] = useState<string | null>(presetPartner ? "owner_agreement" : null);
  const [owners, setOwners] = useState<OwnerOption[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [sentType, setSentType] = useAdminSearchState<string>("stype", "all");
  const reload = () => setReloadKey((k) => k + 1);
  // Read-only full-screen viewer: a Sent row or a blank template. ?doc= reopens it from a staff link.
  const [viewing, setViewing] = useState<{ source: ViewerSource; seed?: ViewerSeed } | null>(null);
  const deepDoc = typeof search?.doc === "string" ? search.doc : null;
  useEffect(() => {
    if (preview) return;
    const source = parseDocParam(deepDoc);
    if (source) setViewing((cur) => (cur && docParam(cur.source) === docParam(source) ? cur : { source }));
  }, [deepDoc, preview]);
  const closeViewer = useCallback(() => {
    setViewing(null);
    if (preview || !deepDoc) return;
    void navigate({
      to: "/admin", resetScroll: false,
      search: (prev: Record<string, unknown>) => { const { doc: _doc, ...rest } = prev; return rest; },
      replace: true,
    } as never);
  }, [navigate, preview, deepDoc]);
  const rawView = typeof search?.view === "string" ? search.view : undefined;

  const setView = useCallback((next: string) => {
    if (preview) return;
    const view: DocumentsView = next === "templates" ? "templates" : "sent";
    void navigate({
      to: "/admin", resetScroll: false,
      search: (prev: Record<string, unknown>) => ({ ...prev, tab: "documents", view }),
      replace: true,
    } as never);
  }, [navigate, preview]);

  useEffect(() => {
    if (preview) return;
    supabase.from("partners").select("id,name,email,phone,business_name,address_line1,address_line2,city,state,postal_code").order("name")
      .then(({ data }) => setOwners((data as OwnerOption[] | null) ?? []));
    if (presetPartner && rawView !== "templates") {
      void navigate({
        to: "/admin", resetScroll: false,
        search: (prev: Record<string, unknown>) => ({ ...prev, tab: "documents", view: "templates" }),
        replace: true,
      } as never);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (preview || !rawView || rawView === "sent" || rawView === "templates") return;
    void navigate({
      to: "/admin", resetScroll: false,
      search: (prev: Record<string, unknown>) => ({ ...prev, tab: "documents", view: "sent" }),
      replace: true,
    } as never);
  }, [preview, rawView, navigate]);

  const view: DocumentsView = preview
    ? preview.view
    : presetPartner && rawView !== "sent"
      ? "templates"
      : parseDocumentsView(rawView);
  const chosen = documentTemplate(template);

  return (
    <Tabs value={view} onValueChange={setView} className="space-y-6" data-testid="documents-panel">
      <DocumentsHeader view={view} type={sentType} onType={setSentType} />
      <TabsContent value="sent" className="mt-0">
        <SentDocuments reloadKey={reloadKey} type={sentType} previewRows={preview?.rows} onView={(r) => setViewing({ source: { kind: "sent", id: r.id }, seed: { title: r.type, recipientName: r.recipientName, status: r.status } })} />
      </TabsContent>
      <TabsContent value="templates" className="mt-0 space-y-6">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
          {DOCUMENT_TEMPLATES.map((t) => {
            const viewable = templateViewable(t.id);
            const openView = () => setViewing({ source: { kind: "template", id: t.id }, seed: { title: t.label } });
            return (
            <div key={t.id} className={`flex flex-col rounded-xl border bg-white p-4 ${template === t.id ? "border-[#D03020]" : "border-border"} ${viewable ? ROW_OPEN_CLASS : ""}`} data-testid={`doc-template-${t.id}`} {...(viewable ? rowOpenProps(openView) : {})}>
              <div className="font-medium">{t.label}</div>
              <p className="mt-1 flex-1 text-xs text-muted-foreground">{t.description}</p>
              <p className="mt-2 text-[11px] text-[#55555E]">{t.requires === "none" ? "Send To Anyone" : `Needs A ${LINK_LABEL[t.requires]}`}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setTemplate(t.id)} className="rounded-md bg-[#D03020] px-3 py-1.5 text-xs font-medium text-white">{t.action}</button>
                {viewable && <button type="button" onClick={openView} data-testid={`doc-template-view-${t.id}`} className="rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-[#28282E] hover:bg-[#F4F4F6]">View</button>}
              </div>
            </div>
            );
          })}
        </div>

        {chosen?.id === "owner_agreement" && (
          <OwnerAgreementComposer owners={owners} presetPartnerId={presetPartner} onSent={reload} onClose={() => setTemplate(null)} />
        )}
        {chosen && templateDoc(chosen.id) && (
          <TemplateDocComposer key={chosen.id} template={templateDoc(chosen.id)!} onSent={reload} onClose={() => setTemplate(null)} />
        )}
        {chosen?.id === "uploaded_pdf" && <PdfDocumentComposer key={chosen.id} template={chosen} onSent={reload} onClose={() => setTemplate(null)} isOwner={isOwner} />}
        {chosen && (chosen.id === "rental_agreement" || chosen.id === "swap_addendum" || chosen.id === "florida_addendum") && (
          <LinkedTemplateComposer key={chosen.id} template={chosen} onSent={reload} onClose={() => setTemplate(null)} />
        )}
      </TabsContent>
      {viewing && <SentDocumentViewer key={docParam(viewing.source)} source={viewing.source} seed={viewing.seed} onClose={closeViewer} />}
    </Tabs>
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
        <label className="block"><span className={label}>Effective Date</span><DatePickerInput className={`mt-1 ${input}`} type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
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

export default DocumentsPanel;
