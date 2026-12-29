import type { FoundryScheduleTiming } from "glove-foundry";
import { z } from "zod";
import { instantAt, shownIn } from "../../../src/partner/clock.js";
import type { PartnerContext } from "../run-context.js";
import { spoken, type AnyTool } from "./tool.js";

export function reminderTools({ schedules, preferences }: PartnerContext): AnyTool[] {
  return [
    spoken({
      name: "remind",
      description: "Puts something on the clock. When it is due it comes to you here, not to your user: you see to it then, and send what is to be sent. Say when with exactly one of at, in and every.",
      takes: {
        about: z.string().trim().min(1).max(4_000).describe("What to do or say then, with all you need to know: write it for yourself, some time from now"),
        at: z.string().optional().describe("A time in your user's time zone: 2027-01-04T09:00"),
        in: z.string().optional().describe("From now: 20m, 3h, 2 days"),
        every: z.string().optional().describe("Again and again, as a cron line in your user's time zone: 0 9 * * 1 is Mondays at 9"),
      },
      async run({ about, at, in: after, every }) {
        if ([at, after, every].filter((given) => given !== undefined).length !== 1) throw new Error("Say when with exactly one of at, in and every.");
        const { timeZone } = await preferences();
        if (every !== undefined) {
          await schedules.remind(about, { kind: "cron", expression: every, timezone: timeZone });
          return `It is on the clock: ${every}, by the clocks of ${timeZone}.`;
        }
        if (after !== undefined) {
          await schedules.remind(about, { kind: "after", duration: after });
          return `It is on the clock, ${after} from now.`;
        }
        const due = instantAt(at!, timeZone);
        if (!due) throw new Error(`${JSON.stringify(at)} is no time. One looks like 2027-01-04T09:00.`);
        if (due.getTime() <= Date.now()) throw new Error(`${shownIn(timeZone, due)} has passed: it is ${shownIn(timeZone, new Date())}.`);
        await schedules.remind(about, { kind: "at", at: due.toISOString() });
        return `It is on the clock for ${shownIn(timeZone, due)}.`;
      },
    }),
    spoken({
      name: "reminders",
      description: "What you have on the clock, each with its id.",
      takes: {},
      async run() {
        const [{ timeZone }, all] = await Promise.all([preferences(), schedules.reminders()]);
        return all.length ? all.map(({ id, message, timing }) => `- ${JSON.stringify(id)}, ${whenOf(timing, timeZone)}: ${JSON.stringify(message)}`).join("\n") : "Nothing is on the clock.";
      },
    }),
    spoken({
      name: "forget_reminder",
      description: "Takes something off the clock.",
      takes: { id: z.string().min(1).describe("Its id, as reminders gave it") },
      async run({ id }) {
        if (!(await schedules.reminders()).some((one) => one.id === id)) throw new Error(`Nothing on the clock has the id ${JSON.stringify(id)}.`);
        await schedules.cancel(id);
        return "It is off the clock.";
      },
    }),
  ];
}

const whenOf = (timing: FoundryScheduleTiming, timeZone: string): string => {
  if (timing.kind === "at") return shownIn(timeZone, new Date(timing.at));
  return timing.kind === "cron" ? `${timing.expression} (${timing.timezone})` : `every ${Math.round(timing.intervalMs / 60_000)} minutes`;
};
