import { providers } from "../models/providers.js";
import { localComputer, type Computer } from "mitt-daemon/computer";

/**
 * Mitt's own credentials: the model providers' keys. Commands the model
 * writes never see them. Everything else in the person's environment passes
 * through, as in their own shell: builds need their registry and forge tokens.
 */
const MODEL_KEYS = new Set(
  Object.values(providers)
    .flatMap((provider) => [provider.envVar, ...(provider.fallbackEnvVars ?? [])])
    // AWS credentials are the person's for everything else too (Bedrock reads them).
    .filter((name) => name && !name.startsWith("AWS_")),
);

/** What every command finds, wherever it runs: nothing it starts should wait on a terminal that no one is watching. */
export const unwatched = (): Readonly<Record<string, string>> => ({
  CI: process.env.CI ?? "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_PAGER: "cat",
  PAGER: "cat",
  NO_COLOR: "1",
});

/** The person's environment, without what is Mitt's own. */
export function personEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (name.startsWith("MITT_") || name.startsWith("FOUNDRY_")) continue;
    if (MODEL_KEYS.has(name)) continue;
    // Inherited from a test runner, it makes `node --test` exit 0 whatever its tests do.
    if (name === "NODE_TEST_CONTEXT") continue;
    env[name] = value;
  }
  return env;
}

/** The environment of commands on this computer. */
export const commandEnv = (): NodeJS.ProcessEnv => ({ ...personEnv(), ...unwatched() });

/** This computer, as an agent's commands find it. `thisComputer` of mitt-daemon would show them Mitt's keys. */
export const agentsComputer: Computer = localComputer(commandEnv);
