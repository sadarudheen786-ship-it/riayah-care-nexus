import { createFileRoute, redirect } from "@tanstack/react-router";

// Each lead has its own workspace at /case-workspace/<Lead ID>, opened from the
// Leads page ("Open workspace"). The bare address goes to the leads list.
export const Route = createFileRoute("/case-workspace")({
  beforeLoad: () => {
    throw redirect({ to: "/leads" });
  },
});
