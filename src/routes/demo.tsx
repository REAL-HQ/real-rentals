import { createFileRoute } from "@tanstack/react-router";
import { DemoWorkspace } from "@/components/demo/DemoWorkspace";

// Demo Workspace: a read-only admin preview from static made-up fixtures.
// Not indexed and not linked from the public site yet.
export const Route = createFileRoute("/demo")({
  head: () => ({
    meta: [{ title: "Demo | Real Rentals" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: DemoPage,
});

function DemoPage() {
  return <DemoWorkspace />;
}
