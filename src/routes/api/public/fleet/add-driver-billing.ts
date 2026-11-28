import { createFileRoute } from "@tanstack/react-router";

// FLEET adds or removes the $100/Week charge for an approved Add Driver request.
// add and remove need the Automations switch "Add Driver Billing (FLEET)" On; status is always readable.
// Bearer FLEET_API_KEY. See src/lib/fleet-add-driver-billing.server.ts and docs/add-driver-requests.md.
export const Route = createFileRoute("/api/public/fleet/add-driver-billing")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFleetAddDriverBilling } = await import("@/lib/fleet-add-driver-billing.server");
        return handleFleetAddDriverBilling(request);
      },
    },
  },
});
