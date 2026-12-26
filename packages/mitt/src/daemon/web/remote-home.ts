import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { replacePrivate } from "mitt-daemon";
import type { Address } from "../../client/link.js";

/*
 * A page's server finds its daemon by the two files a daemon keeps in its
 * home: where it is, and its token. For another computer's daemon they are
 * in a folder of the page's own, which only the person can read and which is
 * there for as long as the page is. They never change: a request that read
 * one before a change and one after would send a token to the wrong place.
 */

/** Writes the folder a remote's page is served from. */
export async function writeRemoteHome(parent: string, { url, token }: Address): Promise<string> {
  await mkdir(parent, { recursive: true, mode: 0o700 });
  // Made for this account only, as every folder mkdtemp makes.
  const home = await mkdtemp(join(parent, "page-"));
  await replacePrivate(join(home, "token"), `${token}\n`);
  await replacePrivate(join(home, "daemon.json"), `${JSON.stringify({ url })}\n`);
  return home;
}

/** Removes one, or all there are. What can't be removed now is when the daemon next starts. */
export const removeRemoteHome = (path: string): Promise<void> => rm(path, { recursive: true, force: true }).catch(() => undefined);
