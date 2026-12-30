import { InvalidRequestError, type AppMethod } from "mitt-daemon";
import { z } from "zod";
import { APP_NAME } from "../../protocol.js";
import { preferencesOf } from "../../partner/preferences.js";
import { openProfile, removeProfile, stateOfProfile } from "../../profiles/daemons.js";
import { NewProfile, ProfileChange } from "../../profiles/profile.js";
import { changeProfile, createProfile, listProfiles, profileCalled, type KnownProfile } from "../../profiles/store.js";
import { profileNow } from "../../state/profile.js";
import { paramsOf } from "./params.js";

const Named = z.strictObject({ id: z.string().min(1) });

const shown = async ({ createdAt: _createdAt, ...profile }: KnownProfile) => (void _createdAt, { ...profile, ...(await stateOfProfile(profile.id)) });

/** What an agent knows of the person from the start: what to call them, and where their day is. */
async function introduce(from: string, to: string): Promise<void> {
  const [one, other] = await Promise.all([openProfile(from), openProfile(to)]);
  const [state] = await one.standing();
  if (!state) return;
  const { person } = preferencesOf(state);
  const { timeZone } = state.settings;
  await other.callApp("partner.set", { ...(person ? { person } : {}), ...(typeof timeZone === "string" ? { timeZone } : {}) });
}

/** The person's profiles, each a Mitt of its own (state/profile.ts). Any profile's daemon answers for all of them. */
export const profilesMethods: Readonly<Record<string, AppMethod>> = {
  /** All of them, how each gets on, and which one this daemon is. */
  "profiles.list": async () => ({ here: profileNow(), name: APP_NAME, profiles: await Promise.all((await listProfiles()).map(shown)) }),
  /** Makes one and starts it: `{ name, color?, glove?, copy? }`, where `copy` is a profile whose models and keys it begins with. */
  "profiles.create": async (params) => {
    const given = paramsOf(NewProfile, params);
    const profile = await createProfile(given);
    await openProfile(profile.id);
    // It gets on without.
    if (given.copy !== undefined) await introduce(given.copy, profile.id).catch(() => undefined);
    return shown(profile);
  },
  /** Changes what one looks like and goes by: `{ id, name?, color?, glove? }`. */
  "profiles.set": async (params) => shown(await changeProfile(paramsOf(ProfileChange, params))),
  /** Starts one that isn't running. */
  "profiles.open": async (params) => {
    const { id } = paramsOf(Named, params);
    await openProfile(id);
    return shown(await profileCalled(id));
  },
  /** Removes one and all that is kept for it, for good. Not the one that is asked: it would have to stop itself. */
  "profiles.remove": async (params) => {
    const { id } = paramsOf(Named, params);
    if (id === profileNow()) throw new InvalidRequestError("A profile is removed from another one.");
    await removeProfile(id);
    return {};
  },
};
