import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Versioned } from "mitt-daemon";
import { z } from "zod";
import { parseJson } from "../json.js";

/**
 * The file that says where a skill or a plugin was brought from, in its own
 * folder: it goes wherever the folder does, to another project, another
 * computer or `removed/`.
 */
export const PROVENANCE_FILE = ".mitt-source.json";

/** A folder in a repository, at one commit. */
const Place = z.object({
  /** What git fetches it from. */
  repository: z.string(),
  /** The folder in it, with `/` between its parts; empty for the top. */
  path: z.string(),
  /** The branch or tag it follows. Without one, whichever branch the repository names. */
  ref: z.string().optional(),
  commit: z.string(),
});
export type Place = z.output<typeof Place>;

const Provenance = z.object({
  from: Place.extend({
    /** What git calls the folder's contents: another commit with the same has nothing new in it. */
    tree: z.string(),
  }),
  /** Set for a plugin that a marketplace lists: where that is, and what it says of the plugin. */
  marketplace: Place.extend({ name: z.string(), plugin: z.string(), entry: z.record(z.string(), z.unknown()) }).optional(),
  /** A hash of its files as they were brought, to tell whether someone changed them since. */
  files: z.string(),
  addedAt: z.string(),
});
export type Provenance = z.output<typeof Provenance>;

export const ProvenanceDocument = Versioned.of<Provenance>({
  name: "Where it came from",
  first: { version: 1, note: "the first format", schema: Provenance },
  describe: (error) => (error instanceof z.ZodError ? z.prettifyError(error) : String(error)),
});

/** Where a folder was brought from; undefined for one that wasn't. One that can't be read is a problem. */
export async function readProvenance(folder: string, problems: string[] = []): Promise<Provenance | undefined> {
  const file = join(folder, PROVENANCE_FILE);
  const text = await readFile(file, "utf8").catch(() => undefined);
  if (text === undefined) return undefined;
  try {
    return ProvenanceDocument.read(parseJson(text, file), file).value;
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
    return undefined;
  }
}
