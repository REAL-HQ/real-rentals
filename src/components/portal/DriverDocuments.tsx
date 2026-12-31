import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Download, ExternalLink, FileText, Loader2, Lock,
} from "lucide-react";
import { useViewAsServerFn } from "@/components/portal/view-as-context";
import { FileUploader } from "@/components/FileUploader";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import {
  DOC_CATEGORIES,
  confirmDocumentUpload,
  createDocumentUploadUrl,
  driverCanUploadCategory,
  isMultiFileCategory,
  type DocCategory,
  type VaultDocument,
} from "@/lib/documents.functions";
import { DRIVER_PORTAL_INTERNAL_CATEGORIES } from "@/lib/driver-portal-documents";
import { fmtDate, fmtDateTime } from "@/lib/date-format";
import {
  DRIVER_DOC_SECTION_TITLES,
  buildDriverDocRows,
  driverDocsHeadline,
  driverFilePreview,
  driverFileSize,
  stepFileIndex,
  summarizeDriverDocs,
  type DriverDocRow,
  type DriverDocSection,
  type DriverDocStatus,
} from "@/lib/driver-documents-page";
import { hideInsuranceNames } from "@/lib/insurance-labels";

const MAX_MB = 15;

const STATUS_STYLE: Record<DriverDocStatus, string> = {
  Current: "border-[rgba(76,217,100,0.30)] bg-[rgba(76,217,100,0.14)] text-[#1F7F36]",
  Expiring: "border-[rgba(255,204,51,0.40)] bg-[rgba(255,204,51,0.20)] text-[#946800]",
  Expired: "border-[rgba(255,59,48,0.30)] bg-[rgba(255,59,48,0.10)] text-[#D70015]",
  Missing: "border-[#E6E6EA] bg-[#F4F4F6] text-[#55555E]",
};

export function DocStatusPill({ status }: { status: DriverDocStatus }) {
  return (
    <span
      data-doc-status={status}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${STATUS_STYLE[status]}`}
    >
      {status === "Expired" || status === "Expiring" ? <AlertTriangle className="h-3 w-3" /> : null}
      {status === "Current" ? <CheckCircle2 className="h-3 w-3" /> : null}
      {status}
    </span>
  );
}

function rowSubtitle(row: DriverDocRow): string {
  if (row.latest) {
    const parts = [row.latest.file_name ?? "Document", `Uploaded ${fmtDate(row.latest.created_at)}`];
    if (row.latest.expires_at) parts.push(`Expires ${fmtDate(row.latest.expires_at)}`);
    return parts.join(" · ");
  }
  if (row.files.length) return "Only Previous Files On Record";
  return row.canUpload ? "Not On File" : "Filed By Our Team";
}

/**
 * The driver Documents list: Needs Attention first, then what is on file, then
 * what is not on file. Every row opens a window with the details, every file
 * (newest first, arrows to page through them) and the upload.
 */
export function DriverDocuments({
  documents,
  loading,
  readOnly = false,
  onChanged,
}: {
  documents: readonly VaultDocument[];
  loading: boolean;
  /** Staff View As: nothing can be uploaded. */
  readOnly?: boolean;
  /** Called after an upload so the page can reload its documents. */
  onChanged?: () => void;
}) {
  const startUpload = useViewAsServerFn(createDocumentUploadUrl);
  const confirmUpload = useViewAsServerFn(confirmDocumentUpload);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [index, setIndex] = useState(0);

  const rows = useMemo(
    () =>
      buildDriverDocRows(documents, {
        // The driver never sees internal sections, not even as an empty "Not On File" row.
        categories: DOC_CATEGORIES.filter((c) => !DRIVER_PORTAL_INTERNAL_CATEGORIES.includes(c.key)),
        canUpload: driverCanUploadCategory,
        isMulti: isMultiFileCategory,
      }),
    [documents],
  );
  const summary = useMemo(() => summarizeDriverDocs(rows), [rows]);
  const open = rows.find((r) => r.key === openKey) ?? null;

  async function uploadDoc(category: DocCategory, file: File) {
    if (file.size > MAX_MB * 1024 * 1024) throw new Error(`Files must be under ${MAX_MB} MB`);
    try {
      const signed = await startUpload({
        data: { applicationId: undefined, category, fileName: file.name, mimeType: file.type || "application/octet-stream", internal: undefined },
      });
      const { error } = await supabase.storage.from(signed.bucket).uploadToSignedUrl(signed.path, signed.token, file);
      if (error) throw new Error(error.message);
      await confirmUpload({
        data: {
          applicationId: signed.applicationId!,
          category,
          path: signed.path,
          fileName: file.name,
          mimeType: file.type || (null as any),
          sizeBytes: file.size,
          internal: false,
        },
      });
      toast.success("Document uploaded");
      setIndex(0);
      onChanged?.();
    } catch (err: any) {
      throw new Error(err?.message || "Upload failed");
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-6 text-[13px] text-[#55555E]">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading documents…
      </div>
    );
  }

  const sections: DriverDocSection[] = ["attention", "onFile", "notOnFile"];
  return (
    <div className="space-y-5" data-testid="driver-documents">
      <div className="flex flex-wrap items-center gap-2 text-[12px]" data-testid="driver-documents-summary">
        <span className="font-semibold text-[#111114]">{driverDocsHeadline(summary) || "No Documents Yet"}</span>
      </div>

      {sections.map((section) => {
        const list = rows.filter((r) => r.section === section);
        if (list.length === 0) return null;
        return (
          <section key={section} data-doc-section={section}>
            <h4 className="mb-2 flex items-center gap-2 text-[12px] font-semibold text-[#55555E]">
              {DRIVER_DOC_SECTION_TITLES[section]}
              <span className="rounded-full bg-[#F4F4F6] px-1.5 py-0.5 text-[10.5px] text-[#77777F]">{list.length}</span>
            </h4>
            <ul className="divide-y divide-[#EDEDF0] overflow-hidden rounded-xl border border-[#EDEDF0] bg-white">
              {list.map((row) => (
                <li key={row.key}>
                  <button
                    type="button"
                    data-doc-row={row.key}
                    onClick={() => { setIndex(0); setOpenKey(row.key); }}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[#FAFAFB] focus:outline-none focus-visible:bg-[#FAFAFB]"
                  >
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#F4F4F6] text-[#55555E]">
                      <FileText className="h-4 w-4" strokeWidth={1.75} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-medium text-[#111114]">{row.title}</span>
                        <DocStatusPill status={row.status} />
                        {row.activeCount > 0 ? (
                          <span className="rounded-full border border-[#E6E6EA] bg-white px-2 py-0.5 text-[10.5px] font-semibold text-[#55555E]">
                            {row.activeCount === 1 ? "1 File" : `${row.activeCount} Files`}
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 block truncate text-[11.5px] text-[#77777F]">{rowSubtitle(row)}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#A0A0A8]" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      <DriverDocumentModal
        row={open}
        index={index}
        onIndex={setIndex}
        onClose={() => setOpenKey(null)}
        readOnly={readOnly}
        onUpload={(file) => uploadDoc(open!.key as DocCategory, file)}
      />
    </div>
  );
}

async function downloadFile(file: VaultDocument) {
  if (!file.url) return;
  try {
    const res = await fetch(file.url);
    if (!res.ok) throw new Error("fetch failed");
    const blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = file.file_name || "document";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  } catch {
    window.open(file.url, "_blank", "noopener,noreferrer");
  }
}

function DriverDocumentModal({
  row, index, onIndex, onClose, readOnly, onUpload,
}: {
  row: DriverDocRow | null;
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  readOnly: boolean;
  onUpload: (file: File) => Promise<unknown>;
}) {
  const count = row?.files.length ?? 0;
  const paged = count > 1;

  // Left and Right arrow keys page through the files while the window is open.
  useEffect(() => {
    if (!row || !paged) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "ArrowLeft") { e.preventDefault(); onIndex(stepFileIndex(index, -1, count)); }
      else if (e.key === "ArrowRight") { e.preventDefault(); onIndex(stepFileIndex(index, 1, count)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [row, paged, index, count, onIndex]);

  const file = row ? row.files[Math.min(index, Math.max(0, count - 1))] ?? null : null;
  const preview = file ? driverFilePreview(file) : "none";
  const isLatest = Boolean(file && row && file.id === row.files[0]?.id);

  return (
    <Dialog open={row != null} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        data-testid="driver-document-modal"
        className="max-h-[90vh] w-[calc(100%-1.5rem)] max-w-2xl gap-0 overflow-y-auto rounded-2xl p-0"
      >
        {row ? (
          <>
            <div className="border-b border-[#EDEDF0] px-5 py-4 pr-12">
              <DialogTitle className="text-base font-semibold text-[#111114]">{row.title}</DialogTitle>
              <DialogDescription className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-[#55555E]">
                <DocStatusPill status={row.status} />
                {row.expiresAt ? (
                  <span data-doc-expiry>Expires {fmtDate(row.expiresAt)}</span>
                ) : row.expiring && row.latest ? (
                  <span data-doc-expiry>Expiration Not Set</span>
                ) : null}
                {row.activeCount > 0 ? <span>{row.activeCount === 1 ? "1 File" : `${row.activeCount} Files`}</span> : null}
              </DialogDescription>
            </div>

            {file ? (
              <div className="space-y-3 px-5 py-4">
                <div className="relative overflow-hidden rounded-xl border border-[#EDEDF0] bg-[#F4F4F6]" data-testid="driver-document-preview">
                  <div className="grid h-[44vh] min-h-[220px] place-items-center">
                    {preview === "image" ? (
                      <img src={file.url!} alt={`${row.title} file ${index + 1}`} className="max-h-full max-w-full object-contain" />
                    ) : preview === "pdf" ? (
                      <iframe src={file.url!} title={`${row.title} file ${index + 1}`} className="h-full w-full bg-white" />
                    ) : (
                      <div className="px-6 text-center text-[13px] text-[#55555E]">
                        <FileText className="mx-auto mb-2 h-8 w-8 text-[#A0A0A8]" strokeWidth={1.5} />
                        {file.url ? "No Preview For This File Type" : "Preview Is Not Available In This View"}
                      </div>
                    )}
                  </div>
                  {paged ? (
                    <>
                      <button
                        type="button"
                        aria-label="Previous File"
                        data-doc-prev
                        onClick={() => onIndex(stepFileIndex(index, -1, count))}
                        className="absolute left-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full border border-[#E6E6EA] bg-white/95 text-[#28282E] shadow-sm hover:bg-white"
                      >
                        <ChevronLeft className="h-5 w-5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Next File"
                        data-doc-next
                        onClick={() => onIndex(stepFileIndex(index, 1, count))}
                        className="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full border border-[#E6E6EA] bg-white/95 text-[#28282E] shadow-sm hover:bg-white"
                      >
                        <ChevronRight className="h-5 w-5" />
                      </button>
                    </>
                  ) : null}
                  {paged ? (
                    <span
                      data-doc-counter
                      className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-semibold text-white"
                    >
                      {index + 1} of {count}
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[13px] font-medium text-[#111114]">{hideInsuranceNames(file.label || file.file_name) || "Document"}</span>
                      {isLatest ? (
                        <span className="rounded-full border border-[rgba(76,217,100,0.30)] bg-[rgba(76,217,100,0.14)] px-2 py-0.5 text-[10.5px] font-semibold text-[#1F7F36]">Latest</span>
                      ) : (
                        <span className="rounded-full border border-[#E6E6EA] bg-[#F4F4F6] px-2 py-0.5 text-[10.5px] font-semibold text-[#55555E]">
                          {file.is_current ? "Earlier" : "Previous"}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[#77777F]" data-doc-file-meta>
                      Uploaded {fmtDateTime(file.created_at)}
                      {driverFileSize(file.size_bytes) ? ` · ${driverFileSize(file.size_bytes)}` : ""}
                      {file.expires_at ? ` · Expires ${fmtDate(file.expires_at)}` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {file.url ? (
                      <>
                        <a
                          href={file.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#DEDEE3] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#28282E] hover:bg-[#F4F4F6]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" /> View
                        </a>
                        <button
                          type="button"
                          onClick={() => void downloadFile(file)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#DEDEE3] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#28282E] hover:bg-[#F4F4F6]"
                        >
                          <Download className="h-3.5 w-3.5" /> Download
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>

                {paged ? (
                  <p className="text-[11px] text-[#77777F]">Use the arrows or the Left and Right keys to see the other files, newest first.</p>
                ) : null}
              </div>
            ) : (
              <div className="px-5 py-6 text-center" data-testid="driver-document-missing">
                <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[#F4F4F6] text-[#77777F]">
                  {row.canUpload ? <FileText className="h-5 w-5" strokeWidth={1.5} /> : <Lock className="h-5 w-5" strokeWidth={1.5} />}
                </span>
                <div className="mt-3 text-[14px] font-semibold text-[#111114]">Not On File</div>
                <p className="mx-auto mt-1 max-w-sm text-[12.5px] text-[#55555E]">
                  {row.canUpload
                    ? `We do not have your ${row.title} yet. Upload a clear photo or a PDF.`
                    : "Our team files this document for you. It shows here once it is ready."}
                </p>
              </div>
            )}

            {row.canUpload ? (
              <div className="border-t border-[#EDEDF0] px-5 py-4" data-testid="driver-document-upload">
                {readOnly ? (
                  <p className="text-[12px] text-[#77777F]">Uploads Are Off In Preview</p>
                ) : file ? (
                  <FileUploader
                    variant="inline"
                    label="+ Add File"
                    multiple={row.multi}
                    accept="image/*,application/pdf"
                    maxBytes={MAX_MB * 1024 * 1024}
                    context={row.title}
                    upload={onUpload}
                  />
                ) : (
                  <FileUploader
                    variant="zone"
                    title={`Upload ${row.title}`}
                    label="Upload"
                    multiple={row.multi}
                    camera
                    accept="image/*,application/pdf"
                    maxBytes={MAX_MB * 1024 * 1024}
                    context={row.title}
                    upload={onUpload}
                  />
                )}
              </div>
            ) : null}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

