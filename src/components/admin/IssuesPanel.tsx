import { useMemo, useState } from "react";
import { useAdminSearchState } from "@/lib/use-admin-search-state";
import { IncidentsPanel } from "./IncidentsPanel";
import { DriverIssuesPanel } from "./DriverIssuesPanel";
import { ClaimsPanel } from "./ClaimsPanel";
import { SegmentedTabs, segmentedTabClass } from "./ui";

/**
 * Issues view inside Service (third toggle: Maintenance | Inspections | Issues).
 * The shell owns the "Service" title and the top-right toggle, so this view
 * has no h1; its All / Incident / Driver chips sit on their own row under the
 * header, left aligned, so they never crowd the main toggle. Nested panels
 * render section chrome without a second sticky bar, so status chips are never
 * clipped.
 */
const SOURCES = [
  { id: "all", label: "All" },
  { id: "incident", label: "Incident" },
  { id: "driver", label: "Driver" },
  { id: "claims", label: "Claims" },
] as const;

export function IssuesPanel({
  seedIssueId = null,
  initialSource = "all",
}: {
  seedIssueId?: string | null;
  initialSource?: string;
}) {
  const start = useMemo(() => {
    const hit = SOURCES.find((s) => s.id === initialSource);
    return hit ? hit.id : "all";
  }, [initialSource]);
  const [source, setSource] = useAdminSearchState<(typeof SOURCES)[number]["id"]>("filter", start, SOURCES.map((s) => s.id));

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="issues-panel">
      <div data-admin-flow className="admin-sticky-bar flex flex-wrap items-center gap-3 pb-2">
        <SegmentedTabs label="Issue Source">
          {SOURCES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={source === s.id}
              data-source={s.id}
              onClick={() => setSource(s.id)}
              className={segmentedTabClass(source === s.id)}
            >
              {s.label}
            </button>
          ))}
        </SegmentedTabs>
      </div>
      {(source === "all" || source === "incident") && (
        <section aria-label="Incidents">
          <IncidentsPanel seedIssueId={seedIssueId} embedded />
        </section>
      )}
      {(source === "all" || source === "driver") && (
        <section aria-label="Driver Reports">
          <DriverIssuesPanel embedded />
        </section>
      )}
      {source === "claims" && (
        <section aria-label="Claims">
          <ClaimsPanel />
        </section>
      )}
    </div>
  );
}
