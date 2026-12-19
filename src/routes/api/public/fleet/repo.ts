import { createFileRoute } from "@tanstack/react-router";

// FLEET one-click Repo: recovery fee, invoice void, subscription cancel, blacklist, Collections.
export const Route = createFileRoute("/api/public/fleet/repo")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFleetRepo } = await import("@/lib/fleet-ops-automation.server");
        return handleFleetRepo(request);
      },
    },
  },
});
