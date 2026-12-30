import type { Settings, StandingChange, StandingState } from "mitt-daemon";
import { settingsOf } from "mitt-daemon/client";
import { z } from "zod";
import type { SessionChoice } from "../models/choice.js";
import { sessionChoiceOf } from "../models/session.js";
import { Thinking } from "../project/config.js";
import { APP_NAME } from "../protocol.js";
import { isTimeZone, zoneHere } from "./clock.js";

/** When the morning brief comes unless the person says otherwise. */
export const DEFAULT_BRIEF = "08:00";

/** What it does once something is done: takes the next step by itself, offers it, or neither. */
export const Initiative = z.enum(["act", "offer", "none"]);
export type Initiative = z.infer<typeof Initiative>;

/** What the person's own agent goes by. The daemon keeps it, with what the person hasn't chosen left out. Its model and thinking are those of new sessions until it has its own. */
export interface PartnerPreferences extends SessionChoice {
  /** What the agent is called. */
  readonly name: string;
  /** What it calls the person. */
  readonly person?: string;
  /** Where the person's day is. Default: this computer's time zone. */
  readonly timeZone: string;
  /** When the morning brief comes. */
  readonly brief: string;
  readonly briefOn: boolean;
  readonly initiative: Initiative;
  /** Whether it answers what its sessions ask when that is plainly what the person wants. Otherwise all of it goes to them. */
  readonly answers: boolean;
  /** Whether it and the agents of the person's other profiles know of each other, and talk. */
  readonly others: boolean;
  /** How the person wants it to work, in their words. */
  readonly instructions?: string;
}

const words = (most: number) => z.string().trim().min(1).max(most);

/** What it may change of them itself, when the person asks it to; `null` goes back to the default. */
export const AskedChange = z.strictObject({
  name: words(40).optional().describe("What you are called"),
  person: words(80).nullable().optional().describe("What to call the user"),
  timeZone: z.string().refine(isTimeZone, "This is no time zone. One looks like Europe/Rome.").nullable().optional().describe("The user's time zone, such as Europe/Rome. null: this computer's"),
  brief: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "A time looks like 08:00.").nullable().optional().describe("When the morning brief comes, such as 08:00"),
  briefOn: z.boolean().optional().describe("Whether there is a morning brief"),
});

/** A change by the person. What the agent may do and what it costs are theirs alone to set. */
export const PreferencesChange = AskedChange.extend({
  model: z.string().regex(/^[^/\s]+\/\S+$/, "A model looks like provider/model.").nullable().optional(),
  thinking: Thinking.nullable().optional(),
  initiative: Initiative.nullable().optional(),
  answers: z.boolean().nullable().optional(),
  others: z.boolean().nullable().optional(),
  instructions: words(4_000).nullable().optional(),
});
export type PreferencesChange = z.infer<typeof PreferencesChange>;

const textIn = (settings: Settings, key: string): string | undefined => (typeof settings[key] === "string" ? settings[key] : undefined);

export function preferencesOf({ name, settings }: Pick<StandingState, "name" | "settings">): PartnerPreferences {
  const person = textIn(settings, "person");
  const zone = textIn(settings, "timeZone");
  const instructions = textIn(settings, "instructions");
  return {
    name,
    ...(person ? { person } : {}),
    timeZone: zone && isTimeZone(zone) ? zone : zoneHere(),
    brief: textIn(settings, "brief") ?? DEFAULT_BRIEF,
    briefOn: settings.briefOn !== false,
    initiative: Initiative.safeParse(settings.initiative).data ?? "act",
    answers: settings.answers !== false,
    others: settings.others !== false,
    ...(instructions ? { instructions } : {}),
    ...sessionChoiceOf(settings),
  };
}

/** The same, from the agent's instance as a run has it. */
export const preferencesIn = ({ name, context }: { readonly name?: string; readonly context: Readonly<Record<string, unknown>> }): PartnerPreferences =>
  preferencesOf({ name: name ?? APP_NAME, settings: settingsOf(context) });

/** A change, as the daemon merges it in. */
export const asSettings = ({ name, ...settings }: PreferencesChange): StandingChange => ({ ...(name === undefined ? {} : { name }), settings });
