import type { WaitlistAgingResult } from "@/lib/waitlist-aging";
import { SectionCard } from "./ui";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";

/** Round only here. The result keeps the exact median, including halves. */
export function displayDays(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "Unknown";
  return String(Math.round(value));
}

function cityLabel(city: string | null): string {
  return city && city.trim() ? city : "Unknown";
}

export function WaitlistAging({ result }: { result: WaitlistAgingResult | null }) {
  const sorted = useTableSort(result?.groups ?? [], {
    city: { kind: "text", get: (group) => cityLabel(group.city) },
    waiting: { kind: "number", get: (group) => group.waiting, firstDir: "desc" },
    median: { kind: "number", get: (group) => group.medianDays, firstDir: "desc" },
    oldest: { kind: "number", get: (group) => group.oldestDays, firstDir: "desc" },
    notified: { kind: "number", get: (group) => group.notifiedNotApplied, firstDir: "desc" },
  });
  return (
    <SectionCard title="Waitlist Aging" subtitle="Days Waiting By City">
      {result == null ? (
        <p className="text-[13px] text-[#9A9AA3]">Loading…</p>
      ) : result.failed ? (
        <p className="text-[13px] text-[#9A3A3A]">Could Not Load Waitlist Aging</p>
      ) : (
        <div>
          {result.truncated ? (
            <p className="mb-3 text-[12px] text-[#8A5A12]">
              Showing The First {result.cap} Waitlist Entries. Later Entries Were Not Read.
            </p>
          ) : null}
          {result.groups.length === 0 ? (
            <p className="text-[13px] text-[#9A9AA3]">No Waitlist Entries To Age</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="text-[11px] font-semibold text-[#9A9AA3]">
                    <SortableColumnHeader label="City" className="py-2 pr-3 font-semibold" {...sorted.header("city")} />
                    <SortableColumnHeader label="Waiting" className="py-2 pr-3 font-semibold" {...sorted.header("waiting")} />
                    <SortableColumnHeader label="Median Days" className="py-2 pr-3 font-semibold" {...sorted.header("median")} />
                    <SortableColumnHeader label="Oldest Days" className="py-2 pr-3 font-semibold" {...sorted.header("oldest")} />
                    <SortableColumnHeader label="Notified, Not Applied" className="py-2 pr-3 font-semibold" {...sorted.header("notified")} />
                  </tr>
                </thead>
                <tbody>
                  {sorted.rows.map((group) => (
                    <tr key={group.city ?? "unknown"} className="border-t border-[#EDEDF0]">
                      <td className="py-2 pr-3">{cityLabel(group.city)}</td>
                      <td className="py-2 pr-3">{group.waiting}</td>
                      <td className="py-2 pr-3">{displayDays(group.medianDays)}</td>
                      <td className="py-2 pr-3">{displayDays(group.oldestDays)}</td>
                      <td className="py-2 pr-3">{group.notifiedNotApplied}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </SectionCard>
  );
}
