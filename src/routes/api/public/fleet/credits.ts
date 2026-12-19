import { createFileRoute } from "@tanstack/react-router";

// FLEET applies a non-cash credit to a renter's ledger and syncs Stripe.
export const Route = createFileRoute("/api/public/fleet/credits")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFleetCredits } = await import("@/lib/fleet-billing.server");
        return handleFleetCredits(request);
      },
    },
  },
});
