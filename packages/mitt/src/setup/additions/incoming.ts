import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PROVENANCE_FILE, ProvenanceDocument, type Provenance } from "../../project/plugins/provenance.js";
import { mittHome } from "../../state/paths.js";
import { pageOf, titleOf } from "./given.js";
import type { Found } from "./repository.js";
import { markOf, oidsIn, writeOut, type LeftOut, type Tree } from "./tree.js";
import type { SourceView } from "../types.js";

/** Gives `work` an empty place to put files together in, where nothing is read from, and clears it afterwards. */
export async function incoming<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const folder = join(mittHome(), "incoming", randomUUID());
  await mkdir(folder, { recursive: true, mode: 0o700 });
  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** What there is to remember of a folder that is brought, but for what only its files say. */
export type Memory = Pick<Provenance, "from" | "marketplace">;

/** Writes a folder of a tree out, with where it came from beside its files. */
export async function bring(tree: Tree, folder: string, to: string, memory: Memory | undefined): Promise<LeftOut[]> {
  const leftOut = await writeOut(tree, folder, to);
  if (memory) {
    const provenance: Provenance = { ...memory, files: markOf(await oidsIn(to)), addedAt: new Date().toISOString() };
    await writeFile(join(to, PROVENANCE_FILE), `${JSON.stringify(ProvenanceDocument.stamp(provenance), null, 2)}\n`, { flag: "wx" });
  }
  return leftOut;
}

/** Where something came from, as clients are told. */
export function sourceView({ repository, path, ref, commit }: Found, marketplace?: string): SourceView {
  const page = pageOf({ repository, commit, path });
  return { title: titleOf(repository), repository, path, ...(ref ? { ref } : {}), commit, ...(page ? { page } : {}), ...(marketplace ? { marketplace } : {}) };
}

/** The same of what is here already. */
export const sourceOf = ({ from, marketplace }: Memory): SourceView => sourceView(from, marketplace?.name);
