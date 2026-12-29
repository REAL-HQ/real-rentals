import type { ThHTMLAttributes } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { ariaSortValue, type SortDir } from "@/lib/admin-table-sort";
import { cn } from "@/lib/utils";

/**
 * Admin tables center every column under its header (styles.css), except vehicle title columns,
 * which stay left. A header whose label is a vehicle title column marks itself so.
 */
export function isVehicleTitleLabel(label: string): boolean {
  return /^vehicles?(\s*(&|and|\/)\s*renters?)?$/i.test(label.trim());
}

export function SortHeaderButton({
  label,
  active,
  dir,
  align = "left",
  onClick,
  className,
  testId,
}: {
  label: string;
  active: boolean;
  dir?: SortDir;
  align?: "left" | "right" | "center";
  onClick: () => void;
  className?: string;
  testId?: string;
}) {
  const tip = !active
    ? `Sort by ${label}`
    : dir === "asc"
      ? `${label}, sorted ascending. Click to reverse.`
      : `${label}, sorted descending. Click to reverse.`;
  const Icon = !active || !dir ? ArrowUpDown : dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={onClick}
      title={tip}
      aria-label={tip}
      data-testid={testId}
      className={cn(
        "inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-sm text-[#9A9AA3] hover:text-[#55555E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D03020]/40",
        active && "font-semibold text-[#111114]",
        align === "right" && "w-full justify-end",
        align === "center" && "w-full justify-center",
        className,
      )}
    >
      <span className="truncate">{label}</span>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
    </button>
  );
}

export function SortableColumnHeader({
  label,
  active,
  dir,
  align = "left",
  onClick,
  className,
  ...rest
}: {
  label: string;
  active: boolean;
  dir?: SortDir;
  align?: "left" | "right" | "center";
  onClick: () => void;
  /** Extra classes for the header cell. Width and padding from the table stay here. */
  className?: string;
} & Omit<ThHTMLAttributes<HTMLTableCellElement>, "align" | "onClick" | "dir">) {
  return (
    <th
      data-rr-align={isVehicleTitleLabel(label) ? "left" : undefined}
      {...rest}
      scope="col"
      aria-sort={ariaSortValue(active, dir)}
      className={cn(align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left", className ?? "px-3 py-2.5")}
    >
      <SortHeaderButton label={label} active={active} dir={dir} align={align} onClick={onClick} />
    </th>
  );
}
