import { createFileRoute } from "@tanstack/react-router";

// FLEET and VIBE record deals on the deal record (preview, create, cancel, list, payment link).
// Bearer FLEET_API_KEY or VIBE_API_KEY. See src/lib/fleet-deals.server.ts and docs/fleet-deals.md.
export const Route = createFileRoute("/api/public/fleet/deals")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { handleFleetDeals } = await import("@/lib/fleet-deals.server");
        return handleFleetDeals(request);
      },
      POST: async ({ request }) => {
        const { handleFleetDeals } = await import("@/lib/fleet-deals.server");
        return handleFleetDeals(request);
      },
    },
  },
});
