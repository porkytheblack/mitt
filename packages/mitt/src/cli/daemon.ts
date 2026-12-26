import { DaemonRunningError } from "mitt-daemon";
import { readUserConfig } from "../project/config.js";
import { isLoopbackHost } from "../project/net.js";
import { daemonHome } from "../state/paths.js";
import { connectDaemon, daemonLog, runningDaemon, stopRunningDaemon } from "../client/local.js";
import { runDaemon } from "../daemon/launch.js";
import { LineReader } from "./line-reader.js";
import { bold, cyan, dim, green, print, red, yellow } from "./terminal.js";

export const DAEMON_HELP = `  mitt daemon status        is the daemon running, where, with which plugins
  mitt daemon start         start it in the background (any command does when needed)
  mitt daemon stop [--force]
                               stop it; with turns at work it lists them and asks first
                               (--force stops them without asking)
  mitt daemon run [--host h] [--port p]
                               run it here, in the foreground`;

/** `mitt daemon …`: the one process that runs Mitt's agents for every project. */
export async function daemonCommand(action: string | undefined, listen: { host?: string; port?: string }, force = false): Promise<number> {
  switch (action) {
    case "run":
      return runInForeground(listen);
    case "start": {
      const daemon = await connectDaemon();
      const info = await daemon.info();
      print(`${green("running")} at ${cyan(daemon.url)} ${dim(`(pid ${info.pid})`)}\n`);
      return 0;
    }
    case "stop": {
      const daemon = await runningDaemon();
      if (!daemon) {
        print(dim("no daemon is running\n"));
        return 0;
      }
      const working = (await daemon.recentThreads(500)).filter((thread) => thread.running);
      if (working.length && !force) {
        print(`${yellow(`${working.length} ${working.length === 1 ? "session is" : "sessions are"} at work`)}; stopping the daemon stops ${working.length === 1 ? "its turn" : "their turns"}:\n`);
        for (const thread of working) print(`  ${thread.instance.name}  ${dim(thread.id.slice(0, 8))}  ${thread.title ?? dim("(untitled)")}\n`);
        if (!process.stdin.isTTY) {
          process.stderr.write("Not stopped. mitt daemon stop --force stops it anyway.\n");
          return 1;
        }
        const input = new LineReader();
        const answer = await input.read("Stop the daemon and these turns? [y/N] ").finally(() => input.close());
        if (!/^y(es)?$/i.test(answer?.trim() ?? "")) {
          print(dim("not stopped\n"));
          return 1;
        }
      }
      const stopped = await stopRunningDaemon();
      if (stopped && !stopped.gone) {
        process.stderr.write(`${red("✗")} The daemon was asked to stop and is still there (pid ${stopped.pid}). ${daemonLog()} may say what it waits for.\n`);
        return 1;
      }
      print(`stopped${stopped ? ` ${dim(`(pid ${stopped.pid})`)}` : ""}\n`);
      return 0;
    }
    case "status":
    case undefined: {
      const daemon = await runningDaemon();
      if (!daemon) {
        print(`${dim("not running")}  ${dim(`(home ${daemonHome()})`)}\n`);
        return 0;
      }
      const info = await daemon.info();
      const projects = await daemon.instances();
      print(
        [
          `${green("running")} at ${cyan(daemon.url)} ${dim(`(pid ${info.pid}, since ${new Date(info.startedAt).toLocaleString()})`)}`,
          `  plugins   ${info.plugins.join(", ") || dim("none")}`,
          `  projects  ${projects.length ? projects.map((project) => project.root).join("\n            ") : dim("none yet")}`,
          `  home      ${daemonHome()}`,
        ].join("\n") + "\n",
      );
      return 0;
    }
    default:
      process.stderr.write(`Unknown daemon command "${action}".\n\n${DAEMON_HELP}\n`);
      return 2;
  }
}

/**
 * Runs the daemon in this process until Ctrl-C, SIGTERM or `mitt daemon
 * stop`. Beyond loopback it needs "server": { "token" } in the person's config.
 */
export async function runInForeground(listen: { host?: string; port?: string }, quiet = false): Promise<number> {
  const host = listen.host ?? "127.0.0.1";
  if (!isLoopbackHost(host) && !(await readUserConfig()).server?.token) {
    process.stderr.write(`Serving on ${host} needs a token. Set "server": { "token": "…" } in your Mitt config.\n`);
    return 2;
  }
  let daemon;
  try {
    daemon = await runDaemon({ host, ...(listen.port ? { port: Number(listen.port) } : {}) });
  } catch (error) {
    if (error instanceof DaemonRunningError) {
      process.stderr.write(`${red("✗")} ${error.message}\n`);
      return 1;
    }
    throw error;
  }
  if (!quiet) print(`${bold("mitt daemon")} at ${cyan(daemon.url)}\n${dim(`  home ${daemonHome()}\n  Ctrl-C to stop`)}\n`);
  const signalled = new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  await Promise.race([signalled, daemon.stopped]);
  await daemon.stop();
  return 0;
}
