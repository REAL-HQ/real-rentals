import { createFileRoute } from "@tanstack/react-router";

// FLEET creates a custom Payment Link for a renter's open rent / late-fee / fee rows.
// Bearer FLEET_API_KEY. Same core as the admin Payment Link action; sends nothing.
export const Route = createFileRoute("/api/public/fleet/custom-payment-link")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFleetCustomPaymentLink } = await import("@/lib/fleet-custom-payment-link.server");
        return handleFleetCustomPaymentLink(request);
      },
    },
  },
});
