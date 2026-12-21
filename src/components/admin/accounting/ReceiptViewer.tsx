import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, Maximize2, Minimize2, ZoomIn, ZoomOut } from "lucide-react";

export type ViewerFile = { url: string | null; name: string | null; mime: string | null };

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

export function isPdfFile(f: Pick<ViewerFile, "mime" | "name">): boolean {
  return (f.mime ?? "").includes("pdf") || /\.pdf$/i.test(f.name ?? "");
}

/**
 * Keys that belong to the viewer or a field, so the modal's Previous / Next
 * arrow keys leave them alone (t871u).
 */
export function keyBelongsToControl(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  if (el.isContentEditable) return true;
  return !!el.closest('input, textarea, select, [role="combobox"], [role="listbox"], [role="slider"], [data-viewer-control], [contenteditable="true"]');
}

/** PDF pages drawn with pdf.js (already a dependency), one page at a time, at the chosen zoom. */
function PdfPages({ url, zoom, page, onPages }: { url: string; zoom: number; page: number; onPages: (n: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const doc = useRef<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    doc.current = null;
    (async () => {
      try {
        const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
        const res = await fetch(url);
        if (!res.ok) throw new Error("The file could not be loaded");
        const loaded = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()) }).promise;
        if (cancelled) return;
        doc.current = loaded;
        onPages(loaded.numPages);
        setReady((n) => n + 1);
      } catch {
        if (!cancelled) setError("This PDF Could Not Be Shown");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const d = doc.current;
      const c = canvas.current;
      if (!d || !c) return;
      const p = await d.getPage(Math.min(Math.max(1, page), d.numPages));
      if (cancelled) return;
      const host = c.parentElement?.clientWidth || 640;
      const base = p.getViewport({ scale: 1 });
      const fit = Math.min(1.6, (host - 32) / base.width);
      const dpr = window.devicePixelRatio || 1;
      const vp = p.getViewport({ scale: fit * zoom * dpr });
      c.width = vp.width;
      c.height = vp.height;
      c.style.width = `${vp.width / dpr}px`;
      c.style.height = `${vp.height / dpr}px`;
      await p.render({ canvasContext: c.getContext("2d")!, viewport: vp }).promise;
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [ready, page, zoom]);

  if (error) return <p className="p-6 text-center text-[13px] text-[#55555E]">{error}</p>;
  return <canvas ref={canvas} className="mx-auto block rounded-sm border border-[#EDEDF0] bg-white shadow-sm" aria-label={`Page ${page}`} data-testid="receipt-pdf-page" />;
}

/**
 * The left panel of Expense and Reimbursement Details (t871u): zoom,
 * fullscreen, download, PDF pages and Previous / Next between attachments.
 * Files are private and arrive as short-lived signed URLs; nothing here makes
 * them public.
 */
export function ReceiptViewer({
  files,
  index = 0,
  onIndex,
  empty,
}: {
  files: ViewerFile[];
  index?: number;
  onIndex?: (next: number) => void;
  /** Shown when there is no file (for example No Receipt Attached). */
  empty?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [zoomIdx, setZoomIdx] = useState(2);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [full, setFull] = useState(false);
  const file = files[index] ?? null;
  const pdf = file ? isPdfFile(file) : false;
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setZoomIdx(2);
    setPage(1);
    setPages(1);
    setImageFailed(false);
  }, [file?.url]);

  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === host.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void host.current?.requestFullscreen?.();
  }, []);

  if (!file?.url) {
    return (
      <div className="flex h-full min-h-[20rem] items-center justify-center rounded-xl border border-dashed border-[#E4E4E8] bg-[#FAFAFB] p-6" data-testid="receipt-viewer-empty">
        {empty ?? <p className="text-[13px] text-[#55555E]">No File</p>}
      </div>
    );
  }

  const zoom = ZOOMS[zoomIdx]!;
  const btn = "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#EDEDF0] bg-white text-[#111114] disabled:opacity-40";
  return (
    <div ref={host} className={`flex h-full min-h-0 flex-col rounded-xl border border-[#EDEDF0] bg-[#F4F4F6] ${full ? "p-4" : ""}`} data-testid="receipt-viewer">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#EDEDF0] bg-white px-2 py-1.5" data-viewer-control>
        {files.length > 1 ? (
          <>
            <button type="button" className={btn} aria-label="Previous File" disabled={index === 0} onClick={() => onIndex?.(index - 1)} data-testid="viewer-prev-file"><ChevronLeft className="h-4 w-4" /></button>
            <span className="px-1 text-[12px] tabular-nums text-[#55555E]" data-testid="viewer-file-position">File {index + 1} Of {files.length}</span>
            <button type="button" className={btn} aria-label="Next File" disabled={index >= files.length - 1} onClick={() => onIndex?.(index + 1)} data-testid="viewer-next-file"><ChevronRight className="h-4 w-4" /></button>
            <span className="mx-1 h-5 w-px bg-[#EDEDF0]" />
          </>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-[12px] text-[#55555E]" title={file.name ?? undefined}>{file.name ?? "Receipt"}</span>
        {pdf && pages > 1 ? (
          <span className="inline-flex items-center gap-1">
            <button type="button" className={btn} aria-label="Previous Page" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} data-testid="viewer-prev-page"><ChevronLeft className="h-4 w-4" /></button>
            <span className="text-[12px] tabular-nums text-[#55555E]" data-testid="viewer-page">Page {page} Of {pages}</span>
            <button type="button" className={btn} aria-label="Next Page" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} data-testid="viewer-next-page"><ChevronRight className="h-4 w-4" /></button>
          </span>
        ) : null}
        <button type="button" className={btn} aria-label="Zoom Out" disabled={zoomIdx === 0} onClick={() => setZoomIdx((z) => z - 1)} data-testid="viewer-zoom-out"><ZoomOut className="h-4 w-4" /></button>
        <span className="w-10 text-center text-[12px] tabular-nums text-[#55555E]" data-testid="viewer-zoom">{Math.round(zoom * 100)}%</span>
        <button type="button" className={btn} aria-label="Zoom In" disabled={zoomIdx === ZOOMS.length - 1} onClick={() => setZoomIdx((z) => z + 1)} data-testid="viewer-zoom-in"><ZoomIn className="h-4 w-4" /></button>
        <button type="button" className={btn} aria-label={full ? "Exit Fullscreen" : "Fullscreen"} onClick={toggleFull} data-testid="viewer-fullscreen">{full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>
        <a href={file.url} download={file.name ?? "receipt"} target="_blank" rel="noreferrer" className={btn} aria-label="Download" title="Download" data-testid="viewer-download"><Download className="h-4 w-4" /></a>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4" data-viewer-control tabIndex={0} aria-label="Receipt">
        {pdf ? (
          <PdfPages url={file.url} zoom={zoom} page={page} onPages={setPages} />
        ) : imageFailed ? (
          <div className="flex flex-col items-center gap-2 p-8 text-[13px] text-[#55555E]" data-testid="receipt-image-fallback"><FileText className="h-8 w-8" /> Preview Not Available</div>
        ) : (file.mime ?? "").startsWith("image/") || !file.mime ? (
          <img src={file.url} alt={file.name ?? "Receipt"} className="mx-auto block max-w-none rounded-sm bg-white shadow-sm" style={{ width: `${zoom * 100}%` }} data-testid="receipt-image" onError={() => setImageFailed(true)} />
        ) : (
          <div className="flex flex-col items-center gap-2 p-8 text-[13px] text-[#55555E]"><FileText className="h-8 w-8" /> Preview Not Available</div>
        )}
      </div>
    </div>
  );
}
