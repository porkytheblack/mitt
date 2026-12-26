import { resolve } from "node:path";
import { isReadOnlyCommand } from "../../src/project/permissions.js";
import type { Redactor } from "../../src/project/redact.js";
import type { Workspace } from "../../src/project/workspace.js";
import type { Host } from "./host.js";
import type { AnyTool } from "./tools/index.js";

const FILE_TOOLS: ReadonlySet<string> = new Set(["write_file", "edit_file"]);

/** What the turn has changed so far, as its tools report it. */
export class TurnChanges {
  private readonly files = new Set<string>();
  private commands = 0;
  private count = 0;

  /** Whether anything may have changed: a file written, or a command that doesn't only read. */
  get any(): boolean {
    return this.files.size > 0 || this.commands > 0;
  }

  /** How many times something may have, from the turn's start: counting afresh doesn't touch it. */
  get total(): number {
    return this.count;
  }

  /** Counts afresh, for what the agent changes after Mitt sends it back. */
  reset(): void {
    this.files.clear();
    this.commands = 0;
  }

  file(path: string): void {
    this.files.add(path);
    this.count++;
  }

  command(): void {
    this.commands++;
    this.count++;
  }
}

interface Observer {
  readonly ws: Workspace;
  readonly changes: TurnChanges;
  readonly host: Host;
  readonly redact: Redactor;
  /** How the checks stood before the turn: what could change files waits until Mitt knows. */
  readonly baseline?: { settled(): Promise<void> };
}

/** Whether a call could change the files the checks run on, or run the checks themselves. */
function couldChange(tool: string, input: unknown, root: string): boolean {
  if (FILE_TOOLS.has(tool) || tool === "run_checks") return true;
  const command = (input as { command?: unknown } | undefined)?.command;
  return tool === "bash" && typeof command === "string" && !isReadOnlyCommand(command, root);
}

/**
 * A tool that reports what it changes. A file it wrote goes to the daemon,
 * and whatever the daemon says about it (type errors, say) is added to what
 * the model reads, so it can fix them at once. The turn also learns that
 * something changed, so Mitt checks the work at the end.
 */
export function observing(tool: AnyTool, observer: Observer): AnyTool {
  if (!FILE_TOOLS.has(tool.name) && tool.name !== "bash" && tool.name !== "run_checks") return tool;
  return {
    ...tool,
    async do(input, display, glove, signal, ...rest) {
      if (observer.baseline && couldChange(tool.name, input, observer.ws.root)) await observer.baseline.settled();
      const result = await tool.do(input, display, glove, signal, ...rest);
      if (tool.name === "run_checks") return result;
      if (result.status !== "success") return result;
      const args = (input ?? {}) as { path?: unknown; command?: unknown };
      if (tool.name === "bash") {
        if (typeof args.command === "string" && !isReadOnlyCommand(args.command, observer.ws.root)) observer.changes.command();
        return result;
      }
      if (typeof args.path !== "string") return result;
      const file = resolve(observer.ws.root, args.path);
      observer.changes.file(file);
      const notes = await observer.host.filesChanged([file], signal);
      if (notes.length === 0 || typeof result.data !== "string") return result;
      return { ...result, data: `${result.data}\n\n${observer.redact(notes.join("\n\n"))}` };
    },
  };
}
