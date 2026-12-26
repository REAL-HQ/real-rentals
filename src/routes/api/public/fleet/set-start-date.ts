import { createFileRoute } from "@tanstack/react-router";

// FLEET sets a rental or application start date without sending an agreement.
// Bearer FLEET_API_KEY. See src/lib/rental-start-date.server.ts and
// docs/fleet-send-agreement.md.
export const Route = createFileRoute("/api/public/fleet/set-start-date")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFleetSetStartDate } = await import("@/lib/rental-start-date.server");
        return handleFleetSetStartDate(request);
      },
    },
  },
});
