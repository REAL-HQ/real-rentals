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

export function TableCard({ children, testId }: { children: ReactNode; testId?: string }) {
  return <div className="overflow-hidden rounded-xl border border-[#EDEDF0] bg-white" data-testid={testId}>{children}</div>;
}

/** CSV text, quoted per RFC 4180. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((row) => row.map((cell) => {
    const text = cell == null ? "" : String(cell);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(",")).join("\n");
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
