import { useState } from "react";
import {
  sortRows,
  toggleColumnSort,
  type ColumnSort,
  type SortDir,
  type SortValueKind,
} from "@/lib/admin-table-sort";

export type TableSortColumn<T> = {
  kind: SortValueKind;
  get: (row: T) => unknown;
  /** Direction of the first click. Text and status default to A to Z. */
  firstDir?: SortDir;
};

/**
 * Sort the rows already on screen. Until a header is clicked, the array is
 * returned in the order it was given (filters, search, and the table's own
 * default order stay put).
 */
export function useTableSort<T, K extends string>(
  rows: readonly T[],
  columns: Record<K, TableSortColumn<T>>,
  options?: { initial?: ColumnSort<K> | null },
) {
  const [sort, setSort] = useState<ColumnSort<K> | null>(options?.initial ?? null);
  const column = sort ? columns[sort.key] : undefined;
  const sorted = sort && column ? sortRows(rows, column.get, column.kind, sort.dir) : (rows as T[]);

  function header(key: K) {
    const active = sort?.key === key;
    return {
      active,
      dir: active ? sort.dir : undefined,
      onClick: () => setSort((cur) => toggleColumnSort(cur, key, columns[key]?.firstDir ?? "asc")),
    };
  }

  return {
    rows: sorted,
    sort,
    header,
    clear: () => setSort(null),
  };
}
