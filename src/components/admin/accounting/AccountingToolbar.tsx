import { useEffect, useState, type ReactNode } from "react";
import { Check, ChevronDown, Download, ListFilter, MoreVertical, Printer, RefreshCw, Search, Columns3 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ColumnVisibility } from "./columns";

/** Secondary pills (Ledger | Fixed | Reimbursements, Summary | By Vehicle ...): black when selected (t874u). */
export function SegmentPills<T extends string>({ items, value, onChange, label, testId }: { items: readonly { id: T; label: string }[]; value: T; onChange: (id: T) => void; label: string; testId?: string }) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex max-w-full flex-wrap gap-1.5" data-testid={testId}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={value === item.id}
          data-testid={testId ? `${testId}-${item.id}` : undefined}
          onClick={() => onChange(item.id)}
          className={`h-9 rounded-full border px-4 text-[13px] font-medium whitespace-nowrap ${value === item.id ? "border-[#111114] bg-[#111114] text-white" : "border-[#EDEDF0] bg-white text-[#111114] hover:border-[#C8C8CE]"}`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/** Debounced compact search (300 ms). Never full width. */
export function ToolbarSearch({ value, onChange, placeholder = "Search...", label = "Search", widthClass = "w-full sm:w-56 lg:w-64" }: { value: string; onChange: (next: string) => void; placeholder?: string; label?: string; /** Width of the field. A crowded toolbar passes a narrower one. */ widthClass?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  useEffect(() => {
    if (text === value) return;
    const timer = window.setTimeout(() => onChange(text), 300);
    return () => window.clearTimeout(timer);
  }, [text, value, onChange]);
  return (
    <label className={`relative flex h-9 min-w-0 items-center ${widthClass}`}>
      <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#8A8A93]" />
      <input
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        data-testid="accounting-search"
        className="h-9 w-full rounded-full border border-[#EDEDF0] bg-white pl-9 pr-3 text-[13px] text-[#111114] placeholder:text-[#8A8A93] focus:outline-none focus:ring-2 focus:ring-[#D03020]/20"
      />
    </label>
  );
}

/** The Filters button and its popover shell (title, Reset, fields, Apply Filters). */
export function FiltersButton({ count, open, onOpenChange, onReset, onApply, children, compact = false }: { count: number; open: boolean; onOpenChange: (open: boolean) => void; onReset: () => void; onApply: () => void; children: ReactNode; /** Drops the chevron where the toolbar is crowded. */ compact?: boolean }) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="accounting-filters"
          aria-label={count ? `Filters, ${count} Active` : "Filters"}
          className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border bg-white px-3 text-[13px] font-medium text-[#111114] ${count ? "border-[#111114]" : "border-[#EDEDF0]"}`}
        >
          <ListFilter className="h-4 w-4" />
          Filters
          {count ? <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#D03020] px-1.5 text-[11px] font-semibold text-white" data-testid="accounting-filter-count">{count}</span> : null}
          {compact ? null : <ChevronDown className="h-4 w-4 text-[#55555E]" />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-2rem))] border-[#EDEDF0] bg-white p-0 text-[#111114] shadow-lg" data-testid="accounting-filters-popover">
        <div className="flex items-center justify-between border-b border-[#EDEDF0] px-4 py-3">
          <h3 className="text-[15px] font-semibold">Filters</h3>
          <button type="button" onClick={onReset} className="text-[13px] font-medium text-[#D03020]" data-testid="accounting-filters-reset">Reset</button>
        </div>
        <div className="max-h-[60vh] space-y-3 overflow-y-auto px-4 py-3">{children}</div>
        <div className="border-t border-[#EDEDF0] p-3">
          <button type="button" onClick={onApply} className="h-10 w-full rounded-lg bg-[#D03020] text-[14px] font-medium text-white" data-testid="accounting-filters-apply">Apply Filters</button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function FilterField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-[12px] font-medium text-[#55555E]">{label}</div>
      {children}
    </div>
  );
}

/** Vertical three-dot menu: Export CSV, Print, Refresh, Columns. Only the actions passed in show. */
export function MoreMenu({ onExport, onExportByRental, onPrint, onRefresh, columns }: { onExport?: () => void; onExportByRental?: () => void; onPrint?: () => void; onRefresh?: () => void; columns?: ColumnVisibility | null }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label="More" data-testid="accounting-more" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#EDEDF0] bg-white text-[#111114]">
          <MoreVertical className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52 bg-white text-[#111114]">
        {onExport ? <DropdownMenuItem onSelect={onExport} className="gap-2 text-[13px]" data-testid="accounting-export"><Download className="h-4 w-4" /> {onExportByRental ? "Export By Date" : "Export CSV"}</DropdownMenuItem> : null}
        {onExportByRental ? <DropdownMenuItem onSelect={onExportByRental} className="gap-2 text-[13px]" data-testid="accounting-export-rental"><Download className="h-4 w-4" /> Export By Rental</DropdownMenuItem> : null}
        {onPrint ? <DropdownMenuItem onSelect={onPrint} className="gap-2 text-[13px]" data-testid="accounting-print"><Printer className="h-4 w-4" /> Print</DropdownMenuItem> : null}
        {onRefresh ? <DropdownMenuItem onSelect={onRefresh} className="gap-2 text-[13px]" data-testid="accounting-refresh"><RefreshCw className="h-4 w-4" /> Refresh</DropdownMenuItem> : null}
        {columns ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="gap-2 text-[13px]" data-testid="accounting-columns"><Columns3 className="h-4 w-4" /> Columns</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-52 bg-white text-[#111114]">
                {columns.defs.map((col) => (
                  <DropdownMenuItem
                    key={col.id}
                    disabled={col.locked}
                    onSelect={(e) => { e.preventDefault(); columns.toggle(col.id); }}
                    className="gap-2 text-[13px]"
                  >
                    <Check className={`h-4 w-4 ${columns.shown(col.id) ? "opacity-100" : "opacity-0"}`} />
                    {col.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The one toolbar row: left controls, then search, Filters and the three-dot menu on the right. */
export function AccountingToolbar({ left, right, wrapRight = false }: { left?: ReactNode; right: ReactNode; /** Many controls on the right (By Vehicle): on a phone they wrap from the left instead of squeezing into one line. */ wrapRight?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden" data-testid="accounting-toolbar">
      <div className="min-w-0">{left}</div>
      <div className={`ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 max-sm:w-full ${wrapRight ? "max-sm:justify-start" : "max-sm:flex-nowrap"}`} data-testid="accounting-toolbar-right">{right}</div>
    </div>
  );
}

/** Muted line under the toolbar: period and active filters left, record count right. */
export function SummaryLine({ left, right, note }: { left: string; right?: string; note?: string | null }) {
  if (!left && !right && !note) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px] text-[#55555E]" data-testid="accounting-summary">
      <span>{left}{note ? <span className="ml-2 text-[#B45309]" data-testid="accounting-scope-note">{note}</span> : null}</span>
      {right ? <span className="tabular-nums" data-testid="accounting-count">{right}</span> : null}
    </div>
  );
}
