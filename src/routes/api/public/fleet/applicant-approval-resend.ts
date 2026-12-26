import { createFileRoute } from "@tanstack/react-router";

// FLEET resends the standard Approval Confirmation email to an Approved
// applicant. Bearer FLEET_API_KEY. See src/lib/fleet-approval-resend.server.ts
// and docs/fleet-approval-resend.md.
export const Route = createFileRoute("/api/public/fleet/applicant-approval-resend")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFleetApprovalResend } = await import("@/lib/fleet-approval-resend.server");
        return handleFleetApprovalResend(request);
      },
    },
  },
});
