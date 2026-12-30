import { counted, plain, sizeOf, type WaitingApproval } from "mitt-daemon/client";
import type { MachineInfo, ThreadProgress } from "mitt-daemon/plugins/machines";
import type { Output } from "mitt-daemon/plugins/outputs";
import type { ToolEnd, ToolStart } from "../client/turn.js";
import { SUGGEST_SERVER_TOOL, parseMcpToolName, type ChecksEvent, type ModelTrouble, type ResultsEvent, type ReviewEvent, type SuggestedServer } from "../protocol.js";

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
export const dim = paint("2");
export const bold = paint("1");
export const red = paint("31");
export const green = paint("32");
export const yellow = paint("33");
export const cyan = paint("36");
/** What `paint` writes. */
const PAINT = /(\x1b\[(?:[012]|3[1236])m)/;

/**
 * Writes to the terminal. What is shown may come from a model, a file or
 * another computer, and a terminal obeys more than letters: of that, only
 * the colours above get through.
 */
export function print(text: string): void {
  process.stdout.write(color ? text.split(PAINT).map((part, index) => (index % 2 ? part : plain(part))).join("") : plain(text));
}

/** A text on one line, cut when it is longer. */
export const short = (text: string, max = 100) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

function field(input: unknown, name: string): string | undefined {
  const value = input && typeof input === "object" ? (input as Record<string, unknown>)[name] : undefined;
  return typeof value === "string" ? value : undefined;
}

const isPlaces = (input: unknown): boolean => Array.isArray((input as { readonly places?: unknown } | null)?.places);

/** Why a run failed, in words: Station's timeout reads as the limit it is. */
export function describeFailure(error: string | undefined): string {
  const timedOut = error?.match(/^Timed out after (\d+)ms/);
  if (timedOut) {
    return `This run reached its time limit (${counted(Math.round(Number(timedOut[1]) / 60_000), "minute")}) and stopped. Ask Mitt to continue and it picks up from here.`;
  }
  if (/^(The daemon|Foundry) stopped while this/.test(error ?? "")) return "Mitt was stopped while it worked, which ended the run. Ask it to continue and it picks up from here.";
  return error ?? "The run failed.";
}

const WAITS: Readonly<Record<ModelTrouble, string>> = {
  offline: "this computer is offline; Mitt goes on once it has a network",
  unreachable: "the model's provider can't be reached; trying again",
  busy: "the model's provider is busy; trying again",
  failing: "the model's provider isn't answering; trying again",
};

/** What a turn waits for when it can't reach its model. */
export const describeWait = (trouble: ModelTrouble): string => WAITS[trouble];

/** One line for a tool call: its name and the argument that says what it touches. */
export function describeTool(name: string, input: unknown): string {
  switch (name) {
    case "read_file":
    case "write_file":
    case "edit_file":
    case "view_image":
      return `${name} ${field(input, "path") ?? ""}`;
    case "list":
      return `list ${[field(input, "path"), field(input, "pattern")].filter(Boolean).join(" ") || "."}`;
    case "grep":
      return `grep ${JSON.stringify(field(input, "pattern") ?? "")}${field(input, "path") ? ` in ${field(input, "path")}` : ""}`;
    case "bash":
      return `$ ${short(field(input, "command") ?? "", 120)}`;
    case "run_checks":
      return "run_checks";
    case "deliver":
      return `deliver ${field(input, "path") ?? field(input, "name") ?? field(input, "expected") ?? (isPlaces(input) ? "where it is" : "a value")}`;
    case "earlier_results":
      return `earlier_results ${field(input, "result") ?? ""}`.trimEnd();
    case "glove_update_tasks":
      return "tasks";
    case "glove_invoke_subagent":
      return `explorer: ${short(field(input, "prompt") ?? field(input, "task") ?? "", 90)}`;
    case "web_fetch":
      return `web_fetch ${field(input, "url") ?? ""}`;
    case "web_search":
    case "x_search":
      return `${name} ${JSON.stringify(field(input, "query") ?? "")}`;
    case "find_servers":
      return `find_servers ${JSON.stringify(field(input, "query") ?? "")}`;
    case "suggest_server":
      return `suggest_server ${field(input, "name") ?? field(input, "listing") ?? ""}`;
    case "x_read":
      return `x_read ${field(input, "person") ?? field(input, "post") ?? ""}`;
    case "research_start":
      return `research: ${short(field(input, "question") ?? "", 90)}`;
    case "research_result":
      return `research_result ${field(input, "id") ?? ""}`;
    default:
      return name;
  }
}

export function printToolStart(tool: ToolStart): void {
  print(`\n${dim("●")} ${cyan(describeTool(tool.name, tool.input))}\n`);
}

export function printToolEnd(tool: ToolEnd): void {
  if (tool.name === "glove_update_tasks") return printTasks(tool.data);
  if (tool.status === "success") {
    if (tool.name === "bash") {
      const text = typeof tool.data === "string" ? tool.data : "";
      const lines = text.split("\n").slice(1, -1).filter(Boolean);
      const shown = lines.slice(-6);
      for (const line of shown) print(`  ${dim(short(line, 160))}\n`);
      if (lines.length > shown.length) print(`  ${dim(`… ${lines.length - shown.length} more lines`)}\n`);
    } else if (tool.name === "edit_file" || tool.name === "write_file") {
      print(`  ${green(short(String(tool.data ?? "done"), 160))}\n`);
    } else if (tool.name === "deliver") {
      const output = (tool.data as { readonly output?: Output } | undefined)?.output;
      if (output) print(`  ${green(describeOutput(output))}\n${output.note ? `  ${dim(short(output.note, 160))}\n` : ""}`);
    } else if (tool.name === SUGGEST_SERVER_TOOL) {
      const { suggestion } = (tool.data ?? {}) as { readonly suggestion?: SuggestedServer };
      if (suggestion) print(`  ${yellow(`${suggestion.name} is for you to add`)} ${dim("on the web page, in this session: mitt web")}\n`);
    }
    return;
  }
  const mark = tool.status === "aborted" ? yellow("stopped") : red("failed");
  print(`  ${mark} ${dim(short(tool.message ?? "", 200))}\n`);
  if (tool.name === "bash" && typeof tool.data === "string") {
    for (const line of tool.data.split("\n").slice(1, -1).filter(Boolean).slice(-8)) print(`  ${dim(short(line, 160))}\n`);
  }
}

/** Something handed over: what it is called and what it is, and where it was made. */
export function describeOutput({ name, version, title, kind, bytes, value, source, where }: Output): string {
  const about = [title, version > 1 ? `version ${version}` : undefined, kind === "file" ? sizeOf(bytes) : undefined].filter(Boolean).join(", ");
  const from = where ? where.places.map(({ url, folder }) => url ?? folder).join(", ") : kind === "json" ? (value === undefined ? undefined : short(JSON.stringify(value), 120)) : source;
  return `${name}${about ? ` (${about})` : ""}${from ? `: ${from}` : ""}`;
}

function printTasks(data: unknown): void {
  const tasks = Array.isArray(data) ? data : Array.isArray((data as { tasks?: unknown })?.tasks) ? (data as { tasks: unknown[] }).tasks : [];
  for (const task of tasks as Array<{ content?: string; status?: string }>) {
    const box = task.status === "completed" ? green("✓") : task.status === "in_progress" ? yellow("▸") : dim("○");
    print(`  ${box} ${task.status === "completed" ? dim(task.content ?? "") : task.content ?? ""}\n`);
  }
}

/** What an approval asks, in enough detail to decide: the whole command, for its end may be what matters, or how the edit itself begins. */
export function describeApproval({ tool, input }: WaitingApproval): string {
  const command = tool === "bash" ? field(input, "command") : undefined;
  const lines = [`${yellow("Allow")} ${bold(command === undefined ? describeTool(tool, input) : `$ ${command}`)}`];
  const description = field(input, "description");
  if (description) lines.push(dim(`  ${description}`));
  if (tool === "edit_file") {
    lines.push(...beginning(field(input, "old_string"), 12, (line) => red(`  - ${line}`)));
    lines.push(...beginning(field(input, "new_string"), 12, (line) => green(`  + ${line}`)));
  }
  if (tool === "write_file") lines.push(...beginning(field(input, "content"), 8, (line) => green(`  + ${line}`)));
  // Whole: it is what the person pays for.
  if (tool === "research_start") lines.push(dim(`  ${field(input, "question") ?? ""}`), dim("  It costs you money, and can't be called back once it has started."));
  // Mitt knows nothing of an MCP server's tools but their names, so what one is given says it.
  if (parseMcpToolName(tool)) lines.push(dim(`  ${short(JSON.stringify(input) ?? "", 400)}`));
  return lines.join("\n");
}

/** The first lines of a text, and how many there are besides. */
function beginning(text = "", most: number, show: (line: string) => string): string[] {
  const lines = text.split("\n");
  return [...lines.slice(0, most).map(show), ...(lines.length > most ? [dim(`  … ${lines.length - most} more lines`)] : [])];
}

/** Auto mode's decision on a call, under the call it is about. */
export function printReview(review: ReviewEvent): void {
  const mark = review.verdict === "continue" ? green("auto ✓") : yellow("auto → you");
  print(`  ${mark} ${dim(review.reason)}\n`);
}

/** Mitt's own check run after the agent's changes. */
export function printChecks(checks: ChecksEvent): void {
  const tally = `${checks.passed}/${checks.total} checks pass`;
  const before = new Set(checks.preexisting ?? []);
  const failing = checks.failing.map((name) => (before.has(name) ? `${name} ${dim("(failing before this turn too)")}` : name)).join(", ");
  if (checks.outcome === "pass") print(`\n${green("✓")} ${dim(tally)}\n`);
  else if (checks.outcome === "unchanged") print(`\n${green("✓")} ${dim(`${tally}: ${checks.failing.join(", ")} failed the same way before this turn`)}\n`);
  else if (checks.outcome === "retry") print(`\n${yellow("✗")} ${tally}: ${failing} ${dim(`(sending it back to fix them, round ${checks.round} of ${checks.rounds})`)}\n`);
  else print(`\n${red("✗")} ${tally}: ${failing} ${dim("still fail")}\n`);
}

/** What was asked for and isn't handed over, when the agent said it was done. */
export function printResults({ outcome, missing, round, rounds }: ResultsEvent): void {
  if (outcome === "met") return void print(`\n${green("✓")} ${dim("everything that was asked for is handed over")}\n`);
  const what = missing.map(({ name, problem }) => `${name} ${dim(`(${problem})`)}`).join(", ");
  const mark = outcome === "retry" ? yellow("✗") : red("✗");
  print(`\n${mark} still missing: ${what}${outcome === "retry" ? ` ${dim(`(sending it back for them, round ${round} of ${rounds})`)}` : ""}\n`);
}

/** What a session waits for before it can work in its sandbox; undefined when that is ready. */
export function describeSandbox({ state, step }: Pick<MachineInfo, "state" | "step">): string | undefined {
  if (state === "waiting") return "as many sandboxes as may be awake are at work: waiting for one of them";
  if (state !== "starting") return undefined;
  return step ? `sandbox: ${step.charAt(0).toLowerCase()}${step.slice(1)}` : "starting the sandbox";
}

/** What a session has made of the code in its sandbox so far, and how to get it. */
export function printProgress({ branch, revision, commits, files, added, removed, uncommitted, behind, unsaved }: ThreadProgress): void {
  if (files > 0 || commits > 0) {
    print(`\n${green("⎇")} ${bold(branch)} ${dim(`${counted(commits, "commit")}, ${counted(files, "file")}, +${added} -${removed}`)}\n`);
    if (behind) print(`  ${yellow("the branch isn't up to date here:")} ${behind}\n`);
    if (commits > 0) print(dim(`  git merge ${revision} takes them into the branch you are on\n`));
    if (uncommitted) print(`  ${yellow("not all of it is committed, and what isn't is not on the branch")}\n`);
  }
  if (unsaved) print(`\n${red("✗")} not everything came out of the sandbox, which keeps it: ${unsaved}\n`);
}
