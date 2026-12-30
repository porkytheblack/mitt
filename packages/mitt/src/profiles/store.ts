import { chmod, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { InvalidRequestError, NotFoundError, replacePrivate } from "mitt-daemon";
import { ConfigDocument, globalConfigPath, readUserConfig, type MittConfig } from "../project/config.js";
import { parseJson } from "../project/json.js";
import { FIRST_PROFILE, configDir, configRoot, dataDir, isProfileId, profilesIn } from "../state/profile.js";
import { FIRST, NewProfile, PROFILE_COLORS, Profile, ProfileDocument, idFor, type ProfileChange, type ProfileColor } from "./profile.js";

/** The person's profiles, as files: each has a folder for its config, with `profile.json` in it, and one for its data. */

export interface KnownProfile extends Profile {
  readonly id: string;
  /** The one Mitt began with, which stays. */
  readonly first: boolean;
}

const fileOf = (id: string): string => join(configDir(id), "profile.json");

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

async function read(id: string): Promise<KnownProfile | undefined> {
  const first = id === FIRST_PROFILE;
  const file = fileOf(id);
  try {
    return { id, first, ...ProfileDocument.read(parseJson(await readFile(file, "utf8"), file), file).value };
  } catch (error) {
    if (isMissing(error)) return first ? { id, first, ...FIRST } : undefined;
    throw error;
  }
}

async function write(id: string, profile: Profile): Promise<void> {
  await mkdir(configDir(id), { recursive: true, mode: 0o700 });
  await replacePrivate(fileOf(id), `${JSON.stringify(ProfileDocument.stamp(profile), null, 2)}\n`);
}

/** All of them, the first one first and the others in the order they were made. */
export async function listProfiles(): Promise<KnownProfile[]> {
  const ids = await readdir(profilesIn(configRoot())).catch((error: unknown) => {
    if (isMissing(error)) return [];
    throw error;
  });
  const others = (await Promise.all(ids.filter(isProfileId).map(read))).flatMap((profile) => profile ?? []);
  return [(await read(FIRST_PROFILE))!, ...others.sort((a, b) => a.createdAt.localeCompare(b.createdAt))];
}

export async function profileCalled(id: string): Promise<KnownProfile> {
  const profile = isProfileId(id) ? await read(id) : undefined;
  if (!profile) throw new NotFoundError(`There is no profile ${JSON.stringify(id)}.`);
  return profile;
}

/** The one a person means: by its id, or by its name however they capitalise it. */
export async function profileNamed(word: string): Promise<KnownProfile> {
  const all = await listProfiles();
  const found = all.find(({ id }) => id === word) ?? all.find(({ name }) => name.toLowerCase() === word.trim().toLowerCase());
  if (!found) throw new NotFoundError(`There is no profile ${JSON.stringify(word)}. There ${all.length === 1 ? "is" : "are"}: ${all.map(({ id }) => id).join(", ")}.`);
  return found;
}

const requireNew = (all: ReadonlyArray<KnownProfile>, name: string, but?: string): void => {
  if (all.some((other) => other.id !== but && other.name.toLowerCase() === name.toLowerCase())) throw new InvalidRequestError(`There is a profile called ${name} already.`);
};

/** What of a config a new profile can begin with: the models, and the keys they are called with. What a project may do, and what extends Mitt, is each profile's own. */
const TO_BEGIN_WITH = ["model", "thinking", "providers", "models", "tiers", "abilities", "auto", "web", "voice"] as const satisfies ReadonlyArray<keyof MittConfig>;

/** One that no other profile has, while there is one, so they are told apart without the person choosing. */
const freeColor = (all: ReadonlyArray<KnownProfile>): ProfileColor => PROFILE_COLORS.find((color) => color !== "plain" && !all.some((other) => other.color === color)) ?? "plain";

/** Makes one, with nothing in it but what is copied. Changes to profiles come one at a time, from the person. */
export async function createProfile(given: NewProfile): Promise<KnownProfile> {
  const { name, color, glove, copy } = NewProfile.parse(given);
  const all = await listProfiles();
  requireNew(all, name);
  const config = copy === undefined ? undefined : await readUserConfig((await profileCalled(copy)).id);
  const id = idFor(name, new Set([...all.map((profile) => profile.id), ...(await readdir(profilesIn(configRoot())).catch(() => []))]));
  const profile: Profile = { name, color: color ?? freeColor(all), ...(glove ? { glove } : {}), createdAt: new Date().toISOString() };
  // One that was removed under this id may have left something that couldn't go then.
  await rm(dataDir(id), { recursive: true, force: true });
  await mkdir(configDir(id), { recursive: true, mode: 0o700 });
  if (config) {
    const begins = Object.fromEntries(TO_BEGIN_WITH.flatMap((field) => (config[field] === undefined ? [] : [[field, config[field]]])));
    await replacePrivate(globalConfigPath(id), `${JSON.stringify(ConfigDocument.stamp(begins), null, 2)}\n`);
    await chmod(globalConfigPath(id), 0o600);
  }
  // Last: with it, the profile is there.
  await write(id, profile);
  return { id, first: false, ...profile };
}

export async function changeProfile({ id, ...change }: ProfileChange): Promise<KnownProfile> {
  const all = await listProfiles();
  const { id: _id, first, ...profile } = await profileCalled(id);
  if (change.name !== undefined) requireNew(all, change.name, id);
  const next = Profile.parse({ ...profile, ...Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) });
  await write(_id, next);
  return { id, first, ...next };
}

/** Takes a profile's files away for good. Its daemon has to be over (see daemons.ts). */
export async function deleteProfile(id: string): Promise<void> {
  if (id === FIRST_PROFILE || !isProfileId(id)) throw new InvalidRequestError("The profile Mitt began with stays.");
  // Its own file first: whatever happens to the rest, it is no profile any more.
  await rm(fileOf(id), { force: true });
  await Promise.all([configDir(id), dataDir(id)].map((folder) => rm(folder, { recursive: true, force: true, maxRetries: 5 })));
}
