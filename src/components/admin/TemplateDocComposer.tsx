// Admin Documents (Dolmar t959u): one composer for every template written in
// the site (template-docs.ts). Recipient (optionally linked to a driver,
// rental or owner), fill the blanks, preview the exact PDF, then Send. Send
// creates the signing link through the standalone eSign engine; the link is
// emailed only when staff tick Email Link. Nothing is texted.
import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useDnc } from "@/components/admin/DncGuard";
import { RecordPicker, openPdfBase64 } from "@/components/admin/DocumentsComposers";
import { LINK_LABEL, recipientProblems, type LinkKind } from "@/lib/document-templates";
import type { RecordOption } from "@/lib/sent-documents.functions";
import { TEAM_CC } from "@/lib/standalone-doc";
import { ownerDateLabel } from "@/lib/owner-agreement";
import {
  TEMPLATE_DOC_VERSION,
  earliestOwnerEnd,
  money2,
  initialValues,
  isYmd,
  paymentSchedule,
  signerProblems,
  templateProblems,
  type TemplateDoc,
  type TemplateField,
  type TemplateValues,
} from "@/lib/template-docs";
import { loanTerms } from "@/lib/loan-agreement";
import { previewTemplateDoc, sendTemplateDoc, templateDocPrefill } from "@/lib/template-docs.functions";

const input = "w-full rounded-md border border-border bg-white px-3 py-2 text-sm";
const label = "text-[11px] font-semibold text-[#55555E]";
const btn = "rounded-md border border-border bg-white px-3 py-1.5 text-xs disabled:opacity-40";
const primary = "rounded-md bg-[#D03020] px-4 py-2 text-sm font-medium text-white disabled:opacity-40";

function FieldInput({ f, value, onChange }: { f: TemplateField; value: string; onChange: (v: string) => void }) {
  const id = `tpl-${f.key}`;
  if (f.kind === "select") {
    return (
      <Select value={value || undefined} onValueChange={onChange}>
        <SelectTrigger className="mt-1 bg-white text-foreground" data-testid={id}><SelectValue placeholder={`Choose ${f.label}`} /></SelectTrigger>
        <SelectContent>{(f.options ?? []).map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
      </Select>
    );
  }
  if (f.kind === "textarea" || f.kind === "items") {
    return <textarea className={`mt-1 ${input} min-h-[72px]`} value={value} onChange={(e) => onChange(e.target.value)} placeholder={f.kind === "items" ? "Cleaning | 75\nRefuel | 45.50" : f.placeholder} data-testid={id} />;
  }
  return (
    <input
      className={`mt-1 ${input}`}
      type={f.kind === "date" ? "date" : "text"}
      inputMode={f.kind === "money" ? "decimal" : f.kind === "number" ? "numeric" : undefined}
      value={value}
      placeholder={f.placeholder}
      onChange={(e) => onChange(f.kind === "money" ? e.target.value.replace(/[^0-9.]/g, "") : f.kind === "number" ? e.target.value.replace(/[^0-9]/g, "") : e.target.value)}
      data-testid={id}
    />
  );
}

export function TemplateDocComposer({ template, onSent, onClose }: { template: TemplateDoc; onSent: () => void; onClose: () => void }) {
  const previewFn = useServerFn(previewTemplateDoc);
  const sendFn = useServerFn(sendTemplateDoc);
  const prefillFn = useServerFn(templateDocPrefill);
  const { confirmContact } = useDnc();
  const [kind, setKind] = useState<LinkKind>(template.links[0]);
  const [picked, setPicked] = useState<RecordOption | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [values, setValues] = useState<TemplateValues>(() => initialValues(template));
  const [copyTo, setCopyTo] = useState(TEAM_CC);
  const [emailNow, setEmailNow] = useState(false);
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentUrl, setSentUrl] = useState<string | null>(null);
  const lastName = useRef("");

  // A picked record fills the recipient and any blanks it knows.
  useEffect(() => {
    if (!picked || kind === "none") return;
    setName(picked.name || picked.label);
    setEmail(picked.email ?? "");
    setPhone(picked.phone ?? "");
    let live = true;
    prefillFn({ data: { kind, id: picked.id } })
      .then((pre) => {
        if (!live) return;
        const fromRecord = initialValues(template, pre, picked.name || picked.label);
        setValues((cur) => {
          const next = { ...cur };
          for (const f of template.fields) if (f.prefill && pre[f.prefill]) next[f.key] = fromRecord[f.key];
          else if (f.fromRecipient && !cur[f.key]) next[f.key] = fromRecord[f.key];
          return next;
        });
      })
      .catch(() => {});
    return () => { live = false; };
  }, [picked, kind, prefillFn, template]);

  // Typing the recipient name fills name fields that still match the old name.
  useEffect(() => {
    const prev = lastName.current;
    lastName.current = name;
    setValues((cur) => {
      let changed = false;
      const next = { ...cur };
      for (const f of template.fields) {
        if (f.fromRecipient && (cur[f.key] === "" || cur[f.key] === prev) && cur[f.key] !== name) { next[f.key] = name; changed = true; }
      }
      return changed ? next : cur;
    });
  }, [name, template]);

  const recipient = useMemo(() => ({ name, email, phone, link: { kind, id: picked?.id ?? null } }), [name, email, phone, kind, picked]);
  useEffect(() => setFingerprint(null), [recipient, values]);
  const problems = [...recipientProblems(recipient), ...templateProblems(template.id, values), ...signerProblems(template.id, values, name)];
  const set = (k: string, v: string) => setValues((cur) => ({ ...cur, [k]: v }));

  async function preview() {
    setBusy(true);
    try {
      const r = await previewFn({ data: { templateId: template.id, values, recipientName: name } });
      setFingerprint(r.fingerprint);
      openPdfBase64(r.pdfBase64);
    } catch (e: any) {
      toast.error(e?.message || "Could not build the preview");
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!fingerprint) return;
    if (emailNow && !(await confirmContact({ applicationId: picked?.applicationId ?? null, email }, "Email The Signing Link"))) return;
    setBusy(true);
    try {
      const r = await sendFn({ data: { templateId: template.id, values, fingerprint, recipient, signedCopyTo: copyTo.trim() || undefined, emailNow } });
      setSentUrl(r.url);
      toast.success(emailNow ? (r.delivery.email === "sent" ? "Sent. The link was emailed." : "Created, but the email did not send. Copy the link.") : "Created. Copy the link or use Email Link.");
      onSent();
    } catch (e: any) {
      toast.error(e?.message || "Could not send the document");
    } finally {
      setBusy(false);
    }
  }

  const schedule = template.id === "payment_plan" ? paymentSchedule(values) : [];
  const loan = template.id === "loan_agreement" ? loanTerms(values) : null;
  const earliest = template.id === "owner_termination" ? earliestOwnerEnd(values) : null;

  return (
    <section className="rounded-xl border border-border bg-soft p-4" data-testid={`documents-composer-${template.id}`}>
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold">{template.title}</h2>
          <p className="text-[11px] text-muted-foreground">Version {TEMPLATE_DOC_VERSION}</p>
        </div>
        <button type="button" onClick={onClose} className={btn}>Close</button>
      </div>

      <h3 className="mt-4 text-sm font-semibold">1. Recipient</h3>
      <p className="mt-1 text-xs text-muted-foreground">The recipient is the signer.{template.id === "additional_driver" ? " Send one copy to the primary renter and one to the additional driver. It takes effect when both sign." : ""}</p>
      <div className="mt-2"><RecordPicker kinds={template.links} kind={kind} onKind={setKind} picked={picked} onPick={setPicked} /></div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="block"><span className={label}>Name</span><input className={`mt-1 ${input}`} value={name} onChange={(e) => setName(e.target.value)} data-testid="documents-recipient-name" /></label>
        <label className="block"><span className={label}>Email</span><input className={`mt-1 ${input}`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="documents-recipient-email" /></label>
        <label className="block"><span className={label}>Phone (Optional)</span><input className={`mt-1 ${input}`} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
      </div>

      <h3 className="mt-5 text-sm font-semibold">2. Details</h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        {template.fields.map((f) => (
          <label key={f.key} className={`block ${f.kind === "textarea" || f.kind === "items" ? "sm:col-span-3" : ""}`}>
            <span className={label}>{f.label}{f.kind === "money" ? " ($)" : ""}{f.required ? "" : " (Optional)"}</span>
            <FieldInput f={f} value={values[f.key] ?? ""} onChange={(v) => set(f.key, v)} />
            {f.kind === "date" && isYmd(values[f.key]) && <span className="mt-1 block text-[11px] text-muted-foreground">{ownerDateLabel(values[f.key])}</span>}
            {f.help && <span className="mt-1 block text-[11px] text-muted-foreground">{f.help}</span>}
          </label>
        ))}
      </div>
      {schedule.length > 0 && (
        <div className="mt-3 rounded-lg border border-border bg-white p-3 text-xs" data-testid="payment-plan-schedule">
          <div className={label}>Schedule</div>
          <ul className="mt-1 space-y-0.5">{schedule.map((r) => <li key={r.n}>Payment {r.n}: {ownerDateLabel(r.date)}, ${r.amount.toFixed(2)}</li>)}</ul>
        </div>
      )}
      {loan && (
        <div className="mt-3 rounded-lg border border-border bg-white p-3 text-xs" data-testid="loan-summary">
          <div className={label}>Totals</div>
          <ul className="mt-1 space-y-0.5">
            <li>Total Repaid: {money2(loan.total)}</li>
            <li>Interest: {money2(loan.interest)} ({Number.isInteger(loan.pct) ? loan.pct : loan.pct.toFixed(2)}%)</li>
            <li>Final Payment: {ownerDateLabel(loan.final)}</li>
          </ul>
        </div>
      )}
      {earliest && <p className="mt-2 text-xs text-muted-foreground" data-testid="owner-termination-earliest">Earliest End Date: {ownerDateLabel(earliest.date)} ({earliest.why})</p>}

      <h3 className="mt-5 text-sm font-semibold">3. Delivery</h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <label className="block"><span className={label}>Signed Copy To</span><input className={`mt-1 ${input}`} type="email" value={copyTo} onChange={(e) => setCopyTo(e.target.value)} />
          <span className="mt-1 block text-[11px] text-muted-foreground">The signer also gets a copy.</span></label>
        <label className="flex items-center gap-2 self-center text-sm"><input type="checkbox" checked={emailNow} onChange={(e) => setEmailNow(e.target.checked)} data-testid="documents-email-now" /> Email The Link To The Recipient</label>
      </div>

      <h3 className="mt-5 text-sm font-semibold">4. Preview And Send</h3>
      {problems.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-[#D03020]" data-testid="documents-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      <p className="mt-2 text-xs text-muted-foreground">
        {kind !== "none" && picked ? `Linked to ${LINK_LABEL[kind]} ${picked.label}. ` : ""}
        {emailNow ? "On Send, the link is emailed to the signer. No text is sent." : "Send creates the signing link only. Nothing is emailed until you click Email Link."}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy || problems.length > 0} onClick={() => { void preview(); }} className={`${btn} px-4 py-2 text-sm`} data-testid="template-doc-preview">Preview</button>
        <button type="button" disabled={busy || !fingerprint || problems.length > 0} onClick={() => { void send(); }} className={primary} data-testid="template-doc-send">{busy ? "Working" : "Send"}</button>
      </div>
      {!fingerprint && problems.length === 0 && <p className="mt-1 text-[11px] text-muted-foreground">Preview first. Any change needs a new preview.</p>}
      {sentUrl && (
        <div className="mt-3 flex items-center gap-2 text-xs">
          <input readOnly value={sentUrl} className={input} />
          <button type="button" className={btn} onClick={() => { void navigator.clipboard.writeText(sentUrl); toast.success("Link copied"); }}>Copy Link</button>
        </div>
      )}
    </section>
  );
}

export default TemplateDocComposer;
