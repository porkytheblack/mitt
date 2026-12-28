import type { Project, TrustState } from "../client/project.js";
import type { LineReader } from "./line-reader.js";
import { bold, dim, green, print, yellow } from "./terminal.js";

const KIND: Readonly<Record<string, string>> = {
  mcp: "MCP server",
  hooks: "hooks",
  settings: "permissions",
  lsp: "language server",
};

function itemLines(item: TrustState): string {
  const state = item.allowed ? green("allowed") : yellow("waiting for you");
  const detail = item.detail.split("\n").map((line) => `    ${dim(line)}`).join("\n");
  return `  ${bold(item.title)}  ${dim(KIND[item.kind] ?? item.kind)}  ${state}\n${detail}\n    ${dim(`from ${item.source}`)}`;
}

/** Everything in the project that waits for the person or was allowed, for `/trust`. */
export async function printTrust(project: Project): Promise<void> {
  const items = await project.trust();
  if (items.length === 0) {
    print(dim("nothing in this project runs programs or widens permissions\n"));
    return;
  }
  print(`${items.map(itemLines).join("\n")}\n`);
  if (items.some((item) => !item.allowed)) print(dim("/trust allow to allow the waiting ones\n"));
}

/**
 * A project's own MCP servers, hooks and language servers run programs on
 * this machine, and its mitt.json can widen what runs without asking:
 * none of it applies until the person allows it, here or on the web page.
 * Asked once when a session starts, for what a session in that place has, and
 * again with `/trust allow`. Without a terminal to ask at, it only says what
 * waits.
 */
export async function offerTrust(project: Project, input: LineReader | undefined, workplace: string = "project"): Promise<void> {
  const waiting = (await project.trust()).filter((item) => !item.allowed && !(item.onlyHere && workplace === "sandbox"));
  if (waiting.length === 0) return;
  if (!input || !process.stdin.isTTY) {
    print(dim(`${waiting.length} thing(s) in this project wait for you to allow them: /trust\n`));
    return;
  }
  print(`\n${yellow("This project asks for more than reading and editing its files:")}\n${waiting.map(itemLines).join("\n")}\n`);
  const answer = (await input.ask(`Allow ${waiting.length === 1 ? "it" : "them"} in this project? ${dim("[y/N]")} `))?.trim() ?? "";
  if (/^y(es)?$/i.test(answer)) {
    await project.allow(waiting.map((item) => item.key));
    print(green("allowed: they apply from your next message, until they change\n"));
  } else print(dim("not now: /trust allow when you want them\n"));
}
