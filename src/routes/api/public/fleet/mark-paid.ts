import { createFileRoute } from "@tanstack/react-router";

// FLEET marks an open rent/fee row paid (money received outside Stripe).
export const Route = createFileRoute("/api/public/fleet/mark-paid")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFleetMarkPaid } = await import("@/lib/fleet-billing.server");
        return handleFleetMarkPaid(request);
      },
    },
  },
});
