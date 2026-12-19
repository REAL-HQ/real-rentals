import { createFileRoute } from "@tanstack/react-router";

// FLEET forgives specific late-fee days or a partial amount (Manage Late Fees).
export const Route = createFileRoute("/api/public/fleet/late-fee-forgive")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFleetLateFeeForgive } = await import("@/lib/fleet-billing.server");
        return handleFleetLateFeeForgive(request);
      },
    },
  },
});
