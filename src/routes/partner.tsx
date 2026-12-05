import { createFileRoute, redirect } from "@tanstack/react-router";

// The Owner Portal moved to /owner (Dec 2026). src/server.ts answers /partner
// and its subpaths with a 301; this keeps in-app navigation to the old path working.
export const Route = createFileRoute("/partner")({
  beforeLoad: ({ location }) => {
    const search = typeof location.searchStr === "string" ? location.searchStr : "";
    throw redirect({ href: `/owner${search}` });
  },
});
