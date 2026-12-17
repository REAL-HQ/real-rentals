import { createFileRoute } from "@tanstack/react-router";

// FLEET reads, adds, changes or clears the team-only Internal Notes on a
// Pickup / Return photo or a driver profile document. Never shown to renters.
// Bearer FLEET_API_KEY. See src/lib/internal-notes.server.ts and docs/fleet-api.md.
export const Route = createFileRoute("/api/public/fleet/internal-notes")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { handleFleetInternalNote } = await import("@/lib/internal-notes.server");
        return handleFleetInternalNote(request);
      },
      POST: async ({ request }) => {
        const { handleFleetInternalNote } = await import("@/lib/internal-notes.server");
        return handleFleetInternalNote(request);
      },
      PATCH: async ({ request }) => {
        const { handleFleetInternalNote } = await import("@/lib/internal-notes.server");
        return handleFleetInternalNote(request);
      },
    },
  },
});
