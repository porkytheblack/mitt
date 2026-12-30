import { frameworkBlock, type IGloveRunnable, type StoreAdapter, type Task } from "glove-core";
import type { TurnChanges } from "./changes.js";

/*
 * The steps the agent wrote down for a longer piece of work. The person sees
 * them, so they are to be true. Only the agent knows what is done: Mitt keeps
 * the list before its eyes, and asks for it before a turn ends, but never
 * marks anything itself.
 */

type Listed = Pick<StoreAdapter, "getTasks">;

const listIn = async (store: Listed | null): Promise<ReadonlyArray<Task>> => (await store?.getTasks?.()) ?? [];
const isOpen = ({ status }: Task): boolean => status !== "completed";
const line = ({ content, status }: Task): string => `- [${status}] ${content}`;

/** The list as it stands, for the agent to read; nothing once all of it is done. */
export async function standingTasks(store: Listed | null): Promise<string | undefined> {
  const tasks = await listIn(store);
  if (!tasks.some(isOpen)) return undefined;
  return frameworkBlock("task-list", tasks.map(line).join("\n"), {
    note: "Your list, as the user sees it now. Mark each item with glove_update_tasks as you finish it. When the work has become another, write the list anew.",
  });
}

/**
 * Before a turn that did something may end: whether its list still has open
 * items. Those send the agent back, once: it may have forgotten to mark them,
 * or to do them, or leave them open on purpose.
 */
export class OpenTasks {
  private worked = false;
  private asked = false;

  constructor(private readonly store: Pick<StoreAdapter, "getTasks" | "getMessages">, private readonly changes: Pick<TurnChanges, "total">) {}

  /** Notices whether the turn does anything. One that only answers has nothing to mark, and what was stopped before isn't its to take up again. */
  follow(agent: Pick<IGloveRunnable, "addSubscriber">): void {
    agent.addSubscriber({
      record: async (type) => {
        this.worked ||= type === "tool_use_result";
      },
    });
  }

  /** What to send the agent back with, or undefined when it may finish. */
  async next(): Promise<string | undefined> {
    if (this.asked || !this.worked) return undefined;
    const open = (await listIn(this.store)).filter(isOpen);
    if (open.length === 0) return undefined;
    const note = [
      "You said you were done, and the list your user sees still has these open:",
      ...open.map(line),
      "",
      "Set it right with glove_update_tasks. Mark what is done. What isn't and is still wanted, do now. Leave open only what waits for the user or was put off, and say why.",
      "Your user may read only your last message, so finish with all of your answer, not with a word about the list.",
    ].join("\n");
    // It was asked about just these in a turn before, left them open, and has changed nothing since.
    if (this.changes.total === 0 && (await this.wasSent(note))) return undefined;
    this.asked = true;
    return note;
  }

  private async wasSent(note: string): Promise<boolean> {
    return (await this.store.getMessages()).some(({ framework_context, text }) => framework_context === "host" && text.includes(note));
  }
}
