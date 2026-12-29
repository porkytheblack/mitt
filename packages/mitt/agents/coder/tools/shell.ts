import type { GloveFoldArgs } from "glove-core";
import { z } from "zod";
import type { RunConfig } from "../../../src/project/config.js";
import { checksReport, runChecks } from "../../../src/project/checks.js";
import { runShell, startBackground, type BackgroundCommand, type ShellPlace } from "../../../src/project/shell.js";
import type { Workspace } from "../../../src/project/workspace.js";
import { fail, guarded, ok, refused } from "../../../src/tools/result.js";

const BASH_INPUT = z.object({
  command: z.string().min(1),
  description: z.string().optional().describe("Five to ten words on what this does, shown to the user when it needs approval"),
  timeout_ms: z.number().int().min(1_000).max(600_000).optional().describe("Default 120000"),
});

/** Background commands one run may have going at once. */
const MAX_BACKGROUND = 6;
/** How long a background start waits to report what the command printed first. */
const FIRST_OUTPUT_MS = 2_500;

/**
 * The commands a run started in the background (a dev server, a watcher),
 * by the ids the model knows them by. They run until the model stops them
 * or the run ends, when they are all stopped: nothing outlives the turn.
 */
export class BackgroundCommands {
  private readonly commands = new Map<string, BackgroundCommand>();
  private starting = 0;
  private next = 0;

  async start(place: ShellPlace, command: string): Promise<{ readonly id: string; readonly handle: BackgroundCommand }> {
    if (this.starting + [...this.commands.values()].filter((handle) => handle.running).length >= MAX_BACKGROUND) {
      throw new Error(`${MAX_BACKGROUND} background commands are running already. Stop one with bash_output (stop: true) first.`);
    }
    this.starting++;
    try {
      const handle = await startBackground(place, command);
      const id = `bg${++this.next}`;
      this.commands.set(id, handle);
      return { id, handle };
    } finally {
      this.starting--;
    }
  }

  get(id: string): BackgroundCommand | undefined {
    return this.commands.get(id);
  }

  /** Ids the model can still read. */
  ids(): string[] {
    return [...this.commands.keys()];
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.commands.values()].map((handle) => handle.stop()));
  }
}

const status = (read: { running: boolean; exitCode: number | null; signal: NodeJS.Signals | null }) =>
  read.running ? "running" : read.signal ? `killed by ${read.signal}` : `exit code ${read.exitCode}`;

/**
 * `current` gives the config as the person's settings make it at the call
 * (commands they always allow, added while the run works); without it the
 * run's own config holds.
 */
export function bashTool(
  ws: Workspace,
  config: RunConfig,
  current: () => Promise<RunConfig> = async () => config,
  background?: BackgroundCommands,
): GloveFoldArgs<{ command: string; description?: string; timeout_ms?: number; background?: boolean }> {
  return {
    name: "bash",
    description: [
      "Run a shell command with bash in the project root and get its combined output and exit code.",
      "Use it for builds, tests, git and package managers. Prefer read_file, list and grep for reading files.",
      ws.sandboxed
        ? "It runs on a machine made for this session alone, where nothing is the user's: install what the work needs and change what you like, without asking."
        : "Commands that only read inside the project run straight away; others may need the user's approval, and so do edits to mitt.json, .git and CI files and anything that touches credentials.",
      "Nothing is interactive: pass flags such as --yes, and never start a pager or an editor.",
      ...(background
        ? ["A command that doesn't exit by itself (a dev server, a watcher) takes background: true: it returns after its first output and keeps running until you stop it with bash_output or this turn ends; bash_output reads what it prints. Anything else a command leaves running when it ends is stopped."]
        : ["Nothing a command starts outlives it: to use a server, start it, use it and stop it in the same command (`npx serve -l 4173 dist > /tmp/serve.log 2>&1 & pid=$!; sleep 2; curl -s localhost:4173; kill $pid`)."]),
    ].join(" "),
    inputSchema: background ? BASH_INPUT.extend({ background: z.boolean().optional().describe("Start it and leave it running for the rest of this turn: a dev server, a watcher") }) : BASH_INPUT,
    requiresPermission: async ({ command }) => ws.rules.bash(await current(), command) === "ask",
    async do({ command, timeout_ms, background: inBackground }, _display, _glove, signal) {
      if (ws.rules.bash(await current(), command) === "deny") return refused(`The command \`${command}\``);
      return guarded(async () => {
        if (inBackground && background) return startInBackground(background, ws, command, signal);
        const result = await runShell(ws, command, { timeoutMs: timeout_ms, signal });
        const status = result.timedOut
          ? `timed out after ${timeout_ms ?? 120_000} ms`
          : result.aborted
            ? "stopped"
            : result.signal
              ? `killed by ${result.signal}`
              : `exit code ${result.exitCode}`;
        const left = result.leftRunning
          ? `\n[it left something running in the background, which was stopped: ${background ? "start a server with background: true" : "start, use and stop a server within one command"}]`
          : "";
        const data = `$ ${command}\n${result.output || "(no output)"}\n[${status}]${left}`;
        if (result.aborted) return { status: "aborted", data, message: "The user stopped the command." };
        return result.exitCode === 0 ? ok(data) : fail(`Command failed (${status}).`, data);
      });
    },
  };
}

async function startInBackground(commands: BackgroundCommands, place: ShellPlace, command: string, signal?: AbortSignal) {
  const { id, handle } = await commands.start(place, command);
  // Long enough to catch a quick failure or a server's "listening on" line.
  await Promise.race([handle.done, new Promise((resolve) => setTimeout(resolve, FIRST_OUTPUT_MS)), new Promise((resolve) => signal?.addEventListener("abort", resolve, { once: true }))]);
  const read = handle.read();
  const data = `$ ${command}\n${read.output.trimEnd() || "(no output yet)"}\n[${status(read)}]`;
  if (!read.running) return read.exitCode === 0 ? ok(data) : fail(`Command failed (${status(read)}).`, data);
  return ok(`${data}\n[running in the background as ${id}: bash_output with id "${id}" reads what it prints next, and stop: true stops it; it stops by itself when this turn ends]`);
}

/** Reads, and stops, what this run started with `bash` in the background. */
export function bashOutputTool(commands: BackgroundCommands): GloveFoldArgs<{ id: string; wait_ms?: number; stop?: boolean }> {
  return {
    name: "bash_output",
    description: "Read what a command started with bash in the background has printed since you last read it, and whether it still runs. wait_ms waits that long first (for a server to finish starting, say); stop: true stops it and everything it started.",
    inputSchema: z.object({
      id: z.string().describe("The id bash gave the background command, like bg1"),
      wait_ms: z.number().int().min(0).max(60_000).optional().describe("Wait this long first, or until it exits. Default 0"),
      stop: z.boolean().optional().describe("Stop it, then report its last output"),
    }),
    async do({ id, wait_ms = 0, stop }, _display, _glove, signal) {
      const handle = commands.get(id);
      if (!handle) {
        const known = commands.ids();
        return fail(`No background command ${id} in this turn.${known.length ? ` This turn's: ${known.join(", ")}.` : " Commands from an earlier turn were stopped when it ended."}`);
      }
      if (wait_ms > 0) {
        await Promise.race([handle.done, new Promise((resolve) => setTimeout(resolve, wait_ms)), new Promise((resolve) => signal?.addEventListener("abort", resolve, { once: true }))]);
      }
      if (stop) await handle.stop();
      const read = handle.read();
      return ok(`$ ${handle.command}\n${read.output.trimEnd() || "(nothing new)"}\n[${stop ? "stopped" : status(read)}]`);
    },
  };
}

export function runChecksTool(ws: Workspace, config: RunConfig): GloveFoldArgs<{ names?: string[] }> {
  const checks = config.checks ?? {};
  const names = Object.keys(checks);
  return {
    name: "run_checks",
    description: `Run the project's checks from mitt.json and report which pass. They run without asking. Configured: ${names.map((name) => `${name} (\`${checks[name]}\`)`).join(", ")}.`,
    inputSchema: z.object({
      names: z.array(z.string()).optional().describe("Which checks to run. Default: all"),
    }),
    async do({ names: wanted }, _display, _glove, signal) {
      const selected = wanted?.length ? wanted : names;
      const unknown = selected.filter((name) => !(name in checks));
      if (unknown.length) return fail(`No check named ${unknown.join(", ")}. Configured: ${names.join(", ")}.`);
      return guarded(async () => {
        const run = await runChecks(ws, checks, selected, signal);
        const { summary, detail } = checksReport(run.results);
        if (run.aborted) return { status: "aborted", data: detail, message: "The user stopped the checks." };
        return run.results.every((result) => result.passed) ? ok(`${summary}\n\n${detail}`) : fail(summary, detail);
      });
    },
  };
}
