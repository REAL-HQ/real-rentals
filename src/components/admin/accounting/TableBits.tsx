import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";

export const TH = "px-3 py-2.5 text-left text-[12px] font-medium text-[#55555E] whitespace-nowrap";
export const TD = "px-3 py-3 align-middle";

export function SortTh({ label, id, sort, dir, onSort, align = "left" }: { label: string; id: string; sort: string; dir: "asc" | "desc"; onSort: (id: string) => void; align?: "left" | "right" }) {
  const active = sort === id;
  return (
    <th className={`${TH} ${align === "right" ? "text-right" : ""}`} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => onSort(id)} className={`inline-flex items-center gap-1 print:hidden ${active ? "text-[#111114]" : ""}`} data-testid={`sort-${id}`}>
        {label}
        {active ? (dir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : null}
      </button>
      <span className="hidden print:inline">{label}</span>
    </th>
  );
}

export function Pager({ page, pages, total, pageSize, onPage, noun }: { page: number; pages: number; total: number; pageSize: number; onPage: (page: number) => void; noun: string }) {
  if (total <= pageSize) return null;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between gap-2 border-t border-[#EDEDF0] px-3 py-2 text-[12px] text-[#55555E] print:hidden" data-testid="accounting-pager">
      <span className="tabular-nums">{first.toLocaleString("en-US")} To {last.toLocaleString("en-US")} Of {total.toLocaleString("en-US")} {noun}</span>
      <div className="flex items-center gap-1">
        <button type="button" aria-label="Previous Page" disabled={page <= 1} onClick={() => onPage(page - 1)} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#EDEDF0] bg-white disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
        <span className="px-2 tabular-nums">{page} Of {pages}</span>
        <button type="button" aria-label="Next Page" disabled={page >= pages} onClick={() => onPage(page + 1)} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#EDEDF0] bg-white disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

/**
 * Rounded white card around a list table. overflow: clip, never hidden or
 * auto: either of those makes the card a scroll container, and the sticky
 * column header (AdminTableScroll, styles.css Layer 3) then measures its
 * top offset (page chrome height) from the card instead of the page, so the
 * header is pushed down over the first rows and leaves an empty strip at the
 * top. clip still rounds the corners without creating a scroll container.
 */
export function TableCard({ children, testId }: { children: ReactNode; testId?: string }) {
  return <div className="overflow-clip rounded-xl border border-[#EDEDF0] bg-white" data-testid={testId}>{children}</div>;
}

export type TableRows = (string | number | null | undefined)[][];

/** A text cell a spreadsheet would run as a formula (=, +, @, or - before a non-number) gets a leading quote. */
export function csvSafe(text: string): string {
  return /^[=+@\t\r]/.test(text) || /^-(?![\d.])/.test(text) ? `'${text}` : text;
}

/** CSV text, quoted per RFC 4180, formula-safe. */
export function toCsv(rows: TableRows): string {
  return rows.map((row) => row.map((cell) => {
    const text = cell == null ? "" : typeof cell === "number" ? String(cell) : csvSafe(String(cell));
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(",")).join("\n");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Printable HTML for a list: every row the export has, not just the page on screen. */
export function printHtml(title: string, subtitle: string, rows: TableRows): string {
  const [head = [], ...body] = rows;
  const cell = (c: unknown) => escapeHtml(c == null ? "" : String(c));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${cell(title)}</title><style>
body{font:12px -apple-system,Segoe UI,Roboto,sans-serif;color:#111114;margin:24px}
h1{font-size:18px;margin:0 0 4px}p{color:#55555E;margin:0 0 12px}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #EDEDF0;padding:6px 8px;text-align:left;vertical-align:top}
th{font-weight:600;background:#FAFAFB}tr:last-child td{font-weight:600}
</style></head><body><h1>${cell(title)}</h1><p>${cell(subtitle)}</p><table><thead><tr>${head.map((h) => `<th>${cell(h)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${cell(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></body></html>`;
}

/** Print rows through a hidden frame, so the printout has the whole filtered list. */
export function printRows(title: string, subtitle: string, rows: TableRows) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc || !frame.contentWindow) { frame.remove(); return; }
  doc.open();
  doc.write(printHtml(title, subtitle, rows));
  doc.close();
  frame.contentWindow.focus();
  frame.contentWindow.print();
  setTimeout(() => frame.remove(), 1000);
}

export function downloadText(name: string, text: string) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
