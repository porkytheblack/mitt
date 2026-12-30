import type { StoreAdapter } from "glove-core";
import { cachedInInput } from "../../src/models/session.js";
import { meterConversation } from "../../src/state/file-store.js";
import type { Spent } from "../../src/voice/speech/index.js";

/** Files what a call's model takes under the call's own thread, as every other turn's is. */
export const meterCall = (store: StoreAdapter, conversationId: string): Spent => (model, { tokens_in, tokens_out, cache_read_input_tokens, cache_creation_input_tokens }) => {
  meterConversation(conversationId, { model, cachedInInput: cachedInInput(model.slice(0, model.indexOf("/"))) });
  void store.addTokens({ tokens_in, tokens_out, ...(cache_read_input_tokens === undefined ? {} : { cache_read_input_tokens }), ...(cache_creation_input_tokens === undefined ? {} : { cache_creation_input_tokens }) });
};
