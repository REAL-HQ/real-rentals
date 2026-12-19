import { createFileRoute } from "@tanstack/react-router";

// FLEET Pause / Arrangement: pause or resume Stripe, the booking due date, and reminders together.
export const Route = createFileRoute("/api/public/fleet/rental-pause")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFleetRentalPause } = await import("@/lib/fleet-ops-automation.server");
        return handleFleetRentalPause(request);
      },
    },
  },
});
