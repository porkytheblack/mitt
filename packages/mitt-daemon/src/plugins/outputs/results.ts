import { randomBytes } from "node:crypto";
import { constants, createWriteStream } from "node:fs";
import { chmod, copyFile, lstat, readFile, rm, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Drafts } from "../../drafts.js";
import { InvalidRequestError, NotFoundError } from "../../errors.js";
import { InTurn } from "../../in-turn.js";
import { isKnownEnding, mediaTypeOf, readHead, sniffImage } from "../../media.js";
import { relativeName, sameName } from "../../names.js";
import type { DaemonEvent, ServedFile } from "../../plugin.js";
import type { Delivery } from "./delivery.js";
import { goesBy, meeting, misfit, type Asked, type Expectation, type ExpectationView } from "./expectations.js";
import { brief, type Kind, type Output } from "./output.js";
import { fileAt, layOut, pageAmong } from "./page.js";
import { nameOfPlace, spotOf, type Whereabouts } from "./place.js";
import { zipOf } from "./zip.js";

/** Something was handed over. Data: `{ threadId, output }`. */
export const DELIVERED = "outputs.delivered";
/** What a thread is asked for, or what of it is there, changed. Data: `{ threadId, expects }`. */
export const EXPECTED = "outputs.expected";

/** A value up to this size is told with its result. A larger one is read as a file. */
const INLINE_BYTES = 64 * 1024;
/** The largest value: it has to be read whole to be checked. */
const MAX_VALUE_BYTES = 16 * 1024 * 1024;

/** One time something was handed over: the copy that was kept of it, which never changes. */
interface Version {
  readonly version: number;
  readonly at: string;
  /** Where in the thread's order of things it came. */
  readonly order: number;
  readonly runId: string;
  readonly callUid?: string;
  readonly kind: Kind;
  readonly mediaType: string;
  readonly bytes: number;
  readonly size?: Output["size"];
  readonly entries?: number;
  /** A folder that is a web page: what it opens with. Its files are laid out beside the zip. */
  readonly page?: string;
  /** The copy, in the thread's folder. */
  readonly file: string;
}

interface Result extends Pick<Output, "id" | "name" | "title" | "note" | "meets" | "source"> {
  /** The path or address it came from: the same one handed over again is the same result. */
  readonly from?: string;
  /** Oldest first. */
  readonly versions: ReadonlyArray<Version>;
}

/**
 * What the daemon knows of a thread's results, in `index.json`. Things in it
 * are in an order, counted rather than timed: a clock can't tell two of them
 * within a millisecond apart, and can be set back.
 */
interface Index {
  readonly version: 1;
  /** The next place in the order. */
  readonly next: number;
  readonly expects: ReadonlyArray<Asked>;
  readonly results: ReadonlyArray<Result>;
}

const EMPTY: Index = { version: 1, next: 1, expects: [], results: [] };

export interface ResultList {
  /** Newest first, each at its latest version. */
  readonly outputs: ReadonlyArray<Output>;
  readonly expects: ReadonlyArray<ExpectationView>;
}

export interface Delivered {
  readonly output: Output;
  /** What is expected of the thread, as it stands with this. */
  readonly expects: ReadonlyArray<ExpectationView>;
  /** It could be any of these expected results, and nobody said which. */
  readonly unsure?: ReadonlyArray<string>;
}

/** It isn't what is expected under that name. Nothing of it was kept. */
export interface Refused {
  readonly refused: { readonly expected: string; readonly problem: string };
}

/**
 * What threads hand back, each in a folder of its own:
 *
 *   <home>/<thread id>/index.json          what there is, and what is expected
 *   <home>/<thread id>/<id>/<version>.glb  every version, as it was handed over
 *   <home>/<thread id>/<id>/<version>.page a web page's files, where the version is a folder with one
 *
 * A copy is in place before the index names it, and the index is replaced
 * whole, so a daemon that stops in between has lost nothing that was handed over.
 */
export class Results {
  private readonly changes = new InTurn();

  constructor(
    private readonly home: string,
    private readonly drafts: Drafts,
    private readonly emit: (event: DaemonEvent) => void,
  ) {}

  /** Where all that a thread handed over is. */
  folderOf(threadId: string): string {
    return join(this.home, threadId);
  }

  async list(threadId: string): Promise<ResultList> {
    const index = await this.read(threadId);
    const newest = [...index.results].sort((a, b) => latest(b).order - latest(a).order);
    return { outputs: await Promise.all(newest.map((result) => this.outputOf(threadId, result, true))), expects: views(index).map(shown) };
  }

  /**
   * Asks a thread for these instead of what it was asked for. One that was on
   * the list before keeps what it has; `anew` asks for every one again, as a
   * new message with the same wishes does.
   */
  async expect(threadId: string, expects: ReadonlyArray<Expectation>, { anew = false } = {}): Promise<ReadonlyArray<ExpectationView>> {
    return this.changes.run(threadId, async () => {
      const index = await this.read(threadId);
      const asked = expects.map((one): Asked => ({ ...one, since: (anew ? undefined : named(index.expects, one.name)?.since) ?? index.next }));
      const next: Index = { ...index, next: index.next + 1, expects: asked, results: await Promise.all(index.results.map((result) => this.stillMeets(threadId, result, asked))) };
      await this.write(threadId, next);
      this.tellExpected(threadId, index, next);
      return views(next).map(shown);
    });
  }

  /** Keeps what a run hands over, or says why it isn't what was asked for: then nothing of it is kept. */
  async deliver(delivery: Delivery, signal?: AbortSignal): Promise<Delivered | Refused> {
    const { threadId } = delivery;
    return this.changes.run(threadId, async () => {
      const index = await this.read(threadId);
      const expects = views(index);
      const goods = await goodsOf(delivery, expects);
      const name = nameOf(delivery, goods, index.results, expects);
      const before = index.results.find((result) => sameName(result.name, name));
      const candidate = { name, kind: goods.kind, value: goods.value, where: goods.where };
      const { expectation, unsure } = meeting(expects, candidate, { said: delivery.expected, before: before?.meets });
      const problem = expectation && misfit(expectation, candidate);
      if (problem) return { refused: { expected: expectation.name, problem } };

      const id = before?.id ?? randomBytes(6).toString("hex");
      const version = (before ? latest(before).version : 0) + 1;
      const file = `${id}/${version}${goods.kind === "file" ? /\.[A-Za-z0-9]{1,16}$/.exec(name)?.[0] ?? "" : ".json"}`;
      const target = join(this.home, threadId, file);
      const draft = await this.drafts.make((path) => goods.write(path, signal));
      const about = await describe(draft.path, name, goods);
      const { page, layOut: laid } = goods;
      const spread = page === undefined || !laid ? undefined : await this.drafts.make((path) => laid(path, signal)).catch(async (error: unknown) => {
        await draft.discard();
        throw error;
      });
      const pages = join(this.home, threadId, pagesOf(id, version));
      await draft.place(target);
      // One a daemon left there as it stopped was never told of.
      await rm(pages, { recursive: true, force: true });
      await spread?.place(pages);
      const result: Result = {
        id,
        name,
        ...both("title", delivery.title ?? before?.title),
        ...both("note", delivery.note),
        ...both("meets", expectation?.name),
        ...both("source", delivery.source),
        ...both("from", goods.from),
        versions: [...(before?.versions ?? []), { version, at: new Date().toISOString(), order: index.next, runId: delivery.runId, ...both("callUid", delivery.callUid), kind: goods.kind, ...about, ...both("page", page), file }],
      };
      const next: Index = { ...index, next: index.next + 1, results: [...index.results.filter((other) => other !== before), result] };
      try {
        await this.write(threadId, next);
      } catch (error) {
        await rm(target, { force: true });
        await rm(pages, { recursive: true, force: true });
        throw error;
      }

      const output = await this.outputOf(threadId, result);
      this.emit({ type: DELIVERED, runId: delivery.runId, conversationId: threadId, data: { threadId, output: brief(output) } });
      this.tellExpected(threadId, index, next, delivery.runId);
      return { output, expects: views(next).map(shown), ...(unsure ? { unsure } : {}) };
    });
  }

  /** A result's file: the latest, or the version asked for. */
  async file(threadId: string, id: string, version?: number): Promise<ServedFile> {
    const { result, kept } = await this.kept(threadId, id, version);
    return {
      path: join(this.home, threadId, kept.file),
      name: kept.kind !== "file" && !/\.json$/i.test(result.name) ? `${result.name}.json` : result.name,
      mediaType: kept.mediaType,
      lasting: version !== undefined,
    };
  }

  /** What a browser that shows a web page asks for: the page itself without a path, else one of the files it came with. */
  async page(threadId: string, id: string, path: string, version?: number): Promise<ServedFile> {
    const { result, kept } = await this.kept(threadId, id, version);
    if (kept.page === undefined) {
      if (kept.mediaType === "text/html" && path === "") return this.file(threadId, id, version);
      throw new NotFoundError(path ? `${result.name} came without ${JSON.stringify(path)}.` : `${result.name} is no web page.`);
    }
    const found = await fileAt(join(this.home, threadId, pagesOf(id, kept.version)), kept.page, path);
    return { ...found, mediaType: mediaTypeOf(found.name, await readHead(found.path)), lasting: version !== undefined };
  }

  private async kept(threadId: string, id: string, version?: number): Promise<{ readonly result: Result; readonly kept: Version }> {
    const result = (await this.read(threadId)).results.find((one) => one.id === id);
    if (!result) throw new NotFoundError(`This thread has no result ${id}.`);
    const kept = version === undefined ? latest(result) : result.versions.find((one) => one.version === version);
    if (!kept) throw new NotFoundError(`${result.name} has no version ${version}.`);
    return { result, kept };
  }

  private async outputOf(threadId: string, result: Result, history = false): Promise<Output> {
    const { id, name, title, note, meets, source, versions } = result;
    const { version, at, runId, callUid, kind, mediaType, bytes, size, entries, page } = latest(result);
    const written = kind !== "file" && bytes <= INLINE_BYTES ? await this.writtenIn(threadId, latest(result)) : undefined;
    return {
      id,
      name,
      kind,
      ...both("title", title),
      ...both("note", note),
      mediaType,
      bytes,
      ...both("size", size),
      ...both("entries", entries),
      ...both("page", page),
      ...(kind === "place" ? both("where", written as Whereabouts | undefined) : both("value", written)),
      version,
      ...(history ? { versions: versions.map((one) => ({ version: one.version, at: one.at, bytes: one.bytes, runId: one.runId })).reverse() } : {}),
      at,
      runId,
      ...both("callUid", callUid),
      ...both("meets", meets),
      ...both("source", source),
    };
  }

  /** What a version that isn't a file says: its value, or where it is. */
  private async writtenIn(threadId: string, { file }: Version): Promise<unknown> {
    const text = await readFile(join(this.home, threadId, file), "utf8").catch(() => undefined);
    return text === undefined ? undefined : JSON.parse(text);
  }

  /** A result under the new list: what it was handed over as holds while it is still that. */
  private async stillMeets(threadId: string, result: Result, asked: ReadonlyArray<Asked>): Promise<Result> {
    const expectation = result.meets === undefined ? undefined : named(asked, result.meets);
    if (!expectation) return result;
    const { kind } = latest(result);
    const written = kind === "file" ? undefined : await this.writtenIn(threadId, latest(result));
    const is = kind === "place" ? { where: written as Whereabouts | undefined } : { value: written };
    return misfit(expectation, { name: result.name, kind, ...is }) ? { ...result, meets: undefined } : { ...result, meets: expectation.name };
  }

  private tellExpected(threadId: string, before: Index, after: Index, runId?: string): void {
    const expects = views(after).map(shown);
    if (JSON.stringify(expects) === JSON.stringify(views(before).map(shown))) return;
    this.emit({ type: EXPECTED, ...both("runId", runId), conversationId: threadId, data: { threadId, expects } });
  }

  private async read(threadId: string): Promise<Index> {
    const file = this.indexOf(threadId);
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return EMPTY;
      throw error;
    }
    const index = readIndex(text);
    // Starting afresh over one that can't be read would lose what it names.
    if (!index) throw new Error(`${file} isn't a list of results this version can read.`);
    return index;
  }

  private async write(threadId: string, index: Index): Promise<void> {
    const draft = await this.drafts.make((path) => writeFile(path, `${JSON.stringify(index, null, 1)}\n`, { mode: 0o600 }));
    await draft.place(this.indexOf(threadId));
  }

  private indexOf(threadId: string): string {
    return join(this.home, threadId, "index.json");
  }
}

function readIndex(text: string): Index | undefined {
  try {
    const index = JSON.parse(text) as Partial<Index>;
    return index.version === 1 && typeof index.next === "number" && Array.isArray(index.expects) && Array.isArray(index.results) ? (index as Index) : undefined;
  } catch {
    return undefined;
  }
}

/** Where a version that is a web page is laid out, in the thread's folder. */
const pagesOf = (id: string, version: number): string => `${id}/${version}.page`;
const latest = ({ versions }: Result): Version => versions.at(-1)!;
const named = <T extends { readonly name: string }>(list: ReadonlyArray<T>, name: string): T | undefined => list.find((one) => sameName(one.name, name));
/** `{ [key]: value }`, or nothing without a value: what isn't known isn't mentioned. */
const both = <K extends string, V>(key: K, value: V | undefined): { readonly [P in K]?: V } => (value === undefined ? {} : ({ [key]: value } as { [P in K]: V }));

/** What is expected, with how much of it is there: only what was handed over since it was asked for counts. */
function views({ expects, results }: Index): Array<ExpectationView & Asked> {
  return expects.map((one) => {
    const have = results.filter((result) => result.meets !== undefined && sameName(result.meets, one.name) && latest(result).order >= one.since).length;
    return { ...one, met: have >= (one.atLeast ?? 1), have };
  });
}

/** What is expected as clients see it: where in the order it was asked is the plugin's own business. */
function shown(view: ExpectationView & Asked): ExpectationView {
  return Object.fromEntries(Object.entries(view).filter(([key]) => key !== "since")) as unknown as ExpectationView;
}

// ── What is handed over ──────────────────────────────────────────────────────

interface Goods {
  readonly kind: Kind;
  /** A JSON result's. */
  readonly value?: unknown;
  /** Of something that is somewhere. */
  readonly where?: Whereabouts;
  /** The path it is from, for something that is on disk; the first of its places, for something that is somewhere. */
  readonly from?: string;
  /** What its name should end in, so it opens as what it is wherever it is saved. */
  readonly ending: string;
  readonly entries?: number;
  /** A folder that is a web page: what it opens with, and how its files are laid out. */
  readonly page?: string;
  layOut?(folder: string, signal?: AbortSignal): Promise<void>;
  write(path: string, signal?: AbortSignal): Promise<void>;
}

async function goodsOf(delivery: Delivery, expects: ReadonlyArray<Asked>): Promise<Goods> {
  const { file, files, folder, text, where } = delivery;
  if (where) return { kind: "place", where, from: spotOf(where.places[0]!), ending: "", write: (path) => writeFile(path, JSON.stringify(where, null, 2), { mode: 0o600 }) };
  if (files) {
    return {
      kind: "file",
      from: folder,
      ending: ".zip",
      entries: files.length,
      ...both("page", pageAmong(files)),
      layOut: (into, signal) => layOut(files, into, signal),
      write: (path, signal) => pipeline(zipOf(files, signal), createWriteStream(path, { mode: 0o600 })),
    };
  }
  if (file !== undefined) {
    const found = await lstat(file).catch(() => undefined);
    if (!found) throw new InvalidRequestError(`${delivery.source ?? file} isn't there.`);
    if (!found.isFile()) throw new InvalidRequestError(`${delivery.source ?? file} isn't a file.`);
    if (isExpectedAsJson(delivery, expects)) {
      if (found.size > MAX_VALUE_BYTES) throw tooLarge();
      return json(parse(await readFile(file, "utf8"), delivery.source ?? file), file);
    }
    return {
      kind: "file",
      from: file,
      ending: extname(file),
      async write(path) {
        // A clone where the disk can make one, which takes no room until either changes.
        await copyFile(file, path, constants.COPYFILE_FICLONE);
        await chmod(path, 0o600);
      },
    };
  }
  if (text !== undefined) {
    if (isExpectedAsJson(delivery, expects)) return json(parse(text, delivery.name ?? "The text"));
    return { kind: "file", ending: ".txt", write: (path) => writeFile(path, text, { mode: 0o600 }) };
  }
  return json(delivery.value);
}

/** A `.json` file for something expected as JSON is its value, written down. */
function isExpectedAsJson({ expected, name, file }: Delivery, expects: ReadonlyArray<Asked>): boolean {
  if (expected !== undefined) return named(expects, expected)?.kind === "json";
  const called = name ?? file ?? "";
  return /\.json$/i.test(called) && expects.some((one) => one.kind === "json" && goesBy(called, one.name));
}

function json(value: unknown, from?: string): Goods {
  const written = JSON.stringify(value, null, 2);
  if (Buffer.byteLength(written) > MAX_VALUE_BYTES) throw tooLarge();
  return { kind: "json", value, ...both("from", from), ending: "", write: (path) => writeFile(path, written, { mode: 0o600 }) };
}

function parse(text: string, name: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new InvalidRequestError(`${name} isn't JSON: ${(error as Error).message}`);
  }
}

const tooLarge = () => new InvalidRequestError(`A JSON value may be at most ${MAX_VALUE_BYTES / 1024 / 1024} MB. Hand it over as a file.`);

/** What the result is called: what was said, else what is expected, else the file's own name. */
function nameOf({ name, expected, source }: Delivery, { kind, from, ending, entries, where }: Goods, results: ReadonlyArray<Result>, expects: ReadonlyArray<ExpectationView & Asked>): string {
  if (where) {
    if (name !== undefined) return relativeName(name);
    // The same place again is what it was; then it is what is still wanted, if that is one thing.
    const known = named(expects, expected ?? "") ?? results.find((result) => result.from === from && latest(result).kind === kind);
    const wanted = expects.filter((one) => !one.met && !misfit(one, { name: "", kind, where }));
    return known?.name ?? (wanted.length === 1 ? wanted[0]!.name : relativeName(nameOfPlace(where.places[0]!)));
  }
  if (kind === "json") {
    const wanted = expects.filter((one) => one.kind === "json");
    const given = name ?? named(wanted, expected ?? "")?.name ?? (from ? wanted.find((one) => goesBy(from, one.name))?.name : undefined) ?? (wanted.length === 1 ? wanted[0]!.name : undefined);
    if (given === undefined) throw new InvalidRequestError("Give the value a name.");
    return relativeName(given.replace(/(?!^)\.json$/i, ""));
  }
  if (name !== undefined) {
    const given = relativeName(name);
    const own = extname(given);
    // A folder is a zip whatever it is called. A file keeps the ending it was given, when that is one.
    const keeps = entries === undefined && (isKnownEnding(own) || (own !== "" && !isKnownEnding(ending)));
    return keeps ? given : ended(given, ending);
  }
  if (from === undefined) throw new InvalidRequestError("Give the text a name, with its ending, such as plan.md.");
  return nameFrom(source ?? from, ending, (candidate) => {
    const holder = named(results, candidate);
    return !holder || holder.from === from;
  });
}

const ended = (name: string, ending: string): string => (name.toLowerCase().endsWith(ending.toLowerCase()) ? name : `${name}${ending}`);

/** The shortest end of a path nothing else goes by: `index.html`, or `docs/index.html` beside another. */
function nameFrom(path: string, ending: string, free: (name: string) => boolean): string {
  const parts = path.split("/").filter(Boolean);
  for (let taken = 1; taken <= parts.length; taken++) {
    const name = ended(relativeName(parts.slice(-taken).join("/")), ending);
    if (free(name)) return name;
  }
  throw new InvalidRequestError(`Something else is already called ${parts.at(-1) ?? path}: give this a name.`);
}

/** What a copy is, looked at rather than believed. */
async function describe(path: string, name: string, { kind, entries }: Goods): Promise<Pick<Version, "mediaType" | "bytes" | "size" | "entries">> {
  const { size: bytes } = await stat(path);
  if (kind !== "file") return { mediaType: "application/json", bytes };
  if (entries !== undefined) return { mediaType: "application/zip", bytes, entries };
  const head = await readHead(path);
  const { width, height } = sniffImage(head) ?? {};
  return { mediaType: mediaTypeOf(name, head), bytes, ...(width && height ? { size: { width, height } } : {}) };
}
