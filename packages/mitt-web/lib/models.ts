import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { ModelPricing, ProviderModels, ProviderView, SessionInfo, Thinking } from "./types";

export const THINKING_LABEL: Record<Thinking, string> = { auto: "Auto", off: "Off", low: "Low", medium: "Medium", high: "High" };

/** 1M, 131k, 8.2k. */
export function shortTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${+(tokens / 1_000_000).toFixed(tokens % 1_000_000 ? 1 : 0)}M`;
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(tokens >= 10_000 ? 0 : 1)}k`;
  return String(tokens);
}

/** $0.42, $12.30; a spend under a cent reads as one. */
export function money(dollars: number): string {
  if (dollars > 0 && dollars < 0.01) return "<$0.01";
  return `$${dollars.toFixed(2)}`;
}

/** A price per million tokens: $3, $0.44, $0.075. */
function perMillion(dollars: number): string {
  return `$${dollars >= 1 ? +dollars.toFixed(2) : +dollars.toFixed(3)}`;
}

/** "$0.44 in · $0.87 out", per million tokens. */
export function priceText(pricing: ModelPricing): string {
  return `${perMillion(pricing.input)} in · ${perMillion(pricing.output)} out`;
}

/** `mimo/mimo-v2.6-pro` reads as `mimo-v2.6-pro`. */
export const bareModel = (id: string | undefined): string | undefined => (id?.includes("/") ? id.slice(id.indexOf("/") + 1) : id);

/** Where a person reviews what they use of their ChatGPT plan, and says how much of it Mitt may use. */
export const CHATGPT_USAGE = "https://chatgpt.com/settings/usage";

export const isOnChatGpt = (id: string | undefined): boolean => id?.startsWith("chatgpt/") ?? false;

/** The providers whose models are on a plan of the person's. */
const ON_PLAN: ReadonlyArray<readonly [id: string, name: string]> = [["claude-code", "Claude Code"], ["codex", "Codex"], ["chatgpt", "ChatGPT"]];

/** A model by its id alone. Names such as Claude Code's `opus` say too little without whose they are, and ChatGPT's are OpenAI's too. */
export function modelText(id: string | undefined): string | undefined {
  const plan = ON_PLAN.find(([one]) => id?.startsWith(`${one}/`));
  return plan ? `${plan[1]} · ${bareModel(id)}` : bareModel(id);
}

/** Whether a provider's models can be asked for something now: it has a key, wants none, or the person is signed in to it. */
export const canBeAsked = ({ keySet, keyField, signIn }: ProviderView): boolean => (signIn ? signIn.state === "ready" : keySet || keyField === null);

/** Whether a provider is a program on this computer that runs models, such as LM Studio. */
export const runsHere = ({ keyField, signIn }: ProviderView): boolean => keyField === null && !signIn;

/** Whether such a program answered when the lists were read; undefined before that. */
export const answers = (id: string, lists: ReadonlyArray<ProviderModels> | undefined): boolean | undefined =>
  lists && lists.some(({ provider, problem }) => provider === id && !problem);

/** A model by the name its provider gives it, once the lists are read. */
export const modelNamed = (id: string | undefined, lists: ReadonlyArray<ProviderModels> | undefined): string | undefined =>
  lists?.flatMap(({ models }) => models).find((model) => model.id === id)?.name ?? modelText(id);

/**
 * Where a context window sits between 8k and 2M tokens, on a log scale, as a
 * share of the gauge: a 1M window and a 200k one look different at a glance.
 */
export function windowShare(tokens: number): number {
  const share = Math.log(tokens / 8_000) / Math.log(2_000_000 / 8_000);
  return Math.min(1, Math.max(0.04, share));
}

/** Every model the config's providers list, read once per opening, and when `of` changes: who can be asked. */
export function useModelLists(open: boolean, of?: string) {
  const [lists, setLists] = useState<ReadonlyArray<ProviderModels>>();
  const [error, setError] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const read = useCallback(async (refresh: boolean) => {
    setError(undefined);
    if (refresh) setRefreshing(true);
    try {
      setLists(await api.models(refresh));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setRefreshing(false);
    }
  }, []);
  useEffect(() => {
    if (open) void read(false);
  }, [open, read, of]);
  return { lists, error, refreshing, refresh: () => void read(true) };
}

/**
 * What the session on screen runs on and has spent: read when it opens, when
 * a turn ends, and when its model changes.
 */
export function useSessionInfo(projectId: string | null, sessionId: string | null, running: boolean, version: unknown) {
  const [info, setInfo] = useState<SessionInfo>();
  const asked = useRef(0);
  const read = useCallback(() => {
    if (!projectId || !sessionId) {
      setInfo(undefined);
      return;
    }
    const ask = ++asked.current;
    api.sessionInfo(projectId, sessionId).then(
      (found) => ask === asked.current && setInfo(found),
      () => undefined,
    );
  }, [projectId, sessionId]);
  useEffect(() => {
    setInfo(undefined);
  }, [sessionId]);
  // A turn's end is when its spend is written; the start shows the model it runs on.
  useEffect(read, [read, running, version]);
  return { info, reload: read };
}
