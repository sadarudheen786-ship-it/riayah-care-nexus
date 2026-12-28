/** The agents' names, and how their steps read on a lead's timeline. */

export type AgentName = "hospital_chaser" | "follow_up";
export const AGENT_LABELS: Record<AgentName, string> = {
  hospital_chaser: "Hospital chaser",
  follow_up: "Follow-up agent",
};

/** The ai_intake_audit action of every agent step. */
export const AGENT_ACTION = "agent_action";
export type AgentEvent =
  | "reminded"
  | "drafted"
  | "task"
  | "suggested"
  | "sent"
  | "sent_by_phone"
  | "sent_by_email"
  | "skipped"
  | "task_done"
  | "kept_waiting"
  | "marked_lost"
  | "withdrawn";

/** How an agent's step reads on the timeline. "by" is the staff member who decided. */
export function agentEventText(
  change: Record<string, unknown>,
  by: string | null,
): { title: string; detail: string | null; by: string | null; byAi: boolean } {
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const agent = AGENT_LABELS[change.agent as AgentName] ?? null;
  const day = typeof change.day === "number" ? `day ${change.day} ` : "";
  const text = str(change.text);
  const details = (...parts: Array<string | null>) => parts.filter(Boolean).join(" · ") || null;
  const done = (title: string, detail: string | null = null) => ({
    title,
    detail,
    by,
    byAi: false,
  });
  const prepared = (title: string, detail: string | null) => ({
    title,
    detail,
    by: agent,
    byAi: true,
  });
  switch (change.event as AgentEvent) {
    case "reminded": {
      const to = str(change.hospital) ?? "the hospital";
      return agent
        ? prepared(`${agent} sent a reminder to ${to}`, "By email, in the same thread")
        : done(`Reminder sent to ${to}`);
    }
    case "drafted":
      return prepared(`${agent} drafted a ${day}message`, text);
    case "task":
      return prepared(`${agent} left a task`, str(change.reason));
    case "suggested":
      return prepared(`${agent} suggests: mark lost or keep waiting`, str(change.reason));
    case "sent":
    case "sent_by_phone":
    case "sent_by_email":
      return done(
        `${agent}: ${day}message approved and sent`,
        details(
          change.event === "sent_by_phone" ? "Sent from WhatsApp by hand" : null,
          change.event === "sent_by_email" ? "Sent by email" : null,
          change.edited === true ? "Text changed before sending" : null,
          text,
        ),
      );
    case "skipped":
      return done(`${agent}: ${day}message skipped`);
    case "task_done":
      return done(`${agent}: task done`);
    case "kept_waiting":
      return done(`${agent}: keep waiting for the patient`);
    case "marked_lost":
      return done(`${agent}: suggestion accepted, marked lost`);
    case "withdrawn":
      return prepared(`${agent} took back its ${day}draft`, str(change.reason));
    default:
      return done(agent ? `${agent}` : "Agent");
  }
}
