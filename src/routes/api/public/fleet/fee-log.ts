import { createFileRoute } from "@tanstack/react-router";

// FLEET logs a toll/ticket/damage/recovery/other fee on a rental.
export const Route = createFileRoute("/api/public/fleet/fee-log")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFleetFeeLog } = await import("@/lib/fleet-billing.server");
        return handleFleetFeeLog(request);
      },
    },
  },
});
