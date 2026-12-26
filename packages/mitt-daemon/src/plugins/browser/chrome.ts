import { spawn, execFile, type ChildProcess } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

/** Where Chrome and the browsers built on it install, most common first. */
const CANDIDATES: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  ],
  linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium", "/usr/bin/microsoft-edge"],
};

/** The first Chrome-like browser installed here, or undefined. */
export async function findChrome(platform: NodeJS.Platform = process.platform): Promise<string | undefined> {
  for (const path of CANDIDATES[platform] ?? []) {
    if (await access(path).then(() => true, () => false)) return path;
  }
  return undefined;
}

export interface ChromeOptions {
  readonly executable: string;
  /** A profile directory only this browser uses: Chrome refuses remote debugging on its default one. */
  readonly profile: string;
  readonly headless: boolean;
  /** How long Chrome gets to say where it listens. Default 20 s. */
  readonly startMs?: number;
}

export interface RunningChrome {
  readonly process: ChildProcess;
  /** The browser's DevTools WebSocket URL. */
  readonly websocketUrl: string;
  /** Resolves when the process has exited, with how. */
  readonly exited: Promise<string>;
}

/**
 * A browser for an agent, not a person: its own profile, no first-run pages,
 * no sync or background updates, no keychain prompt on macOS, and a DevTools
 * port the system picks. Chrome writes that port to DevToolsActivePort in the
 * profile, which is how it is found.
 */
export async function launchChrome(options: ChromeOptions): Promise<RunningChrome> {
  const args = [
    `--user-data-dir=${options.profile}`,
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-sync",
    "--disable-features=Translate,MediaRouter,OptimizationHints",
    "--disable-search-engine-choice-screen",
    "--metrics-recording-only",
    "--password-store=basic",
    "--use-mock-keychain",
    "--window-size=1280,900",
    ...(options.headless ? ["--headless=new", "--hide-scrollbars", "--mute-audio"] : []),
    "about:blank",
  ];
  // Its own process group, so stopping it stops its helpers too.
  const child = spawn(options.executable, args, { detached: true, stdio: "ignore" });
  const exited = new Promise<string>((resolve) => {
    child.once("exit", (code, signal) => resolve(signal ? `stopped by ${signal}` : `exited with code ${code}`));
    child.once("error", (error) => resolve(error.message));
  });
  const deadline = Date.now() + (options.startMs ?? 20_000);
  let early: string | undefined;
  void exited.then((how) => (early = how));
  while (Date.now() < deadline) {
    if (early) throw new Error(`Chrome didn't start: it ${early}.`);
    const active = await readFile(join(options.profile, "DevToolsActivePort"), "utf8").catch(() => "");
    const [port, path] = active.trim().split("\n");
    if (port && path) return { process: child, websocketUrl: `ws://127.0.0.1:${port}${path}`, exited };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  stopChrome(child);
  throw new Error("Chrome didn't say where it listens in time.");
}

/** Stops a browser and its helpers: asked first, then made to. */
export async function stopChrome(child: ChildProcess, graceMs = 3_000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  const signal = (name: NodeJS.Signals) => {
    try {
      process.kill(-child.pid!, name);
    } catch { /* already gone */ }
  };
  signal("SIGTERM");
  const timer = setTimeout(() => signal("SIGKILL"), graceMs);
  await gone;
  clearTimeout(timer);
}

/**
 * Stops browsers an earlier daemon left running with a profile under `dir`
 * (it was killed before it could stop them). Matched by the profile path on
 * their command line, which only browsers this plugin started carry.
 */
export async function stopLeftovers(dir: string): Promise<number> {
  const { stdout } = await promisify(execFile)("pgrep", ["-f", `--user-data-dir=${dir}`]).catch(() => ({ stdout: "" }));
  const pids = stdout.split("\n").map(Number).filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch { /* already gone */ }
  }
  return pids.length;
}
