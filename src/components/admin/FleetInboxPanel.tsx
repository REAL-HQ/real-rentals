import { LinkedVehicleCell } from "./VehicleCell";
import { AppSelect } from "@/components/ui/app-select";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgreementFilingPanel } from "@/components/admin/AgreementFilingPanel";
import { ConfirmDialog } from "./modal";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import {
  Loader2, ChevronLeft, AlertTriangle, CheckCircle2, RotateCw, Eye, Car, Copy, Link2, Upload,
} from "lucide-react";
import {
  createImportBatch, listImportBatches, registerInboxFile, analyzeInboxItem, getImportBatch,
  applyImportDecisions, classifyInboxItem, attachInboxItem, getFleetDocumentFile,
} from "@/lib/fleet-inbox.functions";
import { FinancialDocumentReview } from "@/components/admin/FinancialDocumentReview";
import { DOC_GROUPS, docClassLabel, FIELD_LABELS, HIGH_RISK, suggestBatchVehicle, type Change } from "@/lib/fleet-inbox";
import { EmptyState, StatusPill } from "@/components/admin/ui";
import { FileUploader } from "@/components/FileUploader";
import { ServiceTransactionReview } from "@/components/admin/ServiceTransactionReview";
import { VehicleCombobox } from "@/components/admin/VehicleCombobox";
import { formatVehicleLabel } from "@/lib/vehicle-label";
import { fmtDateTime } from "@/lib/date-format";
import { FleetFileLightbox, FleetFileThumb } from "@/components/admin/FleetFilePreview";
import { PreviewStore } from "@/lib/fleet-file-preview";
import { vehicleFieldDisplay, hideInsuranceNames } from "@/lib/insurance-labels";

const BATCH_LABEL: Record<string, string> = {
  uploading: "Uploading", processing: "Processing", ready: "Ready for Review", needs_attention: "Needs Attention",
  applied: "Applied", partially_applied: "Partially Applied", failed: "Failed",
};
const ITEM_LABEL: Record<string, string> = {
  uploaded: "Waiting to analyze", analyzing: "Analyzing", matching: "Matching", ready: "Ready for Review",
  needs_attention: "Needs Attention", failed: "Failed", duplicate: "Already uploaded", applied: "Applied",
};
const toneOf = (s: string) =>
  s === "failed" ? "red" : s === "needs_attention" || s === "conflict" || s === "partially_applied" ? "amber" : s === "applied" || s === "ready" ? "green" : "neutral";

type Decision = { action: "create" | "match" | "ignore" | null; vehicleId?: string; accept: Set<string>; confirm: Set<string>; applyFinance: boolean };

export function FleetInboxPanel({ isManager }: { isManager: boolean }) {
  const [batchId, setBatchId] = useState<string | null>(null);
  return batchId ? (
    <BatchView batchId={batchId} onBack={() => setBatchId(null)} isManager={isManager} />
  ) : (
    <InboxHome onOpen={setBatchId} />
  );
}

// ------------------------------------------------------------------ home + upload
function InboxHome({ onOpen }: { onOpen: (id: string) => void }) {
  const list = useServerFn(listImportBatches);
  const create = useServerFn(createImportBatch);
  const register = useServerFn(registerInboxFile);
  const analyze = useServerFn(analyzeInboxItem);
  const [batches, setBatches] = useState<any[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef(false);
  const [rows, setRows] = useState<{ key: string; name: string; status: "queued" | "uploading" | "done" | "duplicate" | "rejected" | "failed"; note?: string; file?: File }[]>([]);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [lastBatch, setLastBatch] = useState<string | null>(null);

  const refresh = useCallback(async () => setBatches(await list()), [list]);
  useEffect(() => { void refresh(); }, [refresh]);

  const MAX = 20 * 1024 * 1024;
  const isAccepted = (f: File) => {
    const t = (f.type || "").toLowerCase();
    if (t.startsWith("image/") || t === "application/pdf") return true;
    return !t && /\.(pdf|png|jpe?g|gif|webp|heic|heif)$/i.test(f.name);
  };
  const patch = (key: string, p: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...p } : x)));

  // Single pipeline for Upload Files, Take Photo, drag-and-drop and Retry.
  async function ingest(files: File[], reuseBatch?: string) {
    if (!files.length || busyRef.current) return; // ignore double-clicks / repeated drops while uploading
    const entries = files.map((f) => ({ key: crypto.randomUUID(), name: f.name, file: f,
      status: (!isAccepted(f) ? "rejected" : f.size > MAX ? "rejected" : "queued") as (typeof rows)[number]["status"],
      note: !isAccepted(f) ? "Unsupported type — use PDF or an image" : f.size > MAX ? "Over 20 MB — compress or split it" : undefined }));
    setRows(reuseBatch ? (r) => [...r.filter((x) => x.status !== "failed"), ...entries] : entries);
    const ok = entries.filter((e) => e.status === "queued");
    if (!ok.length) { toast.error("No supported files to upload."); return; }
    busyRef.current = true;
    setBusy(`Uploading 0 of ${ok.length}…`);
    try {
      const id = reuseBatch ?? (await create({ data: {} })).id;
      setLastBatch(id);
      let dups = 0, failed = 0;
      const existingBatches = new Set<string>();
      for (let i = 0; i < ok.length; i++) {
        const { file: f, key } = ok[i];
        setBusy(`Uploading ${i + 1} of ${ok.length}…`);
        patch(key, { status: "uploading" });
        const ext = (f.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
        const path = `inbox/${id}/${crypto.randomUUID()}.${ext}`;
        const { error } = await supabase.storage.from("vehicle-docs").upload(path, f, { contentType: f.type || undefined });
        if (error) { failed++; patch(key, { status: "failed", note: "Upload failed — check your connection and retry" }); continue; }
        try {
          // Server hashes the stored bytes; identical content is never stored twice (safe on retry).
          const r = await register({ data: { batchId: id, path, fileName: f.name, mimeType: f.type || null, sizeBytes: f.size } });
          if (r.duplicate) { dups++; if (r.existingBatchId) existingBatches.add(r.existingBatchId); patch(key, { status: "duplicate", note: "Already uploaded — not stored again" }); }
          else patch(key, { status: "done", note: "Queued for analysis" });
        } catch { failed++; patch(key, { status: "failed", note: "Could not register — retry" }); }
      }
      if (dups) toast.message(`${dups} file(s) were already uploaded and were not stored again. Open the earlier import to see them.`);
      if (failed) { toast.error(`${failed} file(s) failed. Use Retry Failed.`); void refresh(); }
      else if (dups === ok.length) {
        // Nothing new to review: open the import that already holds the original, or stay on the list.
        if (existingBatches.size === 1) onOpen([...existingBatches][0]);
        else void refresh();
      }
      else onOpen(id);
      // Analysis is queued server-side at registration; the worker processes it without this page open.
    } catch {
      toast.error("Could not start the import. Retry.");
      setRows((r) => r.map((x) => (x.status === "queued" ? { ...x, status: "failed", note: "Not uploaded — retry" } : x)));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }
  const failedFiles = rows.filter((r) => r.status === "failed" && r.file).map((r) => r.file!);

  function startPendingUpload() {
    if (!pendingFiles.length || busyRef.current) return;
    const files = pendingFiles;
    setPendingFiles([]);
    void ingest(files);
  }

  return (
    <div className="space-y-6">
      <FileUploader
        value={pendingFiles}
        onChange={setPendingFiles}
        accept="image/*,application/pdf"
        multiple
        maxBytes={MAX}
        camera
        disabled={!!busy}
        busy={!!busy}
        title="Drop Fleet Files Here"
        hint="Add files in as many drops as you need. Nothing uploads until you click Upload Files. REAL RENTALS then sorts each document and prepares updates for your review."
      />

      {pendingFiles.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
          <span className="text-sm text-muted-foreground">
            {pendingFiles.length} File{pendingFiles.length === 1 ? "" : "s"} Ready · Not Uploaded Yet
          </span>
          <button
            type="button"
            onClick={startPendingUpload}
            disabled={!!busy}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-brand px-5 text-sm font-medium text-brand-foreground hover:bg-brand/90 disabled:opacity-50"
          >
            <Upload className="h-4 w-4" /> Upload {pendingFiles.length} File{pendingFiles.length === 1 ? "" : "s"}
          </button>
        </div>
      )}

      {rows.length > 0 && (
        <div className="rounded-xl border border-[#EDEDF0] bg-white divide-y divide-[#EDEDF0]" aria-live="polite">
          {rows.map((r) => (
            <div key={r.key} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <span className="truncate text-[#111114]">{r.name}</span>
              <span className={`shrink-0 text-xs font-medium ${r.status === "done" ? "text-[#1F8A4C]" : r.status === "failed" || r.status === "rejected" ? "text-[#D03020]" : "text-[#55555E]"}`}>
                {{ queued: "Waiting", uploading: "Uploading…", done: "Uploaded", duplicate: "Duplicate", rejected: "Skipped", failed: "Failed" }[r.status]}
                {r.note ? ` · ${r.note}` : ""}
              </span>
            </div>
          ))}
          {failedFiles.length > 0 && !busy && lastBatch && (
            <div className="px-4 py-2.5 text-right">
              <button onClick={() => void ingest(failedFiles, lastBatch)} className="min-h-[36px] rounded-md bg-[#D03020] text-white px-4 text-sm font-medium">Retry Failed</button>
            </div>
          )}
        </div>
      )}

      <AgreementFilingPanel />

      <div>
        <h3 className="text-[13px] font-semibold text-[#111114] mb-2">Imports</h3>
        {batches === null ? (
          <p className="text-sm text-[#9A9AA3]">Loading…</p>
        ) : batches.length === 0 ? (
          <EmptyState title="No Imports Yet" hint="Uploaded files appear here as an import you can review." />
        ) : (
          <div className="rounded-xl border border-[#EDEDF0] bg-white divide-y divide-[#EDEDF0]">
            {batches.map((b) => (
              <button key={b.id} onClick={() => onOpen(b.id)} className="w-full text-left px-4 py-3 min-h-[44px] flex items-center gap-3 hover:bg-[#FAFAFB]">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-[#111114] truncate">{b.label}</div>
                  <div className="text-xs text-[#9A9AA3]">
                    {b.source === "email" ? "Email · " : "Upload · "}{b.files} file{b.files === 1 ? "" : "s"} · {b.vehicles} vehicle entr{b.vehicles === 1 ? "y" : "ies"}
                    {b.newVehicles ? ` · ${b.newVehicles} new` : ""}{b.conflicts ? ` · ${b.conflicts} conflicts` : ""}
                  </div>
                </div>
                <StatusPill tone={toneOf(b.status) as any}>{BATCH_LABEL[b.status] ?? b.status}</StatusPill>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ batch review
function BatchView({ batchId, onBack, isManager }: { batchId: string; onBack: () => void; isManager: boolean }) {
  const get = useServerFn(getImportBatch);
  const apply = useServerFn(applyImportDecisions);
  const analyze = useServerFn(analyzeInboxItem);
  const classify = useServerFn(classifyInboxItem);
  const attach = useServerFn(attachInboxItem);
  const fileFn = useServerFn(getFleetDocumentFile);
  const [d, setD] = useState<any | null>(null);
  const [dec, setDec] = useState<Record<string, Decision>>({});
  const [confirming, setConfirming] = useState(false);
  const [applying, setApplying] = useState(false);
  const [results, setResults] = useState<any[] | null>(null);
  // One bounded preview cache per open batch; object URLs are revoked when it closes.
  const [previews, setPreviews] = useState<PreviewStore | null>(null);
  useEffect(() => {
    const st = new PreviewStore((documentId) => fileFn({ data: { documentId } }));
    setPreviews(st);
    return () => st.dispose();
  }, [fileFn, batchId]);
  const [lightbox, setLightbox] = useState<number | null>(null);

  const [loadError, setLoadError] = useState<string | null>(null);
  const load = useCallback(async () => {
    let r: any;
    try {
      r = await get({ data: { batchId } });
    } catch (e) {
      setLoadError(e instanceof Error && e.message ? e.message : "Could not load this import.");
      return;
    }
    setLoadError(null);
    setD(r);
    setDec((prev) => {
      const next = { ...prev };
      for (const p of r.proposals) {
        if (!next[p.id]) next[p.id] = { action: null, vehicleId: p.match_vehicle_id ?? undefined, accept: new Set(), confirm: new Set(), applyFinance: false };
      }
      return next;
    });
  }, [get, batchId]);
  useEffect(() => { void load(); }, [load]);
  // Poll while anything is still being processed.
  useEffect(() => {
    if (!d) return;
    const busy = d.items.some((i: any) => ["uploaded", "analyzing", "matching"].includes(i.status));
    if (!busy) return;
    // Fast while a file is being read; slower while files only wait for a scheduled retry.
    const active = d.items.some((i: any) => ["analyzing", "matching"].includes(i.status) || (i.status === "uploaded" && i.job?.state !== "retry_wait"));
    const t = setInterval(() => void load(), active ? 3000 : 15000);
    return () => clearInterval(t);
  }, [d, load]);
  // Email and uploaded files are analyzed by the server-side queue worker; the page only displays progress.

  const setOne = (id: string, patch: Partial<Decision>) => setDec((p) => ({ ...p, [id]: { ...p[id], ...patch } }));

  async function openFile(documentId: string) {
    try {
      const f = await fileFn({ data: { documentId } });
      const bin = atob(f.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: f.mimeType }));
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch { toast.error("Could not open the file."); }
  }

  const pending = useMemo(() => (d?.proposals ?? []).filter((p: any) => p.status === "pending" || p.status === "failed"), [d]);
  const selected = pending.filter((p: any) => dec[p.id]?.action);

  function selectAllSafe() {
    setDec((prev) => {
      const next = { ...prev };
      for (const p of pending) {
        const issuesBlock = (p.issues ?? []).some((s: string) => /not valid|conflict|unreadable/i.test(s));
        if (p.kind === "new" && !issuesBlock && p.vin_check?.formatValid) next[p.id] = { ...next[p.id], action: "create" };
        else if (p.kind === "match") {
          const safe = (p.changes as Change[]).filter((c) => c.safe).map((c) => c.field);
          next[p.id] = { ...next[p.id], action: "match", vehicleId: p.match_vehicle_id, accept: new Set(safe) };
        }
      }
      return next;
    });
  }

  async function commit() {
    setApplying(true);
    try {
      const decisions = selected.map((p: any) => {
        const x = dec[p.id];
        return { proposalId: p.id, action: x.action!, vehicleId: x.vehicleId, acceptFields: [...x.accept], confirmHighRisk: [...x.confirm], applyFinance: x.applyFinance };
      });
      const r = await apply({ data: { batchId, decisions } });
      setResults(r.results);
      const okN = r.results.filter((x) => x.ok).length;
      toast[okN === r.results.length ? "success" : "warning"](`${okN} of ${r.results.length} applied`);
      setConfirming(false);
      setDec({});
      await load();
    } catch { toast.error("Apply failed — nothing was claimed as done."); }
    finally { setApplying(false); }
  }

  if (!d && loadError) return (
    <div className="space-y-3">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-[13px] text-[#55555E] hover:text-[#111114] min-h-[44px]">Back</button>
      <p role="alert" className="text-sm text-[#D03020]">Could Not Load This Import. {loadError}</p>
      <button onClick={() => void load()} className="min-h-[36px] rounded-md border border-[#EDEDF0] px-4 text-sm font-medium">Retry</button>
    </div>
  );
  if (!d) return (
    <div className="space-y-3">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-[13px] text-[#55555E] hover:text-[#111114] min-h-[44px]">Back</button>
      <p className="text-sm text-[#9A9AA3]">Loading…</p>
    </div>
  );
  const props = d.proposals as any[];
  const counts = {
    files: d.items.length,
    vehicles: props.length,
    newV: props.filter((p) => p.kind === "new").length,
    matched: props.filter((p) => p.kind === "match").length,
    conflicts: props.filter((p) => p.kind === "conflict").length,
    unclassified: d.items.filter((i: any) => i.doc_class === "unknown" || i.status === "failed").length,
    docs: new Set(d.items.filter((i: any) => i.status !== "duplicate").map((i: any) => i.document_id)).size,
  };
  const itemById = Object.fromEntries(d.items.map((i: any) => [i.id, i]));
  const vehLabel = (id: string) => { const v = d.vehicles.find((x: any) => x.id === id); return v ? formatVehicleLabel(v) : "—"; };
  const batchVehicleHint = suggestBatchVehicle(props.map((x: any) => x.match_vehicle_id));
  const creates = selected.filter((p: any) => dec[p.id].action === "create");
  const matches = selected.filter((p: any) => dec[p.id].action === "match");
  const ignores = selected.filter((p: any) => dec[p.id].action === "ignore");
  const linkDocs = new Set([...creates, ...matches].map((p: any) => itemById[p.item_id]?.document_id)).size;

  return (
    <div className="space-y-5 pb-24">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-[13px] text-[#55555E] hover:text-[#111114] min-h-[44px]">
        <ChevronLeft className="w-4 h-4" /> Inbox
      </button>
      <div className="flex flex-wrap items-start gap-3 justify-between">
        <div>
          <h2 className="text-xl font-semibold text-[#111114]">{d.batch.label}</h2>
          <p className="text-sm text-[#55555E]">{counts.vehicles} Vehicle{counts.vehicles === 1 ? "" : "s"} Found{(d.transactions ?? []).length ? ` · ${(d.transactions ?? []).length} Service Transaction${(d.transactions ?? []).length === 1 ? "" : "s"}` : ""}</p>
        </div>
        <StatusPill tone={toneOf(d.batch.status) as any}>{BATCH_LABEL[d.batch.status] ?? d.batch.status}</StatusPill>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {[
          ["Files", counts.files], ["Source documents", counts.docs], ["New vehicles", counts.newV],
          ["Existing matches", counts.matched], ["Conflicts", counts.conflicts], ["Couldn't classify", counts.unclassified],
        ].map(([l, n]) => (
          <div key={l as string} className="rounded-xl border border-[#EDEDF0] bg-white px-3 py-2.5">
            <div className="text-[11px] tracking-wider text-[#9A9AA3]">{l}</div>
            <div className="text-lg font-semibold text-[#111114]">{n}</div>
          </div>
        ))}
      </div>

      {d.email && (
        <section className="rounded-xl border border-[#EDEDF0] bg-white">
          <header className="px-4 py-3 border-b border-[#EDEDF0] text-[13px] font-semibold">Received by Email</header>
          <div className="px-4 py-3 space-y-1 text-sm">
            <div><span className="text-[#9A9AA3]">From:</span> {d.email.from_name ? `${d.email.from_name} <${d.email.from_address}>` : d.email.from_address}</div>
            <div><span className="text-[#9A9AA3]">Subject:</span> {d.email.subject || "(No Subject)"}</div>
            <div><span className="text-[#9A9AA3]">Received:</span> {fmtDateTime(d.email.received_at)}</div>
            {(d.email.attachments ?? []).filter((a: any) => a.outcome && a.outcome !== "stored" && a.outcome !== "duplicate_of_existing").map((a: any, i: number) => (
              <div key={i} className="text-xs text-[#B45309]">{a.file_name ?? "Attachment"} — Not Imported ({String(a.outcome).replace(/_/g, " ")})</div>
            ))}
            {d.email.text_body && (
              <details className="pt-1"><summary className="cursor-pointer text-xs text-[#55555E]">Show Email Body</summary>
                <pre className="mt-2 whitespace-pre-wrap break-words text-xs text-[#33333A] max-h-80 overflow-auto bg-[#FAFAFB] rounded-md p-3">{d.email.text_body}</pre>
              </details>
            )}
          </div>
        </section>
      )}

      {d.queue?.pausedReason && (
        <div role="status" className="rounded-xl border border-[#F5C26B] bg-[#FFF8EB] px-4 py-3 text-sm text-[#7A4B00]">
          Automatic Analysis Is Paused — {d.queue.pausedReason}. Files stay queued and resume on their own once this is resolved.
        </div>
      )}

      <ServiceTransactionReview d={d} isManager={isManager} reload={load} openFile={openFile} />
      <FinancialDocumentReview d={d} isManager={isManager} openFile={openFile} />

      {/* Files */}
      <section className="rounded-xl border border-[#EDEDF0] bg-white">
        <FleetFileLightbox items={d.items} index={lightbox} store={previews} onIndex={setLightbox} onClose={() => setLightbox(null)} openOriginal={openFile} />
        <header className="px-4 py-3 border-b border-[#EDEDF0] text-[13px] font-semibold">Files</header>
        <div className="divide-y divide-[#EDEDF0]">
          {d.items.map((it: any) => (
            <div key={it.id} data-item-row={it.id} className="px-4 py-3 flex flex-wrap items-center gap-2">
              <FleetFileThumb item={it} store={previews} onOpen={() => setLightbox(d.items.indexOf(it))} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium truncate">{it.file_name}</div>
                <div className="text-xs text-[#9A9AA3]">
                  {docClassLabel(it.doc_class)}{it.class_confidence && it.doc_class ? ` · ${it.class_confidence} confidence` : ""}
                  {it.extraction ? ` · ${it.extraction.vehicleCount} vehicle entr${it.extraction.vehicleCount === 1 ? "y" : "ies"}` : ""}
                  {it.error ? ` · ${it.error}` : ""}
                </div>
                {it.job && it.job.state === "retry_wait" && (
                  <div className="text-xs text-[#B45309] mt-0.5">Retrying Automatically · Attempt {it.job.attempts + 1} Of {it.job.maxAttempts}{it.job.nextRunAt ? ` · Next Try ${new Date(it.job.nextRunAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })}` : ""}</div>
                )}
                {it.job && it.job.state === "queued" && it.status === "uploaded" && <div className="text-xs text-[#9A9AA3] mt-0.5">Queued For Automatic Analysis</div>}
                {it.job && it.job.state === "dead" && it.status === "failed" && <div className="text-xs text-[#D03020] mt-0.5">Automatic Retries Used Up · Use Retry Analysis</div>}
                {(it.warnings ?? []).length > 0 && <div className="text-xs text-[#B45309] mt-0.5">{it.warnings.slice(0, 2).join(" · ")}</div>}
              </div>
              <StatusPill tone={toneOf(it.status) as any}>
                {["analyzing", "matching", "uploaded"].includes(it.status) && <Loader2 className="w-3 h-3 animate-spin inline mr-1" />}
                {it.status === "duplicate" && <Copy className="w-3 h-3 inline mr-1" />}
                {ITEM_LABEL[it.status] ?? it.status}
              </StatusPill>
              {it.document_id && (
                <button onClick={() => openFile(it.document_id)} className="min-h-[36px] px-2 text-xs inline-flex items-center gap-1 text-[#55555E] hover:text-[#111114]"><Eye className="w-3.5 h-3.5" /> View</button>
              )}
              {["failed", "needs_attention"].includes(it.status) && (
                <button onClick={async () => { const r = await analyze({ data: { itemId: it.id } }); if (!r.ok) toast.error(r.error); void load(); }} className="min-h-[36px] px-2 text-xs inline-flex items-center gap-1 text-[#D03020]"><RotateCw className="w-3.5 h-3.5" /> Retry Analysis</button>
              )}
              {!["duplicate", "analyzing", "applied"].includes(it.status) && (
                <AppSelect aria-label="Classify Manually" value="" onChange={async (e) => { if (!e.target.value) return; await classify({ data: { itemId: it.id, docClass: e.target.value } }); void load(); }}
                  className="min-h-[36px] rounded-md border border-[#EDEDF0] bg-white text-xs px-2">
                  <option value="">Classify…</option>
                  {DOC_GROUPS.map((g) => (
                    <optgroup key={g.group} label={g.group}>{g.classes.map((c) => <option key={c} value={c}>{docClassLabel(c)}</option>)}</optgroup>
                  ))}
                </AppSelect>
              )}
              {it.document_id && it.status !== "duplicate" && d.vehicles.length > 0 && (
                <div className="min-w-[12rem] max-w-[16rem]">
                  <VehicleCombobox
                    vehicles={d.vehicles as any}
                    value={null}
                    onChange={async (id) => {
                      if (!id) return;
                      const r = await attach({ data: { itemId: it.id, vehicleId: id } });
                      r.ok ? toast.success("Attached") : toast.error(r.error);
                    }}
                    placeholder="Attach to vehicle…"
                    allowNone={false}
                    aria-label="Attach To Vehicle"
                    triggerClassName="h-9 text-xs"
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {results && (
        <section className="rounded-xl border border-[#EDEDF0] bg-white p-4 space-y-1">
          <div className="text-[13px] font-semibold mb-1">Last apply</div>
          {results.map((r) => (
            <div key={r.proposalId} className={`text-xs ${r.ok ? "text-[#1F7F36]" : "text-[#D70015]"}`}>
              {r.ok ? <CheckCircle2 className="w-3.5 h-3.5 inline mr-1" /> : <AlertTriangle className="w-3.5 h-3.5 inline mr-1" />}
              {(props.find((p) => p.id === r.proposalId)?.vin ?? "Entry")} — {r.message}
            </div>
          ))}
        </section>
      )}

      {/* Proposals */}
      {props.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[13px] font-semibold mr-auto">Vehicles</h3>
          {isManager ? (
            <button
              onClick={selectAllSafe}
              disabled={!pending.length}
              className="min-h-[44px] rounded-md border border-[#EDEDF0] bg-white px-4 text-sm font-medium disabled:opacity-40"
            >
              Select All Safe
            </button>
          ) : (
            /* A Coordinator prepares; a Manager applies. Saying so beats a
               screen that is simply missing its buttons. */
            <span className="text-xs text-[#9A9AA3]">
              Ready for Manager review — applying details to a vehicle is Manager-only.
            </span>
          )}
        </div>
      )}
      <div className="space-y-3">
        {props.map((p) => (
          <ProposalCard key={p.id} p={p} item={itemById[p.item_id]} dec={dec[p.id]} setOne={(patch) => setOne(p.id, patch)}
            vehicles={d.vehicles} vehLabel={vehLabel} batchVehicleHint={batchVehicleHint} finance={d.finance.filter((f: any) => f.proposal_id === p.id)} isManager={isManager} />
        ))}
      </div>

      {isManager && selected.length > 0 && (
        <div className="fixed bottom-0 inset-x-0 md:left-auto md:right-6 md:bottom-6 md:w-auto z-30 bg-white border-t md:border md:rounded-xl border-[#EDEDF0] shadow-lg p-3 flex items-center gap-3">
          <span className="text-sm text-[#55555E]">{selected.length} selected</span>
          <button onClick={() => setConfirming(true)} className="min-h-[44px] rounded-md bg-[#D03020] text-white px-5 text-sm font-medium ml-auto">
            {creates.length && !matches.length ? "Create Selected" : "Apply Selected"}
          </button>
        </div>
      )}

      {confirming && (
        <ConfirmDialog title="Before You Apply" onCancel={() => setConfirming(false)} onConfirm={commit} busy={applying}
          confirmLabel={applying ? <Loader2 className="w-4 h-4 animate-spin" /> : "Apply"}>
          <ul className="text-sm text-muted-foreground space-y-1.5 list-disc pl-5">
            {creates.length > 0 && <li>{creates.length} vehicle{creates.length === 1 ? "" : "s"} will be created</li>}
            {matches.length > 0 && <li>{matches.length} existing vehicle{matches.length === 1 ? "" : "s"} updated with accepted changes</li>}
            {ignores.length > 0 && <li>{ignores.length} entr{ignores.length === 1 ? "y" : "ies"} ignored</li>}
            {linkDocs > 0 && <li>{linkDocs} document{linkDocs === 1 ? "" : "s"} linked (stored once)</li>}
            {creates.length + matches.length > 0 && <li>{creates.length + matches.length} document relationship{creates.length + matches.length === 1 ? "" : "s"} created</li>}
            {creates.length > 0 && <li>Extracted fields, including shared insurance, applied to new vehicles</li>}
          </ul>
          <p className="text-xs text-muted-foreground">Everything is re-checked on the server first.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function ProposalCard({ p, item, dec, setOne, vehicles, vehLabel, batchVehicleHint, finance, isManager }: {
  p: any; item: any; dec?: Decision; setOne: (patch: Partial<Decision>) => void; vehicles: any[];
  vehLabel: (id: string) => string; batchVehicleHint?: string | null; finance: any[]; isManager: boolean;
}) {
  if (!dec) return null;
  const done = p.status === "applied" || p.status === "ignored";
  const title = [p.identity?.year, p.identity?.make, p.identity?.model].filter(Boolean).join(" ") || "Unidentified vehicle";
  const changes = (p.changes ?? []) as Change[];
  const heading =
    p.kind === "new" ? "New vehicle detected" : p.kind === "match" ? `Matches ${vehLabel(p.match_vehicle_id)}` :
    p.kind === "conflict" ? "Review required — conflict" : "Couldn't identify vehicle";
  const toggle = (set: Set<string>, f: string) => { const n = new Set(set); n.has(f) ? n.delete(f) : n.add(f); return n; };

  return (
    <div className={`rounded-xl border bg-white p-4 ${p.kind === "conflict" ? "border-[#F59E0B]" : "border-[#EDEDF0]"} ${done ? "opacity-70" : ""}`}>
      <div className="flex flex-wrap items-start gap-2">
        <Car className="w-4 h-4 mt-0.5 text-[#9A9AA3]" />
        <div className="min-w-0 flex-1">
          <div className="text-[11px] tracking-wider text-[#9A9AA3]">{heading}</div>
          <div className="text-[15px] font-semibold text-[#111114]">{title}</div>
          {p.kind === "match" && p.match_vehicle_id ? <div className="my-1.5"><LinkedVehicleCell vehicleId={p.match_vehicle_id} /></div> : null}
          <div className="text-xs text-[#55555E] break-all">
            VIN {p.vin ?? "—"}{p.vin_check?.checkDigitValid === true ? " ✓" : ""}
            {" · "}Source: {item?.file_name ?? "file"}{p.page ? `, page ${p.page}` : ""}
            {p.match_basis ? ` · matched by ${p.match_basis.replace("_", " ")}` : ""}
          </div>
        </div>
        {done ? (
          <StatusPill tone={p.status === "applied" ? "green" : "neutral"}>{p.status === "applied" ? "Applied" : "Ignored"}</StatusPill>
        ) : p.status === "failed" ? <StatusPill tone="red">Failed — {p.result?.message ?? ""}</StatusPill> : null}
      </div>

      <ServiceSummary fields={p.fields} />

      {(p.issues ?? []).length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {p.issues.map((s: string) => <li key={s} className="text-xs text-[#B45309] flex gap-1"><AlertTriangle className="w-3.5 h-3.5 shrink-0" />{s}</li>)}
        </ul>
      )}

      {changes.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-xs min-w-[420px]">
            <thead><tr className="text-left text-[#9A9AA3]">
              {p.kind !== "new" && !done && isManager && <th className="py-1 w-6"></th>}
              <th className="py-1">Field</th>{p.kind !== "new" && <th>Current</th>}<th>{p.kind === "new" ? "Value" : "Proposed"}</th><th>Confidence</th>
            </tr></thead>
            <tbody>
              {changes.map((c) => (
                <tr key={c.field} className="border-t border-[#F2F2F4]">
                  {p.kind !== "new" && !done && isManager && (
                    <td className="py-1.5">
                      <input type="checkbox" aria-label={`Accept ${c.label}`} checked={dec.accept.has(c.field)}
                        onChange={() => setOne({ accept: toggle(dec.accept, c.field), action: dec.action ?? "match", vehicleId: dec.vehicleId ?? p.match_vehicle_id })} />
                    </td>
                  )}
                  <td className="py-1.5 font-medium">{c.label}{c.risk === "high" && <span className="ml-1 text-[10px] text-[#D03020]">HIGH-RISK</span>}</td>
                  {p.kind !== "new" && <td className="text-[#9A9AA3]">{vehicleFieldDisplay(c.field, c.current, c.label) ?? "—"}</td>}
                  <td className={c.kind === "conflict" ? "text-[#B45309] font-medium" : ""}>{vehicleFieldDisplay(c.field, c.proposed, c.label)}{c.note ? <div className="text-[10px] text-[#B45309]">{hideInsuranceNames(c.note)}</div> : null}</td>
                  <td>{c.confidence}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {p.kind !== "new" && !done && changes.some((c) => (HIGH_RISK.has(c.field) || c.kind === "conflict") && dec.accept.has(c.field)) && (
            <div className="mt-2 space-y-1">
              {changes.filter((c) => (HIGH_RISK.has(c.field) || c.kind === "conflict") && dec.accept.has(c.field)).map((c) => (
                <label key={c.field} className="flex items-center gap-2 text-xs text-[#D03020]">
                  <input type="checkbox" checked={dec.confirm.has(c.field)} onChange={() => setOne({ confirm: toggle(dec.confirm, c.field) })} />
                  I confirm changing {c.label} from {vehicleFieldDisplay(c.field, c.current, c.label) ?? "blank"} to {vehicleFieldDisplay(c.field, c.proposed, c.label)} based on this document
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      {isManager && finance.length > 0 && !done && (
        <div className="mt-3 rounded-lg bg-[#FAFAFB] p-3 text-xs space-y-1">
          <div className="font-semibold">Finance details found (Admin/Manager only)</div>
          {finance.map((f) => (
            <label key={f.field} className="flex items-center gap-2">
              <input type="checkbox" checked={dec.confirm.has(f.field)} onChange={() => setOne({ confirm: toggle(dec.confirm, f.field), applyFinance: true })} />
              {FIELD_LABELS[f.field] ?? f.field}: <span className="font-medium">{f.value}</span> <span className="text-[#9A9AA3]">({f.confidence})</span>
            </label>
          ))}
          <div className="text-[#9A9AA3]">Only fills blanks in the vehicle's finance record; never overwrites.</div>
        </div>
      )}

      {!done && (
        <div className="mt-3 flex flex-wrap gap-2 items-center">
          {/* Creating or matching WRITES to the vehicle, so those two are
              Manager-and-above, as the server now requires. Dismissing a
              proposal changes no vehicle and stays part of preparing the
              queue for review. */}
          {isManager && p.kind === "new" && (
            <ActionBtn active={dec.action === "create"} onClick={() => setOne({ action: dec.action === "create" ? null : "create" })} disabled={!p.vin_check?.formatValid}>Create Vehicle</ActionBtn>
          )}
          {isManager && (
            <ActionBtn
              active={dec.action === "match"}
              onClick={() => setOne({
                action: dec.action === "match" ? null : "match",
                vehicleId: dec.vehicleId ?? p.match_vehicle_id ?? batchVehicleHint ?? vehicles[0]?.id,
              })}
              disabled={!vehicles.length}
            >
              <Link2 className="w-3.5 h-3.5" />
              {p.kind === "new" ? "Match Existing" : "Apply to Vehicle"}
            </ActionBtn>
          )}
          {isManager && dec.action === "match" && (
            <div className="min-w-[14rem] max-w-full">
              <VehicleCombobox
                vehicles={vehicles as any}
                value={dec.vehicleId ?? null}
                onChange={(id) => setOne({ vehicleId: id ?? undefined })}
                allowNone={false}
                aria-label="Match Vehicle"
                triggerClassName="min-h-[44px] text-xs"
              />
            </div>
          )}
          <ActionBtn active={dec.action === "ignore"} onClick={() => setOne({ action: dec.action === "ignore" ? null : "ignore" })}>Ignore</ActionBtn>
          {isManager && p.kind !== "new" && changes.some((c) => c.safe) && (
            <button onClick={() => setOne({ action: "match", vehicleId: dec.vehicleId ?? p.match_vehicle_id, accept: new Set(changes.filter((c) => c.safe).map((c) => c.field)) })}
              className="min-h-[44px] px-3 text-xs text-[#D03020]">Accept Safe Changes</button>
          )}
        </div>
      )}
    </div>
  );
}

function ActionBtn({ active, onClick, disabled, children }: { active: boolean; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled}
      className={`min-h-[44px] px-4 rounded-md text-sm font-medium inline-flex items-center gap-1.5 border disabled:opacity-40 ${active ? "bg-[#111114] text-white border-[#111114]" : "bg-white border-[#EDEDF0] text-[#111114]"}`}>
      {children}
    </button>
  );
}

/** Proposed service event, shown before anything changes vehicle history. */
function ServiceSummary({ fields }: { fields: any }) {
  const f = (k: string) => fields?.[k]?.value as string | undefined;
  if (!f("service_date") && !f("vendor") && !f("service_items") && !f("service_description") && !f("total")) return null;
  let items: { description: string; amount: number | null }[] = [];
  try { items = JSON.parse(f("service_items") ?? "[]"); } catch { items = []; }
  if (!items.length && f("service_description")) items = [{ description: String(f("service_description")), amount: null }];
  const Cell = ({ k, v }: { k: string; v?: string | null }) => (
    <div><div className="text-[10px] font-semibold tracking-[0.08em] text-[#9A9AA3]">{k}</div><div className="text-[13px] text-[#111114]">{v || "Unknown"}</div></div>
  );
  return (
    <div className="mt-3 rounded-lg border border-[#EDEDF0] bg-[#FAFAFB] p-3">
      <div className="mb-2 text-[12px] font-semibold text-[#111114]">Proposed Service Record</div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Cell k="Service Date" v={f("service_date")} />
        <Cell k="Vendor" v={f("vendor")} />
        <Cell k="Mileage" v={f("current_odometer") ? `${Number(f("current_odometer")).toLocaleString("en-US")} mi` : null} />
        <Cell k="Total" v={f("total") ? `$${f("total")}` : null} />
      </div>
      {items.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[12px] text-[#55555E]">
          {items.map((i, n) => <li key={n}>• {i.description}{i.amount != null ? ` — $${i.amount}` : ""}</li>)}
        </ul>
      )}
      <div className="mt-2 text-[11px] text-[#9A9AA3]">Approving creates one service record, one linked expense and one dated mileage reading, all pointing back to this document.</div>
    </div>
  );
}
