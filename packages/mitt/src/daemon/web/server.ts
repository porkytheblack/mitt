import { spawn } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createInterface } from "node:readline";

/** How long a web server gets to say it listens. Next compiles pages on visit, not before. */
const READY_TIMEOUT_MS = 60_000;

/** The front's web server, running as a process of its own. */
export interface WebServer {
  readonly url: string;
  /** Settles once it is gone and has left nothing behind. */
  readonly exited: Promise<void>;
  /** Asks it to stop. */
  stop(): void;
}

export interface WebServerOptions {
  /** The server's program. */
  readonly entry: string;
  readonly port: number;
  /** What it is run with besides the port. */
  readonly args: ReadonlyArray<string>;
  /** Where what it prints goes. */
  readonly logFile: string;
}

/** Runs the front's server until it listens, on the port it is given or the next free one. */
export function runWebServer({ entry, port, args, logFile }: WebServerOptions): Promise<WebServer> {
  const log = (line: string) => void appendFile(logFile, `${line}\n`).catch(() => undefined);
  const child = spawn(process.execPath, [entry, ...args], { cwd: dirname(entry), stdio: ["ignore", "pipe", "pipe"] });
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  const stop = () => void child.kill("SIGTERM");
  const recent: string[] = [];
  createInterface({ input: child.stderr }).on("line", (line) => {
    recent.push(line);
    if (recent.length > 20) recent.shift();
    log(line);
  });

  return new Promise<WebServer>((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      reject(new Error(`The web server didn't start within ${READY_TIMEOUT_MS / 1000} s; see ${logFile}.`));
    }, READY_TIMEOUT_MS);
    createInterface({ input: child.stdout }).on("line", (line) => {
      const ready = /^mitt-web ready (\S+)/.exec(line);
      if (!ready) return log(line);
      clearTimeout(timer);
      resolve({ url: ready[1]!, exited, stop });
    });
    void exited.then(() => {
      clearTimeout(timer);
      log("web server stopped");
      const why = recent.find((line) => /EADDRINUSE/.test(line)) ? `port ${port} is in use (mitt web --port <another>)` : recent.at(-1) ?? "no reason given";
      reject(new Error(`The web server stopped before it was ready: ${why}.`));
    });
  });
}
