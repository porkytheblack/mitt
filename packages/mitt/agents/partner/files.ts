import { stat } from "node:fs/promises";
import { basename, dirname, relative, resolve } from "node:path";
import { counted, type ThreadState } from "mitt-daemon/client";
import { brief, type Delivered, type Output, type ResultList } from "mitt-daemon/plugins/outputs";
import { quoted } from "../../src/mcp/say.js";
import { folderFiles } from "../../src/project/folder-files.js";
import { neededBy } from "../../src/project/page-needs.js";
import { expandHome, inside, realOfNearest } from "../../src/project/paths.js";
import { isSecretPath } from "../../src/project/permissions.js";
import { Places } from "../../src/project/places.js";
import { Workspace } from "../../src/project/workspace.js";
import type { PartnerContext } from "./run-context.js";

/*
 * What a session made, on its way to the person: a message of this agent's
 * names it, and the person gets the thing itself.
 */

/** What of a session's goes with a message: its results, by name, and files and folders it only left in its own, by path. */
export async function filesOf(session: ThreadState, names: ReadonlyArray<string>, { daemon }: Pick<PartnerContext, "daemon">, runId: string): Promise<Output[]> {
  const { outputs } = await daemon.call<ResultList>("outputs.list", { threadId: session.threadId });
  const found: Output[] = [];
  for (const name of new Set(names)) found.push(sent(resultCalled(name, outputs) ?? (await handOver(name, session, outputs, daemon, runId))));
  return found;
}

/** What is the agent's own to give: what it made, and what the person or another agent handed it. They are kept with the conversation. */
export async function ownFiles(paths: ReadonlyArray<string>, { daemon, setting }: Pick<PartnerContext, "daemon" | "setting">, runId: string, conversationId: string): Promise<Output[]> {
  const found: Output[] = [];
  for (const path of new Set(paths)) {
    const file = setting.folders.file(path);
    if (typeof file === "string" || !("path" in file)) throw new Error(`${quoted(path)} is no file.`);
    if (!(await stat(file.path).catch(() => undefined))?.isFile()) throw new Error(`there is no file at ${quoted(path)}. What a session made goes with that session's id in session`);
    found.push(sent((await daemon.call<Delivered>("outputs.deliver", { threadId: conversationId, runId, file: file.path })).output));
  }
  return found;
}

/** As the message keeps it: that version, whatever comes after it. */
const sent = (output: Output): Output => ({ ...brief(output), versions: undefined });

/** By its name or id, else by what else it may be called: its title, its name without the folder, or a folder's own name, which is kept as a zip. */
function resultCalled(called: string, outputs: ReadonlyArray<Output>): Output | undefined {
  const wanted = called.toLowerCase();
  return outputs.find(({ name, id }) => name === called || id === called) ?? outputs.find(({ name, title, entries }) => [name, title, basename(name), ...(entries ? [basename(name, ".zip")] : [])].some((one) => one?.toLowerCase() === wanted));
}

/** What is in the session's folder becomes one of its results, so the person gets it as it is now. */
async function handOver(path: string, { threadId, root, machine }: ThreadState, outputs: ReadonlyArray<Output>, daemon: PartnerContext["daemon"], runId: string): Promise<Output> {
  if (machine) throw new Error(`${missing(path, outputs)} Its folder is in a sandbox: ask it with mitt_send to hand the file over.`);
  const folder = realOfNearest(root);
  const file = realOfNearest(resolve(folder, expandHome(path)));
  if (!inside(file, folder)) throw new Error(`${missing(path, outputs)} Of files, only those in its folder can be sent: ${root}.`);
  const source = relative(folder, file) || ".";
  if (isSecretPath(resolve(folder, expandHome(path))) || isSecretPath(file)) throw new Error(`${quoted(path)} isn't sent: it may hold credentials.`);
  const info = await stat(file).catch(() => undefined);
  if (!info) throw new Error(`${missing(path, outputs)} Nor is there such a file in ${root}.`);
  const deliver = async (what: object) => (await daemon.call<Delivered>("outputs.deliver", { threadId, runId, ...what })).output;
  const places = new Places(await Workspace.open(folder));
  if (info.isDirectory()) {
    const { files } = await folderFiles(places, file);
    if (files.length === 0) throw new Error(`There is nothing in ${quoted(path)} to send.`);
    return deliver({ files, folder: file, ...(source === "." ? {} : { source }) });
  }
  if (!info.isFile()) throw new Error(`${quoted(path)} is neither a file nor a folder.`);
  const needs = await neededBy(places.ws.files, file);
  if (needs.length) throw new Error(`${quoted(path)} is a web page that uses ${needs.slice(0, 5).map((name) => quoted(name)).join(", ")} beside it. Name its folder instead, ${quoted(dirname(source))}: that goes as one page that works. If the folder holds more than the page, ask the session with mitt_send to hand over the page as a folder of its own.`);
  return deliver({ file, source });
}

const missing = (name: string, outputs: ReadonlyArray<Output>): string => {
  const there = outputs.slice(0, 20).map((output) => quoted(output.name)).join(", ");
  return `That session handed over nothing called ${quoted(name)}. ${outputs.length ? `It has handed over ${counted(outputs.length, "result")}: ${there}.` : "It has handed over nothing yet."}`;
};
