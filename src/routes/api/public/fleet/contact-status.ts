import { createFileRoute } from "@tanstack/react-router";

// FLEET sets a driver lead's Contact Status, Latest Note and Next Follow-Up
// (the contact_* columns only; never applications.status). Bearer FLEET_API_KEY.
// See src/lib/fleet-contact-status.server.ts and docs/fleet-contact-status.md.
export const Route = createFileRoute("/api/public/fleet/contact-status")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFleetContactStatus } = await import("@/lib/fleet-contact-status.server");
        return handleFleetContactStatus(request);
      },
    },
  },
});
