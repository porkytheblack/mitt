import { InvalidRequestError } from "./errors.js";

/**
 * Settings a client keeps on a project or a thread for the app to read, such
 * as a thread's mode or a project's standing permissions. A flat object of
 * JSON values. A change is merged in key by key; `null` removes a key.
 */
export type Settings = Readonly<Record<string, unknown>>;

/** The most a project's or a thread's settings may hold, as JSON. */
export const MAX_SETTINGS_BYTES = 16 * 1024;

/** The settings stored in a record's context, if any. */
export function settingsOf(context: Readonly<Record<string, unknown>> | undefined): Settings {
  const settings = context?.settings;
  return settings && typeof settings === "object" && !Array.isArray(settings) ? (settings as Settings) : {};
}

/** `current` with `changes` merged in. Refuses anything but an object of JSON values, and settings past their limit. */
export function mergeSettings(current: Settings, changes: unknown): Settings {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) throw new InvalidRequestError("settings must be an object.");
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  let json: string;
  try {
    json = JSON.stringify(next);
  } catch {
    throw new InvalidRequestError("settings must hold JSON values.");
  }
  if (Buffer.byteLength(json) > MAX_SETTINGS_BYTES) throw new InvalidRequestError(`settings may hold at most ${MAX_SETTINGS_BYTES / 1024} KB.`);
  return JSON.parse(json) as Settings;
}
