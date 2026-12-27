import type { AppMethod } from "mitt-daemon";
import { configView, updateUserConfig } from "../../project/user-config.js";
import { readable } from "./params.js";

/** The person's config, as clients may see and change it. */
export const configMethods: Readonly<Record<string, AppMethod>> = {
  /** Which keys are set, never a key. */
  "config.get": () => readable(configView),
  /** Changes the model, thinking, a provider's key or endpoint, a model's settings, Auto mode, the browser, sandboxes, the web or the remotes (see user-config.ts). */
  "config.set": (params) => readable(() => updateUserConfig(params)),
};
