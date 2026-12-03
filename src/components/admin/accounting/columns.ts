import { useCallback, useEffect, useState } from "react";

/** A table column the Columns menu can show or hide. Locked columns (identity and money) always show. */
export type ColumnDef = { id: string; label: string; locked?: boolean };

export const REVENUE_COLUMNS: ColumnDef[] = [
  { id: "date", label: "Date", locked: true },
  { id: "vehicle", label: "Vehicle", locked: true },
  { id: "renter", label: "Renter" },
  { id: "category", label: "Category" },
  { id: "source", label: "Source" },
  { id: "reference", label: "Reference" },
  { id: "amount", label: "Amount", locked: true },
  { id: "fees", label: "Fees" },
  { id: "net", label: "Net" },
  { id: "status", label: "Status" },
];

// Vendor is not a column here. It stays on the expense details drawer, the
// vendor filter, search, the edit form and the CSV export.
export const LEDGER_COLUMNS: ColumnDef[] = [
  { id: "date", label: "Date", locked: true },
  { id: "vehicle", label: "Vehicle", locked: true },
  { id: "category", label: "Category" },
  { id: "source", label: "Source" },
  { id: "description", label: "Description" },
  { id: "method", label: "Method" },
  { id: "amount", label: "Amount", locked: true },
  { id: "receipt", label: "Receipt" },
  { id: "actions", label: "Actions", locked: true },
];

export const REIMBURSEMENT_COLUMNS: ColumnDef[] = [
  { id: "date", label: "Date", locked: true },
  { id: "renter", label: "Renter", locked: true },
  { id: "vehicle", label: "Vehicle" },
  { id: "reason", label: "Reason" },
  { id: "method", label: "Method" },
  { id: "reference", label: "Reference" },
  { id: "amount", label: "Amount", locked: true },
  { id: "attachments", label: "Attachments" },
  { id: "actions", label: "Actions", locked: true },
];

/** Hidden columns per table, kept in this browser only (a view preference, not data). */
export function useColumnVisibility(table: string, defs: ColumnDef[]) {
  const key = `accounting-columns:${table}`;
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(key) ?? "[]");
      if (Array.isArray(saved)) setHidden(saved.filter((id) => defs.some((d) => d.id === id && !d.locked)));
    } catch {
      setHidden([]);
    }
  }, [key, defs]);
  const toggle = useCallback((id: string) => {
    if (defs.find((d) => d.id === id)?.locked) return;
    setHidden((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
  }, [defs, key]);
  const shown = useCallback((id: string) => !hidden.includes(id), [hidden]);
  return { defs, hidden, toggle, shown };
}
export type ColumnVisibility = ReturnType<typeof useColumnVisibility>;
