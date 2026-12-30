import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/common/PageHeader";
import { UpcomingFollowUps } from "@/components/care/UpcomingFollowUps";

export const Route = createFileRoute("/patients")({
  head: () => ({
    meta: [
      { title: "Patients — RiayahOS" },
      {
        name: "description",
        content: "The follow-ups that hospitals asked our patients to come back for.",
      },
    ],
  }),
  component: () => (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Patients"
        title="Patients"
        subtitle="What the hospitals asked our patients to come back for, the nearest first."
      />
      <UpcomingFollowUps />
    </div>
  ),
});
