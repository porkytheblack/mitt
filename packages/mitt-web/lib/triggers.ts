// The words in a message that stand for something: `/name`, a command or a
// skill, and `@path`, a file or folder (or an agent, by its name). Both count
// only at the start of a word, so a URL or an address is left alone.

export interface Trigger {
  readonly kind: "command" | "mention";
  /** What was typed after the `/` or `@`, up to the caret. */
  readonly query: string;
  /** The whole word, for the choice to replace. */
  readonly from: number;
  readonly to: number;
}

const COMMAND = /(?:^|[\s(])\/([\w:.-]*)$/;
const MENTION = /(?:^|[\s(])@("[^"\n]*|[^\s"]*)$/;

/** The trigger being typed at the caret, if one is. */
export function triggerAt(text: string, caret: number): Trigger | undefined {
  const before = text.slice(0, caret);
  const command = COMMAND.exec(before);
  const mention = command ? null : MENTION.exec(before);
  const typed = command?.[1] ?? mention?.[1];
  if (typed === undefined) return undefined;
  const rest = /^[^\s"]*"?/.exec(text.slice(caret))?.[0].length ?? 0;
  return { kind: command ? "command" : "mention", query: typed.replace(/^"/, ""), from: caret - typed.length - 1, to: caret + rest };
}

/** A path as a mention: quoted when it has a space. */
export const mentionOf = (path: string): string => (/\s/.test(path) ? `@"${path}"` : `@${path}`);

/** The text with a trigger's word replaced, and where the caret goes after it. */
export function replaceTrigger(text: string, trigger: Trigger, by: string): { text: string; caret: number } {
  const after = text.slice(trigger.to);
  // One space after it, unless there is one, or the choice goes on (a folder being walked into).
  const gap = by === "" || by.endsWith("/") || /^\s/.test(after) ? "" : " ";
  const start = by === "" ? text.slice(0, trigger.from).replace(/ $/, "") : text.slice(0, trigger.from);
  const caret = start.length + by.length + (gap || (by !== "" && !by.endsWith("/") ? " " : "")).length;
  return { text: `${start}${by}${gap}${after}`, caret };
}

export interface Token {
  readonly text: string;
  /** Absent for plain text. */
  readonly kind?: "command" | "file" | "agent";
}

export interface Known {
  readonly commands: ReadonlySet<string>;
  readonly agents: ReadonlySet<string>;
  /** Mentions chosen from the menu, so ones that don't look like a path count too (`@Makefile`). */
  readonly files?: ReadonlySet<string>;
}

const WORD = /(^|[\s(])(\/[\w:.-]+|@"[^"\n]+"|@[^\s"]+)/g;
const TAIL = /[.,;:!?)\]}'"]+$/;

/** Splits a message into plain text and the words that stand for something. */
export function tokensOf(text: string, known: Known): Token[] {
  const tokens: Token[] = [];
  let plainFrom = 0;
  const put = (from: number, word: string, kind: NonNullable<Token["kind"]>) => {
    if (from > plainFrom) tokens.push({ text: text.slice(plainFrom, from) });
    tokens.push({ text: word, kind });
    plainFrom = from + word.length;
  };
  for (const match of text.matchAll(WORD)) {
    const from = match.index + match[1]!.length;
    const whole = match[2]!;
    // A full stop after it is the sentence's, not the name's.
    const word = whole.startsWith('@"') ? whole : whole.replace(TAIL, "");
    const name = word.slice(1).replace(/^"|"$/g, "");
    if (!name) continue;
    if (word.startsWith("/")) {
      // `/usr/bin` is a path that begins like a command.
      if (known.commands.has(name) && text[from + word.length] !== "/") put(from, word, "command");
    } else if (known.agents.has(name)) {
      put(from, word, "agent");
    } else if (known.files?.has(name) || /[/.]/.test(name.replace(/^\.+|\.+$/g, ""))) {
      put(from, word, "file");
    }
  }
  if (plainFrom < text.length || tokens.length === 0) tokens.push({ text: text.slice(plainFrom) });
  return tokens;
}
