import { createFileRoute, redirect } from "@tanstack/react-router";

/** The old placeholder page; quotations took its place. */
export const Route = createFileRoute("/proposals")({
  beforeLoad: () => {
    throw redirect({ to: "/quotations" });
  },
});
