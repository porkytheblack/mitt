import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { InvalidRequestError, NotFoundError, type AppCall, type ProjectInstance } from "mitt-daemon";
import type { Output, ResultList, Whereabouts } from "mitt-daemon/plugins/outputs";
import type { Upload } from "mitt-daemon/plugins/uploads";
import { attachment, handedOver } from "../beside.js";
import { inside } from "../project/paths.js";
import { PARTNER } from "../protocol.js";
import { resultCalled, type FromResult } from "./from.js";

/*
 * Work that goes on in another session than the one it was begun in. What the
 * first handed over goes with it: files as copies, and where something is as
 * a block in the message, which says whose it is.
 */

type SessionName = { readonly id: string; readonly title?: string };

/** A result of some session, at the version that is meant. */
export interface FoundResult {
  readonly session: SessionName;
  readonly output: Output;
}

/** Where work goes on: the project something that was handed over is in. */
export interface GoesOnIn extends Pick<ProjectInstance, "id" | "name" | "root"> {
  /** In the folder itself: it was made for such work, or git has nothing there that a copy could start from. */
  readonly inPlace?: true;
}

export interface FoundResults {
  readonly results: ReadonlyArray<FoundResult>;
  readonly project?: GoesOnIn;
}

const nameOf = ({ id, title }: { readonly id: string; readonly title?: string }): SessionName => ({ id, ...(title ? { title } : {}) });

/** A session, or a conversation with the person's own agent, which hands over what it made itself and is in no project. */
async function threadOf(call: AppCall, id: string): Promise<{ readonly thread: SessionName; readonly instance?: ProjectInstance }> {
  try {
    return await call.find(id);
  } catch (error) {
    const own = error instanceof NotFoundError ? (await call.standing.get(PARTNER)).threads.find((thread) => thread.id === id) : undefined;
    if (!own) throw error;
    return { thread: own };
  }
}

async function find(call: AppCall, { session, result, version }: FromResult): Promise<FoundResult & { readonly instance?: ProjectInstance }> {
  const { instance, thread } = await threadOf(call, session);
  const { outputs } = await call.plugin<ResultList>("outputs.list", { threadId: thread.id });
  const output = resultCalled(result, outputs);
  if (!output) throw new InvalidRequestError(`That session handed over nothing called ${JSON.stringify(result)}. ${outputs.length ? `There is ${outputs.slice(0, 20).map(({ name }) => JSON.stringify(name)).join(", ")}.` : "It has handed over nothing yet."}`);
  const { versions = [], ...latest } = output;
  const found = { session: nameOf(thread), ...(instance ? { instance } : {}) };
  if (version === undefined || version === output.version) return { ...found, output: latest };
  const then = versions.find((one) => one.version === version);
  if (!then) throw new InvalidRequestError(`${JSON.stringify(output.name)} has no version ${version}.`);
  const { path } = await call.file("outputs.file", { threadId: thread.id, id: output.id, version: String(version) });
  const where = output.kind === "place" ? { where: JSON.parse(await readFile(path, "utf8")) as Whereabouts } : {};
  return { ...found, output: { ...latest, ...then, value: undefined, ...where } };
}

/** What results are, and the project a session that goes on from them belongs in, if they say. */
export async function findResults(call: AppCall, from: ReadonlyArray<FromResult>): Promise<FoundResults> {
  const found = await Promise.all(from.map((one) => find(call, one)));
  const project = await goesOnIn(call, found);
  return { results: found.map(({ session, output }) => ({ session, output })), ...(project ? { project } : {}) };
}

/**
 * The project of something that is somewhere: the one its folder is in, else
 * the one it was made in. Only one that Mitt knows, for a result is a
 * session's word, and opens no folder.
 */
async function goesOnIn(call: AppCall, found: ReadonlyArray<{ readonly instance?: ProjectInstance; readonly output: Output }>): Promise<GoesOnIn | undefined> {
  const placed = found.filter(({ output }) => output.where);
  if (placed.length === 0) return undefined;
  const folders = placed.flatMap(({ output }) => output.where!.places.flatMap(({ folder, commit }) => (folder === undefined ? [] : [{ folder, commit }])));
  const deepestFirst = [...(await call.instances())].sort((a, b) => b.root.length - a.root.length);
  const named = folders.flatMap(({ folder }) => deepestFirst.find(({ root }) => inside(folder, root)) ?? []);
  for (const { id, name, root, made } of [...named, ...placed.flatMap(({ instance }) => instance ?? [])]) {
    if (!(await isFolder(root))) continue;
    const there = folders.filter(({ folder }) => inside(folder, root));
    const inPlace = made || (there.length > 0 && there.every(({ commit }) => commit === undefined));
    return { id, name, root, ...(inPlace ? { inPlace: true } : {}) };
  }
  return undefined;
}

const isFolder = (path: string): Promise<boolean> => stat(path).then((there) => there.isDirectory(), () => false);

/** Gives a session results of others, and answers with what goes beside the words of the message that tells it of them. */
export async function handOn(call: AppCall, threadId: string, from: ReadonlyArray<FromResult>): Promise<string[]> {
  const [{ instance }, found] = await Promise.all([call.find(threadId), Promise.all(from.map((one) => find(call, one)))]);
  const beside: string[] = [];
  for (const { session, output } of found) {
    if (output.where) {
      beside.push(handedOver({ session, output: { ...output, where: output.where } }, instance.root));
      continue;
    }
    const { path, name } = await call.file("outputs.file", { threadId: session.id, id: output.id, version: String(output.version) });
    beside.push(attachment(await call.upload<Upload>("uploads.put", { threadId, name: basename(name) }, createReadStream(path))));
  }
  return beside;
}

/** How many of a project's sessions are looked in, and how many results are told. */
const MOST_SESSIONS = 50;
const MOST_RESULTS = 40;

/** What the project's other sessions handed over, the latest first. */
export async function earlierResults(call: AppCall, threadId: string): Promise<FoundResult[]> {
  const { instance } = await call.find(threadId);
  const others = (await call.threads(instance.id)).filter(({ id }) => id !== threadId).slice(0, MOST_SESSIONS);
  const each = await Promise.all(
    others.map(async (thread) => (await call.plugin<ResultList>("outputs.list", { threadId: thread.id })).outputs.map((output): FoundResult => ({ session: nameOf(thread), output: { ...output, value: undefined, versions: undefined } }))),
  );
  return each.flat().sort((a, b) => b.output.at.localeCompare(a.output.at)).slice(0, MOST_RESULTS);
}
