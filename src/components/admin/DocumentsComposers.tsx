// Admin Documents (Dolmar t957u): the Recipient step's record picker, the
// composers for templates that keep their existing send dialogs, the
// Uploaded PDF composer for anyone, and the one Sent list.
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FileUploader } from "@/components/FileUploader";
import { PdfFieldPages } from "@/components/esign/PdfFieldPages";
import { PrepareAgreementDialog } from "@/components/admin/PrepareAgreementDialog";
import { SwapVehiclePanel } from "@/components/admin/BookingVehicleHistory";
import { FloridaAddendumPanel } from "@/components/admin/FloridaAddendumPanel";
import { useDnc } from "@/components/admin/DncGuard";
import { PAPER_MAX_BYTES } from "@/lib/paper-agreements";
import { FIELD_LABEL, TEAM_CC, pdfLooksEncrypted, type StandaloneField, type StandaloneFieldType } from "@/lib/standalone-doc";
import { LINK_LABEL, recipientProblems, type DocumentTemplate, type LinkKind } from "@/lib/document-templates";
import { ownerDateLabel } from "@/lib/owner-agreement";
import { dateOnly, fmtDate, fmtTimeEt } from "@/lib/date-format";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { ROW_OPEN_CLASS, rowOpenProps } from "@/lib/row-click";
import { SentStatusBadge } from "./SentDocumentViewer";
import { useTableSort } from "@/lib/use-table-sort";
import { AppSelect } from "@/components/ui/app-select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { SigningPanel, MarkView } from "@/components/esign/SigningPanel";
import type { SigningAdoption } from "@/lib/signature-adoption";
import { OWNER_ONLY_HELP, OWNER_ONLY_LABEL, isCompanyField, type CompanySignerChoice } from "@/lib/owner-only-docs";
import {
  searchDocumentRecords,
  listSentDocuments,
  sendDocumentToRecipient,
  getDocumentLink,
  emailSentDocumentLink,
  resendSentDocument,
  voidSentDocumentFn,
  getSentDocumentPdf,
  retrySentDocumentPdf,
  type RecordOption,
  type SentDocumentRow,
} from "@/lib/sent-documents.functions";

const input = "w-full rounded-md border border-border bg-white px-3 py-2 text-sm";
const label = "text-[11px] font-semibold text-[#55555E]";
const btn = "rounded-md border border-border bg-white px-3 py-1.5 text-xs disabled:opacity-40";
const primary = "rounded-md bg-[#D03020] px-4 py-2 text-sm font-medium text-white disabled:opacity-40";

export function openPdfBase64(base64: string, fileName?: string) {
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

/** Link To: pick a driver, owner or rental record (or No Record when allowed). */
export function RecordPicker({ kinds, kind, onKind, picked, onPick, activeOnly = false }: {
  kinds: LinkKind[];
  kind: LinkKind;
  onKind: (k: LinkKind) => void;
  picked: RecordOption | null;
  onPick: (r: RecordOption | null) => void;
  /** Rentals: active only (Swap Addendum). */
  activeOnly?: boolean;
}) {
  const search = useServerFn(searchDocumentRecords);
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<RecordOption[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (kind === "none" || picked) return;
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      search({ data: { kind, q, activeOnly } })
        .then((r) => { if (live) setRows(r); })
        .catch(() => { if (live) setRows([]); })
        .finally(() => { if (live) setLoading(false); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [kind, q, picked, search, activeOnly]);

  return (
    <div className="space-y-2" data-testid="documents-record-picker">
      {kinds.length > 1 && (
        <label className="block max-w-xs"><span className={label}>Link To</span>
          <Select value={kind} onValueChange={(v) => { onKind(v as LinkKind); onPick(null); setQ(""); }}>
            <SelectTrigger className="mt-1 bg-white text-foreground" data-testid="documents-link-kind"><SelectValue /></SelectTrigger>
            <SelectContent>{kinds.map((k) => <SelectItem key={k} value={k}>{LINK_LABEL[k]}</SelectItem>)}</SelectContent>
          </Select>
        </label>
      )}
      {kind !== "none" && (picked ? (
        <div className="flex items-center justify-between rounded-lg border border-border bg-white px-3 py-2 text-sm">
          <div><div className="font-medium">{picked.label}</div><div className="text-[11px] text-muted-foreground">{picked.sub}</div></div>
          <button type="button" className={btn} onClick={() => onPick(null)}>Change</button>
        </div>
      ) : (
        <div>
          <input className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${LINK_LABEL[kind]} By Name Or Email`} data-testid="documents-record-search" />
          <div className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-white">
            {loading && <p className="p-3 text-xs text-muted-foreground">Searching</p>}
            {!loading && rows.length === 0 && <p className="p-3 text-xs text-muted-foreground">No Matches</p>}
            {rows.map((r) => (
              <button key={r.id} type="button" onClick={() => onPick(r)} className="block w-full border-b border-border px-3 py-2 text-left text-sm last:border-b-0 hover:bg-[#FAFAFB]">
                <div className="font-medium">{r.label}</div><div className="text-[11px] text-muted-foreground">{r.sub}</div>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Rental Agreement, Swap Addendum and Florida Addendum: pick the record, then
 * the existing dialog fills the blanks and sends. The recipient is the renter
 * on that record, the same as from the renter's profile.
 */
export function LinkedTemplateComposer({ template, onSent, onClose }: { template: DocumentTemplate; onSent: () => void; onClose: () => void }) {
  const kind = template.requires;
  const [picked, setPicked] = useState<RecordOption | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-xl border border-border bg-soft p-4" data-testid={`documents-composer-${template.id}`}>
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">{template.label}</h2>
        <button type="button" onClick={onClose} className={btn}>Close</button>
      </div>
      <h3 className="mt-4 text-sm font-semibold">1. Recipient</h3>
      <p className="mt-1 text-xs text-muted-foreground">{kind === "rental" ? "Pick the active rental. The renter on it signs." : "Pick the driver. The renter signs."}</p>
      <div className="mt-2"><RecordPicker kinds={[kind]} kind={kind} activeOnly={template.id === "swap_addendum"} onKind={() => {}} picked={picked} onPick={(r) => { setPicked(r); setOpen(false); }} /></div>
      {picked && (
        <>
          <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
            <div><span className={label}>Name</span><div>{picked.name || "-"}</div></div>
            <div><span className={label}>Email</span><div>{picked.email || "-"}</div></div>
          </div>
          <h3 className="mt-5 text-sm font-semibold">2. {template.id === "florida_addendum" ? "Preview" : "Fill, Preview And Send"}</h3>
          {template.id === "rental_agreement" && (
            <>
              <p className="mt-1 text-xs text-muted-foreground">Opens the same agreement form as the renter's profile: car, dates, prices and terms, then the preview and Send.</p>
              <button type="button" className={`mt-2 ${primary}`} onClick={() => setOpen(true)} disabled={!picked.applicationId}>Fill Agreement</button>
              {open && picked.applicationId && (
                <PrepareAgreementDialog applicationId={picked.applicationId} onClose={() => setOpen(false)} onSent={() => { setOpen(false); toast.success("Agreement sent"); onSent(); }} />
              )}
            </>
          )}
          {template.id === "swap_addendum" && (
            <div className="mt-2"><SwapVehiclePanel rentalId={picked.id} onChanged={onSent} /></div>
          )}
          {template.id === "florida_addendum" && picked.applicationId && (
            <div className="mt-2"><FloridaAddendumPanel applicationId={picked.applicationId} /></div>
          )}
        </>
      )}
    </section>
  );
}

const TOOLS: StandaloneFieldType[] = ["signature", "date", "name"];
const COMPANY_TOOLS: StandaloneFieldType[] = ["company_signature", "company_date", "company_name"];
const TOOL_LABEL: Record<StandaloneFieldType, string> = {
  signature: "Place Signature",
  date: "Place Date",
  name: "Place Printed Name",
  company_signature: "Company Signature",
  company_date: "Company Date",
  company_name: "Company Name",
};

/** Small "Owner Only" tag shown to the Owner on Owner Only documents. */
export function OwnerOnlyTag() {
  return <span className="ml-1.5 inline-flex items-center rounded-full border border-[rgba(94,53,177,0.35)] bg-[rgba(94,53,177,0.10)] px-2 py-0.5 text-[10.5px] font-semibold text-[#5E35B1]" data-testid="owner-only-tag">{OWNER_ONLY_LABEL}</span>;
}

function OwnerOnlyHelp() {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" aria-label="Owner Only Help" className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-[#C9C9D1] text-[10px] font-semibold text-[#55555E]">?</button>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-[240px] text-[12px]">{OWNER_ONLY_HELP}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** Uploaded PDF to anyone: recipient, PDF with boxes, who gets the signed copy, review, Send. */
export function PdfDocumentComposer({ template, onSent, onClose, isOwner = false }: { template: DocumentTemplate; onSent: () => void; onClose: () => void; isOwner?: boolean }) {
  const send = useServerFn(sendDocumentToRecipient);
  const { confirmContact } = useDnc();
  const [kind, setKind] = useState<LinkKind>("none");
  const [picked, setPicked] = useState<RecordOption | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [encrypted, setEncrypted] = useState(false);
  const [fields, setFields] = useState<StandaloneField[]>([]);
  const [tool, setTool] = useState<StandaloneFieldType>("signature");
  const [title, setTitle] = useState("");
  const [copyTo, setCopyTo] = useState(TEAM_CC);
  const [emailNow, setEmailNow] = useState(true);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sentUrl, setSentUrl] = useState<string | null>(null);
  // Owner Only (Owner tier only): hidden from staff, signed copy to you and the signer, optional company signature.
  const [ownerOnly, setOwnerOnly] = useState(false);
  const [companySigner, setCompanySigner] = useState<CompanySignerChoice>("default");
  const [companyTitle, setCompanyTitle] = useState("Owner");
  const [companySig, setCompanySig] = useState<{ signerName: string; adoption: SigningAdoption } | null>(null);
  const signsAsCompany = ownerOnly && companySigner === "owner";
  useEffect(() => {
    if (!ownerOnly) { setCompanySigner("default"); setCompanySig(null); }
    if (ownerOnly) { setKind("none"); setPicked(null); }
  }, [ownerOnly]);
  useEffect(() => {
    if (!signsAsCompany) {
      setFields((fs) => fs.filter((f) => !isCompanyField(f)));
      setTool((t) => (isCompanyField({ type: t }) ? "signature" : t));
    }
  }, [signsAsCompany]);

  useEffect(() => {
    if (!picked) return;
    setName(picked.name || picked.label);
    setEmail(picked.email ?? "");
    setPhone(picked.phone ?? "");
  }, [picked]);

  const recipient = useMemo(() => ({ name, email, phone, link: { kind, id: picked?.id ?? null } }), [name, email, phone, kind, picked]);
  const problems = [
    ...recipientProblems(recipient),
    ...(!bytes ? ["Upload the PDF"] : []),
    ...(!title.trim() ? ["Enter the document title"] : []),
    ...(bytes && !encrypted && !fields.some((f) => f.type === "signature") ? ["Place a Signature box on the document"] : []),
    ...(signsAsCompany && !companySig ? ["Sign as the company"] : []),
    ...(signsAsCompany && bytes && !encrypted && !fields.some((f) => f.type === "company_signature") ? ["Place a Company Signature box on the document"] : []),
  ];
  useEffect(() => setReviewed(false), [recipient, bytes, title, fields, copyTo, emailNow, ownerOnly, companySigner, companySig]);

  async function choose(next: File | null) {
    setFile(next);
    setFields([]);
    setBytes(null);
    setEncrypted(false);
    if (!next) return;
    const buf = new Uint8Array(await next.arrayBuffer());
    setBytes(buf);
    setEncrypted(pdfLooksEncrypted(buf));
    if (!title) setTitle(next.name.replace(/\.pdf$/i, ""));
  }

  async function doSend() {
    if (!bytes) return;
    if (emailNow && !(await confirmContact({ applicationId: picked?.applicationId ?? null, email }, "Email The Signing Link"))) return;
    setBusy(true);
    try {
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const r = await send({ data: {
        title: title.trim(), pdfBase64: btoa(bin), fields: encrypted ? [] : fields, recipient,
        signedCopyTo: ownerOnly ? undefined : copyTo.trim() || undefined, emailNow,
        ...(ownerOnly ? { ownerOnly: true, companySigner, ...(signsAsCompany && companySig ? { companySignature: { signerName: companySig.signerName, title: companyTitle.trim() || "Owner", adoption: companySig.adoption } } : {}) } : {}),
      } });
      setSentUrl(r.url);
      toast.success(emailNow ? (r.delivery.email === "sent" ? "Sent. The link was emailed." : "Created, but the email did not send. Copy the link.") : "Created. Copy the link or use Email Link.");
      onSent();
    } catch (e: any) {
      toast.error(e?.message || "Could not send the document");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-border bg-soft p-4" data-testid="documents-composer-uploaded_pdf">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">{template.label}</h2>
        <button type="button" onClick={onClose} className={btn}>Close</button>
      </div>

      {isOwner && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-white p-3" data-testid="documents-owner-only">
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={ownerOnly} onChange={(e) => setOwnerOnly(e.target.checked)} data-testid="documents-owner-only-toggle" /> {OWNER_ONLY_LABEL}</label>
          <OwnerOnlyHelp />
        </div>
      )}

      <h3 className="mt-4 text-sm font-semibold">1. Recipient</h3>
      <div className="mt-2">{ownerOnly
        ? <p className="text-xs text-muted-foreground">Owner Only documents are not linked to a record.</p>
        : <RecordPicker kinds={template.links} kind={kind} onKind={setKind} picked={picked} onPick={setPicked} />}</div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="block"><span className={label}>Name</span><input className={`mt-1 ${input}`} value={name} onChange={(e) => setName(e.target.value)} data-testid="documents-recipient-name" /></label>
        <label className="block"><span className={label}>Email</span><input className={`mt-1 ${input}`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="documents-recipient-email" /></label>
        <label className="block"><span className={label}>Phone (Optional)</span><input className={`mt-1 ${input}`} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
      </div>

      <h3 className="mt-5 text-sm font-semibold">2. Document</h3>
      <div className="mt-2 space-y-3">
        <FileUploader accept="application/pdf,.pdf" maxBytes={PAPER_MAX_BYTES} maxFiles={1} value={file ? [file] : []} onChange={(files) => { void choose(files[0] ?? null); }} title="Upload PDF" hint="The original file is stored unchanged. 20 MB maximum." />
        <label className="block"><span className={label}>Document Title</span><input className={`mt-1 ${input}`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Release Form" /></label>
        {encrypted && <p className="rounded-lg border border-[rgba(255,204,51,0.40)] bg-[rgba(255,204,51,0.20)] p-3 text-[13px] text-[#6B5300]">This PDF is encrypted. A signature page is added after signing, and the original file is kept unchanged.</p>}
        {bytes && !encrypted && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {(signsAsCompany ? [...TOOLS, ...COMPANY_TOOLS] : TOOLS).map((t) => (
                <button key={t} type="button" onClick={() => setTool(t)} data-testid={`documents-tool-${t}`} className={`rounded-lg border px-3 py-1.5 text-[13px] font-semibold ${tool === t ? "border-[#D03020] bg-[rgba(255,59,48,0.10)] text-[#D03020]" : "border-[#E6E6EA] bg-white text-[#28282E]"}`}>
                  {TOOL_LABEL[t]}
                </button>
              ))}
            </div>
            <p className="text-[12px] text-[#55555E]">Click the page to place {FIELD_LABEL[tool]}. At least one Signature box is required. Click a box to remove it.</p>
            <div className="rounded-lg border border-[#EDEDF0] bg-white p-2">
              <PdfFieldPages bytes={bytes} fields={fields} placing={tool} onPlace={(f) => setFields((fs) => [...fs, f])} onRemove={(i) => setFields((fs) => fs.filter((_, j) => j !== i))} />
            </div>
          </div>
        )}
      </div>

      {ownerOnly && (
        <>
          <h3 className="mt-5 text-sm font-semibold">Company Signer</h3>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <label className="block"><span className={label}>Company Signer</span>
              <AppSelect aria-label="Company Signer" value={companySigner} onChange={(e) => { setCompanySigner(e.target.value === "owner" ? "owner" : "default"); setCompanySig(null); }} className={`mt-1 ${input}`} data-testid="documents-company-signer">
                <option value="default">Default</option>
                <option value="owner">Owner</option>
              </AppSelect>
              <span className="mt-1 block text-[11px] text-muted-foreground">{signsAsCompany ? "You sign for Real Rentals LLC before sending." : "Only the recipient signs."}</span>
            </label>
            {signsAsCompany && <label className="block"><span className={label}>Your Title</span><input className={`mt-1 ${input}`} value={companyTitle} onChange={(e) => setCompanyTitle(e.target.value)} data-testid="documents-company-title" /></label>}
          </div>
          {signsAsCompany && (companySig ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[rgba(76,217,100,0.30)] bg-[#F4FBF5] px-4 py-3" data-testid="documents-company-signed">
              <div className="text-sm"><MarkView mark={companySig.adoption.signature} height={40} /><div className="text-[12px] text-[#55555E]">{companySig.signerName}, {companyTitle.trim() || "Owner"}, Real Rentals LLC</div></div>
              <button type="button" className={btn} onClick={() => setCompanySig(null)}>Change</button>
            </div>
          ) : (
            <div className="mt-3" data-testid="documents-company-sign">
              <SigningPanel document body="" defaultName="" busy={false} onSubmit={(v) => setCompanySig({ signerName: v.signerName, adoption: v.adoption })} />
            </div>
          ))}
        </>
      )}

      <h3 className="mt-5 text-sm font-semibold">3. Delivery</h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {ownerOnly
          ? <div className="block text-sm"><span className={label}>Signed Copy To</span><div className="mt-1">You and the signer</div><span className="mt-1 block text-[11px] text-muted-foreground">No team copy.</span></div>
          : <label className="block"><span className={label}>Signed Copy To</span><input className={`mt-1 ${input}`} type="email" value={copyTo} onChange={(e) => setCopyTo(e.target.value)} />
          <span className="mt-1 block text-[11px] text-muted-foreground">The signer also gets a copy.</span></label>}
        <label className="flex items-center gap-2 self-center text-sm"><input type="checkbox" checked={emailNow} onChange={(e) => setEmailNow(e.target.checked)} data-testid="documents-email-now" /> Email The Link To The Recipient</label>
      </div>

      <h3 className="mt-5 text-sm font-semibold">4. Preview And Send</h3>
      {problems.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-[#D03020]" data-testid="documents-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {problems.length === 0 && (
        <div className="mt-2 rounded-lg border border-border bg-white p-3 text-sm" data-testid="documents-review">
          <div><span className={label}>Document</span> {title.trim()} ({encrypted ? "signature page added" : `${fields.length} box${fields.length === 1 ? "" : "es"}`})</div>
          <div><span className={label}>Signer</span> {name.trim()} &lt;{email.trim().toLowerCase()}&gt;{kind !== "none" && picked ? `, linked to ${LINK_LABEL[kind]} ${picked.label}` : ""}</div>
          <div><span className={label}>Signed Copy</span> {ownerOnly ? "You and the signer" : `${copyTo.trim() || TEAM_CC} and the signer`}</div>
          {ownerOnly && <div><span className={label}>Access</span> {OWNER_ONLY_LABEL}{signsAsCompany ? ", signed by you for Real Rentals LLC" : ""}</div>}
          <div><span className={label}>On Send</span> {emailNow ? "The link is emailed to the signer. No text is sent." : "The link is created only. Nothing is emailed."}</div>
          <label className="mt-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} data-testid="documents-reviewed" /> I Reviewed The Document And Recipient</label>
        </div>
      )}
      <div className="mt-3 flex gap-2">
        <button type="button" className={primary} disabled={busy || problems.length > 0 || !reviewed} onClick={() => { void doSend(); }} data-testid="documents-send">{busy ? "Sending" : "Send"}</button>
      </div>
      {sentUrl && (
        <div className="mt-3 flex items-center gap-2 text-xs">
          <input readOnly value={sentUrl} className={input} />
          <button type="button" className={btn} onClick={() => { void navigator.clipboard.writeText(sentUrl); toast.success("Link copied"); }}>Copy Link</button>
        </div>
      )}
    </section>
  );
}

function fmtDay(ts: string | null): string {
  if (!ts) return "-";
  if (dateOnly(ts)) return fmtDate(ts) || "-";
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(ts));
  return ownerDateLabel(ymd);
}

export { SentStatusBadge };

/** The one Sent list across every document type. Type filter lives on the page title row. */
export function SentDocuments({ reloadKey, type = "all", previewRows, onView }: { reloadKey: number; type?: string; previewRows?: SentDocumentRow[]; onView?: (row: SentDocumentRow) => void }) {
  const list = useServerFn(listSentDocuments);
  const linkFn = useServerFn(getDocumentLink);
  const emailFn = useServerFn(emailSentDocumentLink);
  const resendFn = useServerFn(resendSentDocument);
  const voidFn = useServerFn(voidSentDocumentFn);
  const pdfFn = useServerFn(getSentDocumentPdf);
  const retryFn = useServerFn(retrySentDocumentPdf);
  const { confirmContact } = useDnc();
  const fixture = previewRows !== undefined;
  const [rows, setRows] = useState<SentDocumentRow[] | null>(previewRows ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (fixture) return;
    let live = true;
    list({ data: {} }).then((r) => { if (live) setRows(r); }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [fixture, list, reloadKey, tick]);

  async function act(id: string, f: () => Promise<unknown>, ok?: string) {
    setBusy(id);
    try {
      await f();
      if (ok) toast.success(ok);
      setTick((t) => t + 1);
    } catch (e: any) {
      toast.error(e?.message || "Something went wrong");
    } finally {
      setBusy(null);
    }
  }
  const contact = (r: SentDocumentRow, action: string) => confirmContact({ applicationId: r.applicationId, email: r.recipientEmail }, action);

  const shown = (rows ?? []).filter((r) => type === "all" || r.type === type);
  const sorted = useTableSort(shown, {
    type: { kind: "status", get: (r) => r.type },
    recipient: { kind: "text", get: (r) => r.recipientName },
    sent: { kind: "date", get: (r) => r.sentAt },
    signed: { kind: "date", get: (r) => r.signedAt },
    status: { kind: "status", get: (r) => r.status },
  });
  return (
    <section data-testid="documents-sent">
      {rows === null ? <p className="text-sm text-muted-foreground">Loading</p> : shown.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="documents-sent-empty">Nothing Sent Yet</p> : (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <table className="w-full text-sm" data-testid="documents-sent-table">
            <thead className="bg-[#FAFAFB] text-left text-[11px] text-[#55555E]">
              <tr>
                <SortableColumnHeader label="Type" className="p-3" {...sorted.header("type")} />
                <SortableColumnHeader label="Recipient" className="p-3" {...sorted.header("recipient")} />
                <SortableColumnHeader label="Sent" className="p-3" {...sorted.header("sent")} />
                <SortableColumnHeader label="Signed" className="p-3" {...sorted.header("signed")} />
                <SortableColumnHeader label="Status" className="p-3" {...sorted.header("status")} />
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {sorted.rows.map((r) => {
                const a = r.actions;
                const off = busy === r.id;
                return (
                  <tr key={r.id} data-testid={`documents-sent-row-${r.id}`} aria-label={`View ${r.type}`} {...(onView ? rowOpenProps(() => onView(r)) : {})} className={`border-t border-border align-top ${onView ? ROW_OPEN_CLASS : ""}`}>
                    <td className="p-3"><div className="font-medium">{r.type}{r.ownerOnly ? <OwnerOnlyTag /> : null}</div><div className="text-[11px] text-muted-foreground">{r.number ?? r.title}{r.feePct !== null ? ` · Fee ${r.feePct}%` : ""}</div></td>
                    <td className="p-3">{r.recipientName ?? "-"}<div className="text-[11px] text-muted-foreground">{r.recipientEmail ?? ""}</div></td>
                    <td className="p-3"><div className="whitespace-nowrap">{fmtDay(r.sentAt)}</div>{r.sentAt && fmtTimeEt(r.sentAt) ? <div className="whitespace-nowrap text-[11px] text-muted-foreground">{fmtTimeEt(r.sentAt)}</div> : null}</td>
                    <td className="p-3">{fmtDay(r.signedAt)}</td>
                    <td className="p-3"><SentStatusBadge status={r.status} /></td>
                    <td className="p-3">
                      <div className="flex flex-wrap gap-1.5 text-xs">
                        {a.copyLink && <button type="button" disabled={off} className={btn} onClick={() => act(r.id, async () => { const l = await linkFn({ data: { agreementId: r.id } }); await navigator.clipboard.writeText(l.url); }, "Link copied")}>Copy Link</button>}
                        {a.emailLink && <button type="button" disabled={off} className={btn} onClick={async () => { if (await contact(r, "Email The Signing Link")) void act(r.id, () => emailFn({ data: { agreementId: r.id } }), "Link emailed"); }}>Email Link</button>}
                        {a.resend && <button type="button" disabled={off} className={btn} onClick={async () => { if (!confirm("Resend? The old link stops working and a new link is emailed.")) return; if (await contact(r, "Resend The Signing Link")) void act(r.id, () => resendFn({ data: { agreementId: r.id } }), "New link emailed"); }}>Resend</button>}
                        {a.void && <button type="button" disabled={off} className={btn} onClick={() => { if (confirm("Void this document? The link stops working.")) void act(r.id, () => voidFn({ data: { agreementId: r.id } }), "Voided"); }}>Void</button>}
                        {a.download && <button type="button" disabled={off} className={btn} onClick={() => act(r.id, async () => { const f = await pdfFn({ data: { agreementId: r.id } }); openPdfBase64(f.base64, f.fileName); })}>Download</button>}
                        {a.retryPdf && <button type="button" disabled={off} className={btn} onClick={() => act(r.id, () => retryFn({ data: { agreementId: r.id } }), "PDF saved")}>Retry PDF</button>}
                        {a.note && <span className="text-[11px] text-muted-foreground">{a.note}</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
