import { askOpenAi } from "./api.js";

const LIST_MS = 10_000;

/** A model that OpenAI offers this account. */
export interface ChatGptModelEntry {
  readonly id: string;
  readonly name?: string;
  readonly context_window?: number;
}

/** The models that the person's plan has, in OpenAI's order. */
export async function chatGptModels(signal?: AbortSignal): Promise<ChatGptModelEntry[]> {
  const timeout = AbortSignal.timeout(LIST_MS);
  const answer = await askOpenAi("/models", { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  const { models } = (await answer.json()) as { models?: unknown };
  if (!Array.isArray(models)) throw new Error("OpenAI sent a list of models that Mitt can't read.");
  return models.flatMap((entry: { slug?: unknown; display_name?: unknown; visibility?: unknown; context_window?: unknown }) =>
    typeof entry?.slug === "string" && entry.visibility === "list"
      ? [{ id: entry.slug, ...(typeof entry.display_name === "string" ? { name: entry.display_name } : {}), ...(typeof entry.context_window === "number" ? { context_window: entry.context_window } : {}) }]
      : []);
}
