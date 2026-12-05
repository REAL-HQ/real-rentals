import { useMemo, useState } from "react";
import { IncidentsPanel } from "./IncidentsPanel";
import { DriverIssuesPanel } from "./DriverIssuesPanel";
import { ClaimsPanel } from "./ClaimsPanel";
import { Button } from "@/components/ui/button";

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
  const [source, setSource] = useState<(typeof SOURCES)[number]["id"]>(start);

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="issues-panel">
      <div data-admin-flow className="admin-sticky-bar flex flex-wrap items-center gap-3 pb-2">
        <div className="flex shrink-0 gap-1.5" role="tablist" aria-label="Issue Source">
          {SOURCES.map((s) => (
            <Button
              key={s.id}
              type="button"
              variant={source === s.id ? "default" : "outline"}
              role="tab"
              aria-selected={source === s.id}
              data-source={s.id}
              onClick={() => setSource(s.id)}
              className={`h-9 shrink-0 rounded-full border px-3 text-[13px] shadow-none ${source === s.id ? "border-primary" : "border-border text-muted-foreground hover:bg-secondary hover:text-foreground"}`}
            >
              {s.label}
            </Button>
          ))}
        </div>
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
