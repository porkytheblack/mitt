import type { GloveFoldArgs } from "glove-core";
import { z } from "zod";
import { addressesOf, endOf } from "../../../src/background.js";
import type { RunConfig } from "../../../src/project/config.js";
import { checksReport, runChecks } from "../../../src/project/checks.js";
import { runShell } from "../../../src/project/shell.js";
import type { Workspace } from "../../../src/project/workspace.js";
import { fail, guarded, ok, refused } from "../../../src/tools/result.js";
import type { ThreadCommands } from "../background.js";

const BASH_INPUT = z.object({
  command: z.string().min(1),
  description: z.string().optional().describe("Five to ten words on what this does, shown to the user when it needs approval"),
  timeout_ms: z.number().int().min(1_000).max(600_000).optional().describe("Default 120000"),
});

/** How long a background start waits to report what the command printed first: enough for a quick failure, or a server's "listening on". */
const FIRST_OUTPUT_MS = 2_500;

/**
 * `current` gives the config as the person's settings make it at the call
 * (commands they always allow, added while the run works); without it the
 * run's own config holds.
 */
export function bashTool(
  ws: Workspace,
  config: RunConfig,
  current: () => Promise<RunConfig> = async () => config,
  background?: ThreadCommands,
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
        ? ["A command that doesn't exit by itself (a dev server, a watcher) takes background: true: it returns after its first output and keeps running, also after your turn, until you or the user stops it. The user sees what runs, where to open it, and can stop it. bash_output reads what it prints. Stop what nobody needs once you are done; leave running what the user is to open. Anything else a command leaves running when it ends is stopped."]
        : ["Nothing a command starts outlives it: to use a server, start it, use it and stop it in the same command (`npx serve -l 4173 dist > /tmp/serve.log 2>&1 & pid=$!; sleep 2; curl -s localhost:4173; kill $pid`)."]),
    ].join(" "),
    inputSchema: background ? BASH_INPUT.extend({ background: z.boolean().optional().describe("Start it and leave it running: a dev server, a watcher") }) : BASH_INPUT,
    requiresPermission: async ({ command }) => ws.rules.bash(await current(), command) === "ask",
    async do({ command, description, timeout_ms, background: inBackground }, _display, _glove, signal) {
      if (ws.rules.bash(await current(), command) === "deny") return refused(`The command \`${command}\``);
      return guarded(async () => {
        if (inBackground && background) return startInBackground(background, command, description, signal);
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

async function startInBackground(commands: ThreadCommands, command: string, description: string | undefined, signal?: AbortSignal) {
  const { id } = await commands.start(command, description);
  const { command: now, output } = await commands.read(id, { waitMs: FIRST_OUTPUT_MS, signal });
  const data = `$ ${command}\n${output.trimEnd() || "(no output yet)"}`;
  if (now.ended) return now.ended.code === 0 ? ok(`${data}\n[${endOf(now.ended)}]`) : fail(`Command failed (${endOf(now.ended)}).`, `${data}\n[${endOf(now.ended)}]`);
  const at = addressesOf(now);
  return ok(`${data}\n[running in the background as ${id}${at.length ? `, at ${at.join(" and ")}` : ""}: bash_output with id "${id}" reads what it prints next, and stop: true stops it]`);
}

/** Reads, and stops, what the session has running in the background. */
export function bashOutputTool(commands: ThreadCommands): GloveFoldArgs<{ id: string; wait_ms?: number; stop?: boolean }> {
  return {
    name: "bash_output",
    description: "Read what a command started with bash in the background, in this turn or an earlier one, has printed since you last read it, and whether it still runs. wait_ms waits that long first (for a server to finish starting, say); stop: true stops it and everything it started.",
    inputSchema: z.object({
      id: z.string().describe("The id bash gave the background command, like bg1"),
      wait_ms: z.number().int().min(0).max(60_000).optional().describe("Wait this long first, or until it exits. Default 0"),
      stop: z.boolean().optional().describe("Stop it, then report its last output"),
    }),
    async do({ id, wait_ms: waitMs = 0, stop }, _display, _glove, signal) {
      return guarded(async () => {
        if (stop) await commands.stop(id);
        const { command, output } = await commands.read(id, { waitMs, signal });
        const at = addressesOf(command);
        const standing = command.ended ? endOf(command.ended) : `running${at.length ? `, at ${at.join(" and ")}` : ""}`;
        return ok(`$ ${command.command}\n${output.trimEnd() || "(nothing new)"}\n[${standing}]`);
      });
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
