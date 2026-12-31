import type { ModelAdapter, ModelPromptResult, NotifySubscribersFunction, PromptRequest, StoreAdapter } from "glove-core";
import { shorterThan, withShortTexts } from "./long-history.js";
import { PatientModel, type Patience } from "./patience.js";

/** A model that does a whole turn in one request, going from step to step itself with the agent's tools. */
export interface WholeTurns {
  readonly name: string;
  /** Where the steps of a turn are kept as they are taken. */
  readonly store: StoreAdapter | undefined;
  readonly patience: Patience;
  /** One try at the turn. */
  attempt(request: PromptRequest, notify: NotifySubscribersFunction, signal?: AbortSignal): Promise<ModelPromptResult>;
  /** An error of the program's in the shape a provider's own has, which tells whether waiting helps (see trouble.ts). */
  understood(error: unknown): unknown;
  isTooLong(error: unknown): boolean;
}

export interface TurnDone {
  readonly reply: ModelPromptResult;
  /** The model has seen a shorter conversation than there is: long texts of tools were cut for it. */
  readonly shortened: boolean;
}

/**
 * One turn, however often it is cut off: the steps it took are in the agent's
 * store, and the next try goes on from there. What the model finds too long is
 * sent again with the tools' long texts cut.
 */
export async function wholeTurn(model: WholeTurns, request: PromptRequest, notify: NotifySubscribersFunction, signal?: AbortSignal): Promise<TurnDone> {
  const { name, store, patience } = model;
  const messagesNow = async () => (await store?.getMessages()) ?? [];
  const before = (await messagesNow()).length;
  // What it wrote since its last step, which is in no store yet.
  let unsaved = "";
  let cuts = 0;
  let why: unknown;
  let most: number | undefined;
  const hear: NotifySubscribersFunction = (type, data) => {
    if (type === "text_delta") unsaved += (data as { text?: string }).text ?? "";
    else if (type === "tool_use") unsaved = "";
    // The program began a reply again itself, and took this much of it back.
    else if (type === "model_request_retry") unsaved = unsaved.slice(0, Math.max(0, unsaved.length - ((data as { discarded_text?: string }).discarded_text ?? "").length));
    return notify(type, data);
  };
  const turn: ModelAdapter = {
    name,
    setSystemPrompt: () => undefined,
    prompt: async (_request, heard) => {
      // Offline, a program tries for minutes and says nothing: it isn't begun.
      if (!(await patience.here.isConnected())) throw Object.assign(new Error("this computer is offline"), { code: "ENETDOWN" });
      for (;;) {
        if (unsaved) await notify("model_request_retry", writtenAgain(++cuts, unsaved, why));
        unsaved = "";
        const messages = [...request.messages, ...(await messagesNow()).slice(before)];
        try {
          return await model.attempt({ ...request, messages: most ? withShortTexts(messages, most) : messages }, heard, signal);
        } catch (error) {
          why = model.understood(error);
          const shorter = model.isTooLong(error) ? shorterThan(most) : undefined;
          if (!shorter) throw why;
          most = shorter;
        }
      }
    },
  };
  const reply = await new PatientModel(turn, patience, { wholeTurns: true }).prompt(request, hear, signal);
  return { reply, shortened: most !== undefined };
}

/** What takes back words that were on their way when a turn was cut off, for they come again. */
export const writtenAgain = (attempt: number, text: string, why: unknown) => ({
  // A turn is one request: named, it would take back every word of the turn.
  request_id: "",
  attempt,
  max_retries: attempt,
  delay_ms: 0,
  error: why instanceof Error ? why.message : String(why),
  discarded_text: text,
  discarded_tool_calls: [],
});
