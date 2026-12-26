import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { packageDir } from "./paths.js";

/** This Mitt's version. */
export async function mittVersion(): Promise<string> {
  return (JSON.parse(await readFile(join(packageDir, "package.json"), "utf8")) as { version: string }).version;
}
