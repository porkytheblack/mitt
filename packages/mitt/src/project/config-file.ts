import { chmod, copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { InvalidRequestError } from "mitt-daemon";
import { z } from "zod";
import { ConfigDocument, MittConfig, globalConfigPath } from "./config.js";
import { parseJson } from "./json.js";

/** Changes made one after another, so two clients' changes don't race in this process. */
let writing: Promise<unknown> = Promise.resolve();

/**
 * Changes the person's config, ~/.config/mitt/config.json: `edit` changes
 * the config it is handed, as written, and may refuse by throwing. Fields it
 * doesn't touch stay, and a result that isn't a valid config is refused with
 * the file as it was. The file is readable only by the person. Answers the
 * config as it now is.
 */
export function editUserConfig(edit: (config: MittConfig) => void): Promise<MittConfig> {
  const run = writing.then(() => rewrite(edit));
  writing = run.catch(() => undefined);
  return run;
}

async function rewrite(edit: (config: MittConfig) => void): Promise<MittConfig> {
  const file = globalConfigPath();
  const { config, upgradedFrom } = await readForChange(file);
  edit(config);
  const checked = MittConfig.safeParse(config);
  if (!checked.success) throw new InvalidRequestError(`That change would make ${file} an invalid config:\n${z.prettifyError(checked.error)}`);
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  // The file as it was, beside it and as private: it holds keys.
  if (upgradedFrom !== undefined) await copyFile(file, `${file}.v${upgradedFrom}.bak`).then(() => chmod(`${file}.v${upgradedFrom}.bak`, 0o600));
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(ConfigDocument.stamp(config), null, 2)}\n`, { mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, file);
  return checked.data;
}

/** The config to change, and the version its file was in when that is older than the one Mitt writes. */
async function readForChange(file: string): Promise<{ config: MittConfig; upgradedFrom?: number }> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { config: {} };
    throw error;
  }
  let document: unknown;
  try {
    document = parseJson(text, file);
  } catch (error) {
    throw new InvalidRequestError(`Mitt can't change a config it can't read. ${error instanceof Error ? error.message : String(error)}`);
  }
  // An older config is changed in the latest format; a newer one is refused, not rewritten.
  const read = ConfigDocument.read(document, file);
  return { config: structuredClone(read.value), ...(read.migrated ? { upgradedFrom: read.from } : {}) };
}
