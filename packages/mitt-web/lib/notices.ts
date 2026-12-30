import { plural } from "./describe";
import type { MittNote } from "./notes";

// What Mitt reports during a turn that is neither the agent's reply nor a
// tool call: its own `mitt.*` events (src/protocol.ts in Mitt), Glove's
// model retries, and the notes it sends the agent. Each reads as one quiet
// line, shaped like a tool's, so the thread stays one kind of thing.

export type Notice =
  /** Mitt ran the project's checks after a turn changed files. */
  | {
      readonly kind: "checks";
      readonly round: number;
      readonly rounds: number;
      readonly passed: number;
      readonly total: number;
      readonly failing: ReadonlyArray<string>;
      /** Of those, the ones that failed the same way before the turn. */
      readonly preexisting: ReadonlyArray<string>;
      /** `retry`: the agent went back to fix them. `unchanged`: every failure was there before the turn. `gave-up`: they still fail. */
      readonly outcome: "pass" | "retry" | "unchanged" | "gave-up";
    }
  /** The turn was over, but something that should be handed back wasn't. */
  | {
      readonly kind: "results";
      readonly round: number;
      readonly rounds: number;
      readonly missing: ReadonlyArray<{ readonly name: string; readonly problem?: string }>;
      readonly outcome: "met" | "retry" | "gave-up";
    }
  /** The provider failed a request and Glove sends it again; what that attempt wrote is dropped. */
  | { readonly kind: "retry"; readonly attempt: number; readonly error?: string }
  /** The turn ended on a reply that isn't whole, and Glove didn't send the model back for the rest. */
  | {
      readonly kind: "unfinished";
      readonly reason: "declined" | "output_limit" | "empty";
      /** The provider's own word for it. */
      readonly why?: string;
      /** What was written of it isn't kept. */
      readonly dropped: boolean;
    }
  | { readonly kind: "hook-failed"; readonly event: string; readonly command: string; readonly source: string; readonly message: string }
  | { readonly kind: "hook-halted"; readonly reason: string }
  /** A hook refused the person's message: it never reached the model. One sent into the work is named by the event it came in. */
  | { readonly kind: "prompt-blocked"; readonly reason: string; readonly messageId?: string }
  | { readonly kind: "mcp-failed"; readonly name: string; readonly message: string }
  /** The kit that was chosen can't be used, so the work goes on with another. */
  | { readonly kind: "kit-problem"; readonly kit: string; readonly problem: string };

const text = (value: unknown): string => (typeof value === "string" ? value : value === undefined ? "" : String(value));
const count = (value: unknown): number => (typeof value === "number" ? value : 0);

/** The notice an agent event carries, by its type without the `agent.` prefix. */
export function noticeOf(type: string, data: Readonly<Record<string, unknown>>): Notice | undefined {
  switch (type) {
    case "mitt.checks":
      return {
        kind: "checks",
        round: count(data.round),
        rounds: count(data.rounds),
        passed: count(data.passed),
        total: count(data.total),
        failing: Array.isArray(data.failing) ? data.failing.map(text) : [],
        preexisting: Array.isArray(data.preexisting) ? data.preexisting.map(text) : [],
        outcome: data.outcome === "pass" || data.outcome === "retry" || data.outcome === "unchanged" ? data.outcome : "gave-up",
      };
    case "mitt.results":
      return {
        kind: "results",
        round: count(data.round),
        rounds: count(data.rounds),
        missing: Array.isArray(data.missing)
          ? data.missing.map((item: { name?: unknown; problem?: unknown }) => ({ name: text(item?.name), ...(item?.problem ? { problem: text(item.problem) } : {}) }))
          : [],
        outcome: data.outcome === "met" || data.outcome === "retry" ? data.outcome : "gave-up",
      };
    case "model_request_retry":
      return { kind: "retry", attempt: count(data.attempt), ...(typeof data.error === "string" ? { error: data.error } : {}) };
    case "model_response_incomplete": {
      const { reason, stop_reason: why } = data;
      if (data.continued === true || (reason !== "declined" && reason !== "output_limit" && reason !== "empty")) return undefined;
      // A Bedrock guardrail writes its own message in the reply's place, and that one stays.
      return { kind: "unfinished", reason, ...(typeof why === "string" ? { why } : {}), dropped: reason === "declined" && why !== "guardrail_intervened" };
    }
    case "mitt.hook.failed":
      return { kind: "hook-failed", event: text(data.event), command: text(data.command), source: text(data.source), message: text(data.message) };
    case "mitt.hook.halted":
      return { kind: "hook-halted", reason: text(data.reason) };
    case "mitt.prompt.blocked":
      return { kind: "prompt-blocked", reason: text(data.reason), ...(typeof data.messageId === "string" ? { messageId: data.messageId } : {}) };
    case "mitt.mcp.failed":
      return { kind: "mcp-failed", name: text(data.name), message: text(data.message) };
    case "mitt.kit.problem":
      return { kind: "kit-problem", kit: text(data.kit), problem: text(data.problem) };
    default:
      return undefined;
  }
}

/** One line in the thread, as a tool call's reads: what happened, to what, and how it went. */
export interface NoticeLine {
  readonly verb: string;
  readonly target: string;
  readonly detail?: string;
  /** After the line, in the status's colour, as a tool's "failed" is. */
  readonly word?: string;
  /** As a tool's: "stopped" is the quiet one, a hollow knot and a grey word. */
  readonly status: "done" | "error" | "denied" | "stopped";
  /** What the line opens to, when there is more to read. */
  readonly body?: string;
}

const UNFINISHED: Readonly<Record<Extract<Notice, { kind: "unfinished" }>["reason"], Pick<NoticeLine, "verb" | "target" | "word" | "status">>> = {
  declined: { verb: "Declined", target: "the model won't answer this", word: "put it another way, or choose another model", status: "denied" },
  output_limit: { verb: "Cut short", target: "the reply reached the most the model may write", word: "ask it to go on", status: "stopped" },
  empty: { verb: "No answer", target: "the model sent back nothing", word: "send it again", status: "stopped" },
};

const tally = (passed: number, total: number) => `${passed}/${total} checks pass`;

export function noticeLine(notice: Notice): NoticeLine {
  switch (notice.kind) {
    case "checks": {
      const before = new Set(notice.preexisting);
      const named = notice.failing.map((name) => (before.has(name) ? `${name} (failing before this turn too)` : name));
      const failing = named.length ? `failing: ${named.join(", ")}` : undefined;
      if (notice.outcome === "pass") return { verb: "Checked", target: tally(notice.passed, notice.total), status: "done" };
      if (notice.outcome === "unchanged") {
        return {
          verb: "Checked",
          target: tally(notice.passed, notice.total),
          ...(failing ? { detail: failing } : {}),
          word: "the same failures as before this turn",
          status: "done",
        };
      }
      return {
        verb: "Checked",
        target: tally(notice.passed, notice.total),
        ...(failing ? { detail: failing } : {}),
        word: notice.outcome === "retry" ? `sent back to fix them, round ${notice.round} of ${notice.rounds}` : "still failing",
        status: "error",
      };
    }
    case "results": {
      if (notice.outcome === "met") return { verb: "Handed over", target: "everything that was asked for", status: "done" };
      const reasons = notice.missing.flatMap(({ name, problem }) => (problem ? [`${name}: ${problem}`] : []));
      return {
        verb: "Not handed over yet",
        target: notice.missing.map(({ name }) => name).join(", "),
        word: notice.outcome === "retry" ? `sent back for ${notice.missing.length === 1 ? "it" : "them"}, round ${notice.round} of ${notice.rounds}` : "still missing",
        status: "error",
        ...(reasons.length ? { body: reasons.join("\n") } : {}),
      };
    }
    case "retry":
      return {
        verb: "Retrying",
        target: "the model's request failed, trying again",
        ...(notice.attempt ? { detail: `attempt ${notice.attempt}` } : {}),
        status: "stopped",
        ...(notice.error ? { body: notice.error } : {}),
      };
    case "unfinished":
      return { ...UNFINISHED[notice.reason], ...(notice.reason === "declined" && notice.why ? { detail: notice.why } : {}) };
    case "hook-failed":
      return { verb: "Hook failed", target: notice.command, detail: notice.event, status: "error", body: `${notice.message}\n\nFrom ${notice.source}.` };
    case "hook-halted":
      return { verb: "Stopped by a hook", target: notice.reason, status: "stopped" };
    case "prompt-blocked":
      return { verb: "Blocked by a hook", target: notice.reason, word: "your message never reached the model", status: "denied" };
    case "mcp-failed":
      return { verb: "Didn't start", target: `MCP server ${notice.name}`, detail: "its tools are missing", status: "error", body: notice.message };
    case "kit-problem":
      return { verb: "Not the kit you chose", target: notice.problem, status: "error" };
  }
}

/** A note Mitt sent the agent, as the thread shows it: closed to one line, open to all of it. */
export function noteLine(note: MittNote): NoticeLine {
  const lines = note.text.split("\n").map((line) => line.trim()).filter(Boolean);
  // A note that opens by announcing what follows ("Hooks added this context…:") is shown by what follows, which may be a list.
  const first = ((lines[0]?.endsWith(":") && lines[1]) || lines[0] || "").replace(/^- /, "");
  switch (note.kind) {
    case "checks": {
      // "Mitt ran the project's checks after your changes: 0/1 checks pass.", then "## test: FAIL (`node --test`)" for each.
      const summary = /: (.+?)\.?$/.exec(lines[0] ?? "")?.[1];
      const failing = lines.flatMap((line) => /^## (.+?): FAIL\b/.exec(line)?.[1] ?? []);
      return {
        verb: "Checked",
        target: summary ?? first,
        ...(failing.length ? { detail: `failing: ${failing.join(", ")}` } : {}),
        word: "sent back to fix them",
        status: "error",
        body: note.text,
      };
    }
    case "results":
      return { verb: "Not handed over yet", target: first, word: "sent back for what is missing", status: "error", body: note.text };
    case "commits": {
      // What git says of each file, between why Mitt was sent back and what to do about it.
      const files = lines.length - 2;
      return { verb: "Not committed yet", target: files > 0 ? plural(files, "file") : first, word: "sent back to commit it", status: "stopped", body: note.text };
    }
    case "tasks": {
      // The open items, each as "- [pending] Write the tests".
      const open = lines.filter((line) => /^- \[\w+\] /.test(line)).length;
      return { verb: "List not done yet", target: plural(open, "open item"), word: "sent back to see to it", status: "stopped", body: note.text };
    }
    case "hook":
      return { verb: "Hook said", target: first, status: "done", body: note.text };
    case "again":
      return { verb: "Went on", target: "where the work was cut off", status: "done", body: note.text };
    case "session-start":
      return { verb: "Session start", target: first, status: "done", body: note.text };
    default:
      return { verb: `Mitt (${note.kind})`, target: first, status: "done", body: note.text };
  }
}

/**
 * Runs of entries whose lines read the same, each as its first entry and how
 * many there were: a hook that fails after every edit reads as one line.
 * Entries with no line (`undefined`) are never merged.
 */
export function collapseRepeats<T>(entries: ReadonlyArray<T>, lineOf: (entry: T) => NoticeLine | undefined): Array<{ readonly entry: T; readonly times: number }> {
  const runs: Array<{ entry: T; times: number; same?: string }> = [];
  for (const entry of entries) {
    const line = lineOf(entry);
    const same = line && JSON.stringify([line.verb, line.target, line.detail, line.word, line.status, line.body]);
    const last = runs.at(-1);
    if (same !== undefined && last?.same === same) last.times++;
    else runs.push({ entry, times: 1, ...(same !== undefined ? { same } : {}) });
  }
  return runs.map(({ entry, times }) => ({ entry, times }));
}
