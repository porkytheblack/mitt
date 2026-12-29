import { createFoundryCoreTools, defineSchedule, type AgentAssemblyContext, type FoundryActivationRecord, type FoundryScheduleTimingInput } from "glove-foundry";
import type { PartnerPreferences } from "../../src/partner/preferences.js";

/** The tools of Foundry's it goes through, which a run must have for its schedules to be changed. */
export const SCHEDULE_TOOLS = ["glove_foundry_schedule", "glove_foundry_schedules"] as const;
const [ADD, MANAGE] = SCHEDULE_TOOLS;

/** The one schedule it has by itself. */
const BRIEF = "morning-brief";

const briefTiming = ({ brief, timeZone }: PartnerPreferences) => {
  const [hour, minute] = brief.split(":").map(Number);
  return { kind: "cron" as const, expression: `${minute} ${hour} * * *`, timezone: timeZone };
};

/**
 * Its schedules as the person's preferences have them. The brief stays on the
 * clock when they want none, and the run it starts then does nothing (see
 * run.ts): Foundry doesn't take up a definition's schedule again that was
 * cancelled once.
 */
export const partnerSchedules = (preferences: PartnerPreferences) => [
  defineSchedule({ name: BRIEF, timing: briefTiming(preferences), message: "The morning brief." }),
];

/** What a run began for, when the clock began it: the brief, or something it meant to be reminded of. */
export function dueNow({ request: { source }, activations }: Pick<AgentAssemblyContext, "request" | "activations">): "brief" | "reminder" | undefined {
  if (source?.kind !== "activation") return undefined;
  return activations.find(({ id }) => id === source.id)?.scheduleName === BRIEF ? "brief" : "reminder";
}

/** What the agent has put on the clock. */
export interface OwnSchedules {
  /** Its reminders that are still to come. */
  reminders(): Promise<ReadonlyArray<FoundryActivationRecord>>;
  remind(about: string, timing: FoundryScheduleTimingInput): Promise<void>;
  cancel(id: string): Promise<void>;
  /** Moves the brief to where the preferences have it now, without waiting for the next run to do it. */
  moveBrief(preferences: PartnerPreferences): Promise<void>;
}

/**
 * Foundry's schedule tools, held to this agent and the conversation it is in: as they
 * are they would let a model put a message in any agent's conversation.
 */
export function ownSchedules(ctx: AgentAssemblyContext): OwnSchedules {
  const tools = createFoundryCoreTools(ctx);
  const use = async (name: string, input: unknown): Promise<unknown> => {
    const { status, data, message } = await tools.find((tool) => tool.name === name)!.do(input, undefined as never, undefined as never);
    if (status !== "success") throw new Error(message ?? "The schedule couldn't be changed.");
    return data;
  };
  const active = async () => (await use(MANAGE, { action: "list", status: "active" })) as ReadonlyArray<FoundryActivationRecord>;
  return {
    reminders: async () => (await active()).filter(({ origin }) => origin === "agent-tool"),
    remind: async (message, timing) => void (await use(ADD, { message, timing })),
    cancel: async (activationId) => void (await use(MANAGE, { action: "cancel", activationId })),
    async moveBrief(preferences) {
      const timing = briefTiming(preferences);
      const brief = (await active()).find(({ scheduleName }) => scheduleName === BRIEF);
      if (!brief || JSON.stringify(brief.timing) === JSON.stringify(timing)) return;
      await use(MANAGE, { action: "update", activationId: brief.id, timing });
    },
  };
}
