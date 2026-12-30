import { connectDaemon, runningDaemon } from "../client/local.js";
import { repositoryRoot } from "../project/root.js";
import { FIRST_PROFILE } from "../state/profile.js";
import { linkTo } from "./place.js";
import { pageOfProfile } from "./profiles.js";
import { bold, cyan, dim, print } from "./terminal.js";

export const WEB_HELP = `  mitt web [--port p] [--dev]
                               the daemon serves Mitt in the browser: every project
                               and session (default port 4151); prints where
  mitt web --remote <name>  the same for another computer's Mitt, on a page here
  mitt web stop             stop serving them; the daemon keeps running`;

export interface WebCommand {
  readonly remote?: string;
  readonly port?: string;
  readonly dev: boolean;
}

interface WebAddress {
  readonly url: string;
  readonly dev: boolean;
}

/**
 * `mitt web`: the daemon serves the web front for every project, the way
 * it runs every project's sessions. This asks it to (starting the daemon if
 * need be) and says where, pointing at a new session in this folder's
 * project when it is in a git repository. The page is for every profile,
 * and opens in this one. It outlives this command.
 */
export async function webCommand(action: string | undefined, { remote, port, dev }: WebCommand): Promise<number> {
  if (action === "stop") {
    const daemon = await runningDaemon(FIRST_PROFILE);
    if (daemon) await daemon.call("web.close");
    print(dim("Mitt's web page is stopped.\n"));
    return 0;
  }
  if (action !== undefined) {
    process.stderr.write(`Unknown: mitt web ${action}\n\n${WEB_HELP}\n`);
    return 2;
  }
  // A page for a computer that can't be reached would show nothing but that.
  if (remote !== undefined) await (await linkTo(remote)).connect();
  const page = await pageOfProfile();
  const { url: address, dev: compiling } = await page.daemon.call<WebAddress>("web.open", { ...(remote ? { remote } : {}), ...(port ? { port: Number(port) } : {}), dev });
  // A page of another computer's Mitt has that one's profile to show, and no other.
  const url = remote === undefined ? `${address}${page.path}` : address;
  const root = remote === undefined ? await repositoryRoot(process.cwd()) : undefined;
  const here = root ? `${url}/new?project=${encodeURIComponent((await (await connectDaemon()).open(root)).id)}` : url;
  print(
    `${bold("mitt")}${remote ? ` on ${bold(remote)}` : ""} is at ${cyan(url)}\n` +
      (root ? `  a new session in ${root}: ${cyan(here)}\n` : "") +
      (compiling ? dim("  (development build: the first page takes a moment to compile)\n") : "") +
      dim("  It runs in the daemon: mitt web stop, or mitt daemon stop.\n"),
  );
  return 0;
}
