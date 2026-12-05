import { useNavigate } from "@tanstack/react-router";
import { rowNav } from "@/lib/row-click";
import {
  APPLICATION_DOC_GAPS_ENABLED,
  type ApplicationDocGap,
  type ApplicationDocGapsResult,
  type ApplicationDocSlot,
} from "@/lib/application-doc-gaps";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort, type TableSortColumn } from "@/lib/use-table-sort";

const LABELS: Record<string, string> = {
  license_front: "License Front",
  license_back: "License Back",
  insurance_card: "Insurance",
  driver_profile_screenshot: "Gig Profile",
  proof_of_address: "Proof Of Address",
};

const STATES: Record<string, string> = {
  present: "Present",
  missing: "Missing",
  unknown: "Unknown",
};

function labelFor(key: string): string {
  return LABELS[key] ?? "Document";
}

function SlotCell({ slot }: { slot: ApplicationDocSlot }) {
  const word = STATES[slot.state] ?? STATES.unknown;
  return (
    <span data-doc-gap={slot.key} data-doc-state={slot.state}>
      <span className="block text-[#111114]">{word}</span>
      {slot.state === "present" && slot.on ? <span className="block text-[#55555E]">{slot.on}</span> : null}
    </span>
  );
}

export function ApplicationDocGaps({
  canView,
  result,
}: {
  canView: boolean;
  result: ApplicationDocGapsResult | null;
}) {
  const navigate = useNavigate();
  const applications = result && result.failed !== true ? result.applications : [];
  const keys = result?.applications[0]?.slots.map((slot) => slot.key) ?? [
    "license_front",
    "insurance_card",
    "driver_profile_screenshot",
    "proof_of_address",
  ];
  const columns: Record<string, TableSortColumn<ApplicationDocGap>> = {
    name: { kind: "text", get: (app) => app.name },
  };
  for (const key of keys) {
    columns[key] = {
      kind: "status",
      get: (app) => app.slots.find((slot) => slot.key === key)?.state ?? null,
    };
  }
  const sorted = useTableSort(applications, columns);
  if (APPLICATION_DOC_GAPS_ENABLED !== true || canView !== true) return null;
  const failed = result?.failed === true;
  return (
    <section className="mb-4 rounded-lg border border-border bg-white" data-application-doc-gaps>
      <div className="border-b border-border px-3 py-2.5">
        <h2 className="text-[13px] font-semibold text-[#111114]">Application Documents</h2>
      </div>
      <div className="px-3 py-2 text-[12px] text-[#55555E]">
        {failed ? <p>Could Not Load Application Documents</p> : null}
        {result && !failed && result.truncated ? (
          <p>Showing The First {result.cap} Open Applications. Later Applications Were Not Read.</p>
        ) : null}
        {!result && !failed ? <p>…</p> : null}
      </div>
      {result && !failed ? (
        <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead className="text-left text-[#55555E]">
              <tr>
                <SortableColumnHeader label="Name" className="px-3 py-2 font-medium" {...sorted.header("name")} />
                {keys.map((key) => (
                  <SortableColumnHeader key={key} label={labelFor(key)} className="px-3 py-2 font-medium" {...sorted.header(key)} />
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.rows.map((app) => (
                <tr key={app.id} {...rowNav(navigate, { tab: "drivers", id: app.id }, "border-t border-[#EDEDF0]")}>
                  <td className="px-3 py-2 font-medium text-[#111114]">{app.name}</td>
                  {app.slots.map((slot) => (
                    <td key={slot.key} className="px-3 py-2">
                      <SlotCell slot={slot} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
