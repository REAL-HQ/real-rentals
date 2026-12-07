import type { MyNextSteps } from "@/lib/next-steps.functions";
import type { NextStepState } from "@/lib/next-steps";
import { useBusinessPhone } from "@/lib/company.functions";

function PickupLine({ line }: { line: string }) {
  const phone = useBusinessPhone();
  return (
    <>
      {line}{" "}
      <a href={phone.tel} className="font-medium text-real-red hover:underline">
        {phone.display}
      </a>
    </>
  );
}

const STATE_LABEL: Record<NextStepState, string> = {
  done: "Done",
  needed: "Needed",
  unknown: "Unknown",
};

const STATE_TONE: Record<NextStepState, string> = {
  done: "bg-[rgba(76,217,100,0.14)] text-[#1F7F36]",
  needed: "bg-[rgba(255,204,51,0.20)] text-[#946800]",
  unknown: "bg-[#F4F4F6] text-[#5B5B66]",
};

/**
 * The driver's own next steps. The parent only mounts this while the card
 * flag is on, and the server has already refused every other person's rows.
 */
export function NextStepsCard({
  data,
  loading,
  failed,
}: {
  data: MyNextSteps | undefined;
  loading: boolean;
  failed: boolean;
}) {
  if (failed) {
    return (
      <section className="rounded-2xl border border-border bg-white p-6 md:p-8" data-next-steps="error">
        <h2 className="text-lg font-semibold">Your Next Steps</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Could not load your next steps. Refresh and try again.
        </p>
      </section>
    );
  }
  if (loading || !data) {
    return (
      <section className="rounded-2xl border border-border bg-white p-6 md:p-8 text-sm text-muted-foreground">
        Loading Your Next Steps…
      </section>
    );
  }
  if (!data.enabled || !data.show) return null;

  return (
    <section className="rounded-2xl border border-border bg-white p-6 md:p-8" data-next-steps="ready">
      <h2 className="text-lg font-semibold">Your Next Steps</h2>
      <ul className="mt-4 divide-y divide-border">
        {data.steps.map((step) => (
          <li key={step.key} className="flex items-center justify-between gap-3 py-3">
            <span className="text-sm font-medium">{step.label}</span>
            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${STATE_TONE[step.state]}`}>
              {STATE_LABEL[step.state]}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-sm text-foreground">
        <PickupLine line={data.pickupLine} />
      </p>
    </section>
  );
}
