import { createFileRoute } from "@tanstack/react-router";

// FLEET reads open Late Pickup Reviews (GET) or relays a named Manager/Owner
// decision (POST: release or keep). Bearer FLEET_API_KEY. See docs/late-pickup.md.
export const Route = createFileRoute("/api/public/fleet/late-pickup-review")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { handleFleetLatePickupReview } = await import("@/lib/late-pickup.server");
        return handleFleetLatePickupReview(request);
      },
      POST: async ({ request }) => {
        const { handleFleetLatePickupReview } = await import("@/lib/late-pickup.server");
        return handleFleetLatePickupReview(request);
      },
    },
  },
});
