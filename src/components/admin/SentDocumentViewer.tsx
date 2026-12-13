// Admin Documents (Dolmar t1081u): the full-screen, read-only viewer for a Sent
// row or a blank template. It only reads. Share copies the staff-only link or
// opens the device share sheet with it; it never hands out a signing link, and
// nothing is sent, emailed or texted from here.
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Download, Loader2, Printer, Share2, X } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { AgreementPdfViewer } from "@/components/admin/AgreementPdfViewer";
import { viewSentDocument, viewTemplate, type DocumentView } from "@/lib/document-view.functions";
import { SHARE_DONE, canNativeShare, isCloseKey, staffLink, type ViewerSource, type ViewerStatus } from "@/lib/document-viewer";

const TONE: Record<string, string> = {
  Signed: "bg-[rgba(76,217,100,0.14)] text-[#1F7F36]",
  Voided: "bg-[#F4F4F6] text-[#55555E]",
  Viewed: "bg-[rgba(0,122,255,0.12)] text-[#0062CC]",
  Expired: "bg-[rgba(255,59,48,0.10)] text-[#D70015]",
  Sent: "bg-[rgba(255,204,51,0.20)] text-[#946800]",
  Draft: "bg-[#F4F4F6] text-[#55555E]",
};

export function SentStatusBadge({ status }: { status: string }) {
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${TONE[status] ?? TONE.Draft}`}>{status}</span>;
}

/** Voided is the one state staff must not miss, so the viewer header shows it larger and in red. */
function HeaderBadge({ status }: { status: ViewerStatus }) {
  if (status === "Voided") {
    return <span data-testid="document-viewer-badge" className="inline-flex rounded-full bg-[#D03020] px-2.5 py-0.5 text-[12px] font-semibold text-white">Voided</span>;
  }
  return <span data-testid="document-viewer-badge"><SentStatusBadge status={status} /></span>;
}

function pdfUrl(base64: string): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
}

function savePdf(base64: string, fileName: string) {
  const url = pdfUrl(base64);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function printPdf(base64: string) {
  const url = pdfUrl(base64);
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  const cleanup = () => { setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60_000); };
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(url, "_blank", "noopener");
    }
    cleanup();
  };
  frame.src = url;
  document.body.appendChild(frame);
}

function IconButton({ label, onClick, disabled, children, testId }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode; testId: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          data-testid={testId}
          className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-white text-[#28282E] hover:bg-[#F4F4F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D03020]/40 disabled:opacity-40"
        >
          {children}
        </button>
      </TooltipTrigger>
      {/* Above the full-screen viewer (z-[100]); the shared tooltip sits at z-50. */}
      <TooltipContent side="bottom" className="z-[110]">{label}</TooltipContent>
    </Tooltip>
  );
}

export type ViewerSeed = { title: string; recipientName?: string | null; status?: ViewerStatus | null };

/**
 * Full screen, read-only. Esc and the X close it. Download saves the PDF, Print
 * opens the print dialog, Share copies a link (or opens the share sheet on a phone).
 */
export function SentDocumentViewer({ source, seed, onClose }: { source: ViewerSource; seed?: ViewerSeed; onClose: () => void }) {
  const loadSent = useServerFn(viewSentDocument);
  const loadTemplate = useServerFn(viewTemplate);
  const [view, setView] = useState<DocumentView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    let live = true;
    setView(null);
    setError(null);
    const run = source.kind === "sent" ? loadSent({ data: { agreementId: source.id } }) : loadTemplate({ data: { templateId: source.id } });
    run.then((v) => { if (live) setView(v); }).catch((e: any) => { if (live) setError(e?.message || "This document could not be opened"); });
    return () => { live = false; };
    // The server functions are stable for the page's life; the source is the input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.kind, source.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isCloseKey(e.key)) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const share = useCallback(async () => {
    if (!view) return;
    setSharing(true);
    try {
      // Always the staff-only link. A signing link comes only from Copy Link on the Sent list.
      const url = staffLink(window.location.origin, source);
      const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
      if (coarse && canNativeShare(navigator)) {
        try {
          await navigator.share({ title: view.title, url });
          return;
        } catch (e: any) {
          if (e?.name === "AbortError") return;
        }
      }
      await navigator.clipboard.writeText(url);
      toast.success(SHARE_DONE[view.share]);
    } catch (e: any) {
      toast.error(e?.message || "Could not copy the link");
    } finally {
      setSharing(false);
    }
  }, [view, source]);

  const title = view?.title ?? seed?.title ?? "Document";
  const status = view ? view.status : seed?.status ?? null;
  const recipient = view ? view.recipientName : seed?.recipientName ?? null;
  const subtitle = useMemo(() => {
    if (source.kind === "template") return "Blank Template";
    return recipient || null;
  }, [source.kind, recipient]);

  const body = (
    <TooltipProvider delayDuration={150}>
      <div role="dialog" aria-modal="true" aria-label={title} data-testid="document-viewer" className="fixed inset-0 z-[100] flex flex-col bg-[#EDEDF0]">
        <header className="flex items-center gap-2 border-b border-border bg-white px-3 py-2 sm:px-5" style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] font-semibold text-[#111114]" data-testid="document-viewer-title">{title}</h2>
            <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[#55555E]">
              {status && <HeaderBadge status={status} />}
              {subtitle && <span className="truncate" data-testid="document-viewer-subtitle">{subtitle}</span>}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <IconButton label="Download" testId="document-viewer-download" disabled={!view} onClick={() => view && savePdf(view.pdfBase64, view.fileName)}><Download className="h-[18px] w-[18px]" /></IconButton>
            <IconButton label="Share" testId="document-viewer-share" disabled={!view || sharing} onClick={() => { void share(); }}>{sharing ? <Loader2 className="h-[18px] w-[18px] animate-spin" /> : <Share2 className="h-[18px] w-[18px]" />}</IconButton>
            <IconButton label="Print" testId="document-viewer-print" disabled={!view} onClick={() => view && printPdf(view.pdfBase64)}><Printer className="h-[18px] w-[18px]" /></IconButton>
            <IconButton label="Close" testId="document-viewer-close" onClick={onClose}><X className="h-[18px] w-[18px]" /></IconButton>
          </div>
        </header>
        {view?.note && <div className="border-b border-[rgba(255,204,51,0.40)] bg-[rgba(255,204,51,0.20)] px-4 py-2 text-[12px] text-[#946800]" data-testid="document-viewer-note">{view.note}</div>}
        <div className="min-h-0 flex-1 overflow-y-auto" data-testid="document-viewer-body">
          <div className="mx-auto max-w-[940px]">
            {error ? <p className="p-6 text-sm text-[#D70015]" data-testid="document-viewer-error">{error}</p>
              : !view ? <p className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading</p>
              : <AgreementPdfViewer base64={view.pdfBase64} />}
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
  return typeof document === "undefined" ? null : createPortal(body, document.body);
}

export default SentDocumentViewer;
