import { createFileRoute } from "@tanstack/react-router";

// FLEET charges a renter's saved card once (off-session PaymentIntent), through the same
// collection core as the admin Charge Card action. Bearer FLEET_API_KEY; switch
// fleet_card_charges (Off by default); idempotency_key required. docs/fleet-charge-card.md
export const Route = createFileRoute("/api/public/fleet/charge-card")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFleetChargeCard } = await import("@/lib/fleet-charge-card.server");
        return handleFleetChargeCard(request);
      },
    },
  },
});
