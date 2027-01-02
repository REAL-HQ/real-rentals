import { createFileRoute } from "@tanstack/react-router";

// FLEET lists, adds, completes, reopens or cancels team tasks. Team only; never
// shown to renters and nothing is sent to anyone. Bearer FLEET_API_KEY.
// Writes need Automations → Team Tasks (FLEET) (fleet_team_tasks), Off by default.
// See src/lib/team-tasks.server.ts and docs/fleet-team-tasks.md.
export const Route = createFileRoute("/api/public/fleet/team-tasks")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { handleFleetTeamTasks } = await import("@/lib/team-tasks.server");
        return handleFleetTeamTasks(request);
      },
      POST: async ({ request }) => {
        const { handleFleetTeamTasks } = await import("@/lib/team-tasks.server");
        return handleFleetTeamTasks(request);
      },
      PATCH: async ({ request }) => {
        const { handleFleetTeamTasks } = await import("@/lib/team-tasks.server");
        return handleFleetTeamTasks(request);
      },
    },
  },
});
