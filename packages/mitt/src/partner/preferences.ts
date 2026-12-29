import type { Settings, StandingChange, StandingState } from "mitt-daemon";
import { z } from "zod";
import { isTimeZone, zoneHere } from "./clock.js";

/** When the morning brief comes unless the person says otherwise. */
export const DEFAULT_BRIEF = "08:00";

/** What the person's own agent goes by. The daemon keeps it, with what the person hasn't chosen left out. */
export interface PartnerPreferences {
  /** What the agent is called. */
  readonly name: string;
  /** What it calls the person. */
  readonly person?: string;
  /** Where the person's day is. Default: this computer's time zone. */
  readonly timeZone: string;
  /** When the morning brief comes. */
  readonly brief: string;
  readonly briefOn: boolean;
}

const words = (most: number) => z.string().trim().min(1).max(most);

/** A change to them: `null` goes back to the default. */
export const PreferencesChange = z.strictObject({
  name: words(40).optional().describe("What you are called"),
  person: words(80).nullable().optional().describe("What to call the user"),
  timeZone: z.string().refine(isTimeZone, "This is no time zone. One looks like Europe/Rome.").nullable().optional().describe("The user's time zone, such as Europe/Rome. null: this computer's"),
  brief: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "A time looks like 08:00.").nullable().optional().describe("When the morning brief comes, such as 08:00"),
  briefOn: z.boolean().optional().describe("Whether there is a morning brief"),
});
export type PreferencesChange = z.infer<typeof PreferencesChange>;

const textIn = (settings: Settings, key: string): string | undefined => (typeof settings[key] === "string" ? settings[key] : undefined);

export function preferencesOf({ name, settings }: Pick<StandingState, "name" | "settings">): PartnerPreferences {
  const person = textIn(settings, "person");
  const zone = textIn(settings, "timeZone");
  return {
    name,
    ...(person ? { person } : {}),
    timeZone: zone && isTimeZone(zone) ? zone : zoneHere(),
    brief: textIn(settings, "brief") ?? DEFAULT_BRIEF,
    briefOn: settings.briefOn !== false,
  };
}

/** A change, as the daemon merges it in. */
export const asSettings = ({ name, ...settings }: PreferencesChange): StandingChange => ({ ...(name === undefined ? {} : { name }), settings });
