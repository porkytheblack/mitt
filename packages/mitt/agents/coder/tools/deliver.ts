import { extname } from "node:path";
import type { GloveFoldArgs } from "glove-core";
import { mediaTypeOf } from "mitt-daemon";
import { brief, type Delivered, type Delivery } from "mitt-daemon/plugins/outputs";
import { z } from "zod";
import { folderFiles } from "../../../src/project/folder-files.js";
import { neededBy } from "../../../src/project/page-needs.js";
import type { Places } from "../../../src/project/places.js";
import type { RunResults } from "../results.js";
import { fail, guarded, ok } from "../../../src/tools/result.js";

interface DeliverInput {
  readonly path?: string;
  readonly value?: unknown;
  readonly name?: string;
  readonly title?: string;
  readonly note?: string;
  readonly expected?: string;
}

/** What is handed over, as the daemon takes it, and what of a folder stayed behind. */
interface Goods {
  readonly what: Pick<Delivery, "file" | "files" | "folder" | "text" | "value" | "source">;
  readonly left?: ReadonlyArray<string>;
}

/** Something that can't be handed over, in words for the model. */
class NotDeliverable extends Error {}

/** The most files that are named in one answer. */
const NAMED = 12;

/**
 * Hands something over: a file, a folder or a JSON value, which the daemon
 * keeps for whoever asked for the work. It never asks, since it changes
 * nothing; so nothing leaves by it that reading would have asked about.
 */
export function deliverTool(places: Places, results: RunResults): GloveFoldArgs<DeliverInput> {
  return {
    name: "deliver",
    description:
      "Hand something over to whoever asked for this work: a file, a folder or a JSON value. A copy is kept as it is now, so after you change it, deliver it again: the same name becomes its next version. This is for what they are to have, ready to use: a document, a picture, a model, data. A web page goes as the folder with its index.html and all it uses, and nothing else: they see the page and open it with one click. Any other folder goes as a zip. What it was made from isn't delivered unless they asked for that, nor is code you change in the project: it is already there.",
    inputSchema: z.object({
      path: z.string().optional().describe("The file or folder: relative to the project root, or the absolute path of one in the scratch folder or one you were handed"),
      value: z.unknown().optional().describe("Instead of a path: the JSON value itself, not a string of JSON. With a name such as plan.md, a string is that file's text"),
      name: z.string().optional().describe("What to call it, when its file's name won't do"),
      title: z.string().optional().describe("What it is, in a few words, for the user"),
      note: z.string().optional().describe("One line the user should know about it, if there is one"),
      expected: z.string().optional().describe("Which of the expected results it is, by name"),
    }),
    async do(input, _display, _glove, signal, _selection, call) {
      return guarded(async () => {
        const { what, left = [] } = await goodsOf(input, places);
        const said = { name: words(input.name), title: words(input.title), note: words(input.note), expected: words(input.expected), callUid: call?.uid };
        const answer = await results.deliver({ ...what, ...given(said) }, signal);
        if ("refused" in answer) return fail(`This isn't what "${answer.refused.expected}" should be: ${answer.refused.problem}. Nothing was kept.`);
        return ok({ note: noteOf(answer, left), output: brief(answer.output) });
      });
    },
  };
}

const words = (text: string | undefined): string | undefined => text?.trim() || undefined;
const given = <T extends object>(fields: T): Partial<T> => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;

async function goodsOf({ path, value, name }: DeliverInput, places: Places): Promise<Goods> {
  const at = words(path);
  // Some models fill in everything they are offered: an empty value beside a path is none.
  if (at !== undefined && value !== undefined && value !== null && value !== "") throw new NotDeliverable("Give a path or a value, not both.");
  if (at !== undefined) return onDisk(at, places);
  if (value === undefined) throw new NotDeliverable("Say what to hand over: the path of a file or folder, or a value.");
  return { what: written(value, words(name)) };
}

async function onDisk(path: string, places: Places): Promise<Goods> {
  const { files } = places.ws;
  const target = await places.resolve(path);
  if (places.isSecret(path)) throw new NotDeliverable(`${path} may hold credentials, so it isn't handed over. Tell the user what you would have given them.`);
  const info = await files.stat(target).catch(() => undefined);
  if (!info) throw new NotDeliverable(`${path} isn't there.`);
  // Where it really is: the daemon takes no links.
  const real = await files.realpath(target);
  const shown = places.display(target);
  const source = shown === "." ? {} : { source: shown };
  if (info.isFile()) {
    const needs = await neededBy(files, real);
    if (needs.length) throw new NotDeliverable(`${path} uses ${namesOf(needs)} beside it, and would arrive without. Hand over the folder that holds them all instead: they get it as one page that works. If that folder holds more than the page, copy what the page uses into a folder of its own first${places.ws.sandboxed ? "" : ", in the scratch folder say"}.`);
    return { what: { file: real, ...source } };
  }
  if (!info.isDirectory()) throw new NotDeliverable(`${path} is neither a file nor a folder.`);
  const { files: held, left } = await folderFiles(places, real);
  if (held.length === 0) throw new NotDeliverable(`There is nothing in ${path} to hand over${left.length ? `, but for ${left.join(", ")}` : ""}.`);
  return { what: { files: held, folder: real, ...source }, left };
}

/** A value as it was meant: a named file's text, or JSON, also when the model wrote that down as a string. */
function written(value: unknown, name = ""): Pick<Delivery, "text" | "value"> {
  if (typeof value !== "string") return { value };
  const ending = /^\.[a-z][a-z0-9]{0,15}$/i.exec(extname(name))?.[0];
  if (ending && !/^\.json$/i.test(ending)) {
    const type = mediaTypeOf(name, Buffer.from(value.slice(0, 1_000)));
    if (!isText(type)) throw new NotDeliverable(`A ${ending} file isn't text: write the file itself, to the scratch folder say, and give its path.`);
    return { text: value };
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return { value: typeof parsed === "object" && parsed !== null ? parsed : value };
  } catch {
    return { value };
  }
}

/** Media types whose files are text all through. */
const isText = (type: string): boolean => /^text\/|[/+](json|xml|yaml|javascript)$|^model\/(obj|mtl|step|stl|ply|vnd\.usda)$|^application\/rtf$/.test(type);

const namesOf = (names: ReadonlyArray<string>): string => `${names.slice(0, NAMED).join(", ")}${names.length > NAMED ? `, and ${names.length - NAMED} more` : ""}`;

function noteOf({ output, expects, unsure }: Delivered, left: ReadonlyArray<string>): string {
  const { name, version, meets } = output;
  const open = expects.filter((one) => !one.met && one.required !== false).map((one) => `"${one.name}"`);
  return [
    `Handed over ${name}${version > 1 ? `, now version ${version}` : ""}${meets === undefined ? "" : `, as "${meets}"`}.`,
    left.length ? `Left out of it: ${namesOf(left)}.` : undefined,
    output.page ? "They see it as the page it is, and can open it." : undefined,
    unsure ? `It could be any of ${unsure.map((one) => `"${one}"`).join(", ")}: if it is one of them, deliver it again and say which with expected.` : undefined,
    open.length ? `Still expected: ${open.join(", ")}.` : undefined,
  ].filter(Boolean).join(" ");
}
