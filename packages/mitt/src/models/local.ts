import type { ProviderSettings } from "../project/config.js";
import type { Listed, ModelInfo } from "./catalogue.js";
import { isLocal, providers, type ProviderDef } from "./providers.js";

/*
 * Programs on this computer that run models: LM Studio and Ollama. They take
 * no key, may not be running, and give a model the window it was loaded with,
 * which is often far less than it could have.
 */

/** Long for a program on the same computer, and short enough to ask one that may not be there. */
const ASK_MS = 2_500;

/** An agent's instructions and tools take about 7,000 tokens and its reply some 4,000: with less than this there is no room to work in. */
export const LEAST_WINDOW = 16_000;
/** What it works well with. */
const GOOD_WINDOW = 64_000;

/** How each is started, and given a larger window. */
const HELP: Readonly<Record<string, { readonly start: string; readonly enlarge: string }>> = {
  lmstudio: { start: "Open LM Studio and start its server, on the Developer page.", enlarge: "In LM Studio, load the model again with a larger context length." },
  ollama: { start: "Open Ollama, or run `ollama serve`.", enlarge: "In Ollama's settings, make the context length larger." },
};

async function ask(url: string, { apiKey }: ProviderSettings, signal: AbortSignal | undefined, body?: object): Promise<unknown> {
  const timeout = AbortSignal.timeout(ASK_MS);
  const answer = await fetch(url, {
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!answer.ok) throw new Error(`It answered ${answer.status}.`);
  return answer.json();
}

const entries = <Entry>(said: unknown, field: string): Entry[] => {
  const list = (said as Record<string, unknown> | null)?.[field];
  if (!Array.isArray(list)) throw new Error("It sent a list that Mitt can't read.");
  return list as Entry[];
};

const chatting = (images: boolean): Listed["architecture"] => ({ input_modalities: images ? ["text", "image"] : ["text"], output_modalities: ["text"] });

interface InLmStudio {
  readonly id: string;
  readonly type?: string;
  readonly loaded_context_length?: number;
}

async function inLmStudio(root: string, settings: ProviderSettings, signal?: AbortSignal): Promise<Listed[]> {
  return entries<InLmStudio>(await ask(`${root}/api/v0/models`, settings, signal), "data")
    .filter(({ type }) => type !== "embeddings")
    .map(({ id, type, loaded_context_length: window }) => ({ id, ...(window ? { context_length: window } : {}), ...(type ? { architecture: chatting(type === "vlm") } : {}) }));
}

async function inOllama(root: string, settings: ProviderSettings, signal?: AbortSignal): Promise<Listed[]> {
  const [all, loaded] = await Promise.all([
    ask(`${root}/api/tags`, settings, signal).then((said) => entries<{ name: string }>(said, "models")),
    ask(`${root}/api/ps`, settings, signal).then((said) => entries<{ name: string; context_length?: number }>(said, "models"), () => []),
  ]);
  const listed = await Promise.all(all.map(async ({ name }): Promise<Listed | undefined> => {
    const about = (await ask(`${root}/api/show`, settings, signal, { model: name }).catch(() => undefined)) as { capabilities?: ReadonlyArray<string> } | undefined;
    const can = about?.capabilities;
    if (can && !can.includes("completion")) return undefined;
    const window = loaded.find((one) => one.name === name)?.context_length;
    return { id: name, ...(window ? { context_length: window } : {}), ...(can ? { architecture: chatting(can.includes("vision")) } : {}) };
  }));
  return listed.filter((model) => model !== undefined);
}

const addressOf = (def: ProviderDef, settings: ProviderSettings): string => (settings.baseURL ?? def.baseURL).replace(/\/+$/, "");

/** The models such a program has. Throws, with what to do about it, when it isn't there. */
export async function localModels(def: ProviderDef, settings: ProviderSettings = {}, signal?: AbortSignal): Promise<Listed[]> {
  const base = addressOf(def, settings);
  const root = base.replace(/\/v1$/, "");
  const own = def.id === "lmstudio" ? inLmStudio : def.id === "ollama" ? inOllama : undefined;
  try {
    // What they say in their own words has the window and the kind. An older one, or another program at that address, has only names.
    const listed = await own?.(root, settings, signal).catch(() => undefined);
    return listed ?? entries<Listed>(await ask(`${base}/models`, settings, signal), "data");
  } catch {
    throw new Error(`${def.name} doesn't answer at ${base}. ${HELP[def.id]?.start ?? "Start it."}`);
  }
}

/** Throws, with what to do about it, when a model on this computer was given too small a window for an agent. */
export function checkWindow({ provider, model, contextWindow }: Pick<ModelInfo, "provider" | "model" | "contextWindow">): void {
  if (!isLocal(provider) || !contextWindow || contextWindow >= LEAST_WINDOW) return;
  const count = (tokens: number) => tokens.toLocaleString("en-US");
  throw new Error(`${model} has room for ${count(contextWindow)} tokens in ${providers[provider]!.name}, and Mitt needs ${count(LEAST_WINDOW)} or more. ${HELP[provider]?.enlarge ?? "Give it a larger context length."} ${count(GOOD_WINDOW)} is a good one, if this computer has the memory for it.`);
}
