import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { daemonPaths, findExecutable, isAlive, readInfo } from "mitt-daemon/client";
import { shellQuote } from "../project/shell-parse.js";
import { daemonHome, packageDir } from "./paths.js";

/*
 * This computer's Mitt, as others are told of it: what to type to run it,
 * and where its daemon can be reached.
 */

/**
 * The words that run this Mitt's command line here, for a person to paste
 * in a terminal or in another agent's settings: `mitt` when that is what a
 * shell would find, else the program itself. Nothing is started to find out.
 */
export async function mittCommand(searchPath?: string): Promise<string[]> {
  const own = join(packageDir, "bin", "mitt.mjs");
  const found = await findExecutable("mitt", searchPath);
  const same = found !== undefined && (await realpath(found)) === (await realpath(own));
  return same ? ["mitt"] : [process.execPath, own];
}

/** The same with what to run, as one line for a person to type. */
export async function mittLine(...words: string[]): Promise<string> {
  return [...(await mittCommand()), ...words].map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : shellQuote(word))).join(" ");
}

export interface Listening {
  readonly host?: string;
  readonly port?: number;
}

/** Where this computer's daemon listens; nothing while none runs. */
export async function listening(): Promise<Listening> {
  const info = await readInfo(daemonPaths(daemonHome()));
  if (!info || !isAlive(info.pid) || !URL.canParse(info.url)) return {};
  const { hostname, port } = new URL(info.url);
  return { host: hostname.replace(/^\[|\]$/g, ""), port: Number(port) };
}
