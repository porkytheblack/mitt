// When Mitt itself tells the agent something within a turn (the checks
// failed, a hook answered, what a session-start hook said), the transcript
// keeps it as a user message wrapped in `<mitt-note kind="…">`, or
// appended to the person's message after a blank line. Those are Mitt's
// words, never the person's; this tells them apart (src/protocol.ts in Mitt).

export interface MittNote {
  /** "checks", "results", "commits", "tasks", "hook", "session-start" or "again", so far. */
  readonly kind: string;
  readonly text: string;
}

const NOTE = /<mitt-note kind="([^"]*)">\n?([\s\S]*?)\n?<\/mitt-note>/g;

/** A user message's own words, and the notes Mitt put in it. */
export function splitNotes(text: string): { text: string; notes: MittNote[] } {
  if (!text.includes("<mitt-note ")) return { text, notes: [] };
  const notes: MittNote[] = [];
  const rest = text.replace(NOTE, (_note, kind: string, body: string) => {
    notes.push({ kind, text: body });
    return "";
  });
  return { text: rest.trim(), notes };
}
