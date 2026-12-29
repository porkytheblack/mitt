import type { SuggestedServer, SuggestionView } from "./setup";
import type { ToolItem } from "./timeline";

// An MCP server an agent put before the person. The transcript says which one
// it was; the daemon has what would be added, and how that stands.

/** The one a call put before them, once it has. A call can also come back with word that none was needed. */
export function suggestedBy({ name, result }: ToolItem): SuggestedServer | undefined {
  if (name !== "suggest_server" || result?.status !== "success") return undefined;
  const { suggestion } = (result.data ?? {}) as { readonly suggestion?: SuggestedServer };
  return suggestion && typeof suggestion.id === "string" && typeof suggestion.threadId === "string" ? suggestion : undefined;
}

/**
 * What a suggestion wants of the person: their word (`open`), a sign-in, or
 * another try. Nothing any more when it works, when it was left out, when it
 * is there but switched off (`resting`), and when it was taken out since.
 */
export type Stage = "open" | "sign-in" | "failed" | "works" | "resting" | "declined" | "gone";

export function stageOf({ state, now }: Pick<SuggestionView, "state" | "now">): Stage {
  if (state === "open" || state === "declined") return state;
  switch (now?.state) {
    case undefined:
      return "gone";
    case "connected":
    case "idle":
      return "works";
    case "sign-in":
      return now?.takesAccounts ? "sign-in" : "failed";
    case "failed":
      return "failed";
    default:
      return "resting";
  }
}

/** It works, since the person saw to it in the settings, and the agent hasn't heard. */
export const isNews = (view: SuggestionView): boolean => view.state === "added" && stageOf(view) === "works";

/** What was typed into a form's fields, by their names. Empty ones aren't there. */
export const typedIn = (form: HTMLFormElement): Record<string, string> =>
  Object.fromEntries([...new FormData(form)].flatMap(([name, value]) => (typeof value === "string" && value.trim() ? [[name, value.trim()]] : [])));
