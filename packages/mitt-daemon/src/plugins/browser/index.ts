import { randomBytes } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { InvalidRequestError } from "../../errors.js";
import type { DaemonPlugin, PluginContext } from "../../plugin.js";
import { findChrome, launchChrome, stopChrome, stopLeftovers, type RunningChrome } from "./chrome.js";

export { findChrome } from "./chrome.js";

export interface BrowserPluginOptions {
  /** The browser to run. Default: the first Chrome, Chromium, Edge or Brave installed. */
  readonly executable?: string;
  /** No window, the default. False opens each browser's window on the person's screen. */
  readonly headless?: boolean;
  /** A thread's browser is closed after this long with no turn in its thread. Default 30 minutes. */
  readonly idleMs?: number;
  /** Browsers open at once, across every project. Default 4. */
  readonly maxBrowsers?: number;
}

/** The options, or how to read them: whoever set them may change them while the daemon runs. */
export type BrowserPluginSettings = BrowserPluginOptions | (() => Promise<BrowserPluginOptions>);

const IDLE_MS = 30 * 60_000;
const MAX_BROWSERS = 4;

/** What clients and runs see of a browser. */
export interface BrowserInfo {
  readonly id: string;
  readonly instanceId: string;
  readonly threadId: string;
  readonly headless: boolean;
  readonly startedAt: string;
  readonly lastUsedAt: string;
}

/** A browser as a CDP client needs it: where to connect, or why it can't any more. */
export interface BrowserSession {
  readonly id: string;
  readonly websocketUrl: string;
  readonly ended?: string;
}

interface Held {
  readonly id: string;
  readonly instanceId: string;
  readonly threadId: string;
  readonly headless: boolean;
  readonly profile: string;
  readonly chrome: RunningChrome;
  readonly startedAt: number;
  lastUsedAt: number;
}

const ID = /^[A-Za-z0-9_-]{1,128}$/;

function idParam(params: unknown, name: string): string {
  const value = (params as Record<string, unknown> | null)?.[name];
  if (typeof value !== "string" || !ID.test(value)) throw new InvalidRequestError(`${name} must be an id: letters, digits, _ and -.`);
  return value;
}

/**
 * Browsers for the app's agents, on this machine. A thread gets one Chrome,
 * opened when its agent first asks and kept between its turns, so a page
 * the agent loaded in one turn is still there in the next. Each has a
 * profile of its own that starts empty (none of the person's logins or
 * history) and is deleted when it closes. Runs connect to it over the
 * DevTools Protocol; what the agent may do there is the app's to decide, not
 * the plugin's. A browser closes when its agent closes it, after its thread
 * has been idle a while, and when the daemon stops. Options given as a
 * function are read each time a browser opens, and before idle ones close.
 */
export function browserPlugin(settings: BrowserPluginSettings = {}): DaemonPlugin {
  const options = async () => (typeof settings === "function" ? settings() : settings);
  const held = new Map<string, Held>();
  /** Why recent browsers ended, for a run that asks after one. */
  const ended = new Map<string, string>();
  const opening = new Map<string, Promise<Held>>();
  /** Turns running per thread: a thread at work never idles out. */
  const turns = new Map<string, number>();
  let context: PluginContext | undefined;
  let profiles = "";
  let sweep: NodeJS.Timeout | undefined;

  const info = (browser: Held): BrowserInfo => ({
    id: browser.id,
    instanceId: browser.instanceId,
    threadId: browser.threadId,
    headless: browser.headless,
    startedAt: new Date(browser.startedAt).toISOString(),
    lastUsedAt: new Date(browser.lastUsedAt).toISOString(),
  });
  const session = (browser: Held): BrowserSession => ({ id: browser.id, websocketUrl: browser.chrome.websocketUrl });
  const ofThread = (threadId: string) => [...held.values()].find((browser) => browser.threadId === threadId);

  const forget = (browser: Held, reason: string) => {
    if (held.get(browser.id) !== browser) return;
    held.delete(browser.id);
    ended.set(browser.id, reason);
    // A short memory: enough for the next run of the thread to learn what happened.
    if (ended.size > 64) ended.delete(ended.keys().next().value!);
    context?.emit({ type: "browser.closed", data: { ...info(browser), reason }, agentId: browser.instanceId, conversationId: browser.threadId });
  };

  const close = async (browser: Held, reason: string) => {
    forget(browser, reason);
    await stopChrome(browser.chrome.process);
    await rm(browser.profile, { recursive: true, force: true }).catch(() => undefined);
  };

  const closeIdle = async () => {
    const { idleMs = IDLE_MS } = await options();
    const now = Date.now();
    for (const browser of held.values()) {
      if (!turns.get(browser.threadId) && now - browser.lastUsedAt > idleMs) void close(browser, "its session was idle");
    }
  };

  const open = async (instanceId: string, threadId: string): Promise<Held> => {
    const { executable: chosen, headless = true, maxBrowsers = MAX_BROWSERS } = await options();
    if (held.size >= maxBrowsers) {
      throw new InvalidRequestError(`${maxBrowsers} browsers are open already, the most the daemon runs at once. Close one, or wait for an idle one to close.`);
    }
    const executable = chosen ?? (await findChrome());
    if (!executable) throw new InvalidRequestError("No browser to run: install Google Chrome, Chromium, Edge or Brave, or name one as browser.executable in your config.");
    const id = `b_${randomBytes(9).toString("base64url").replace(/[^A-Za-z0-9]/g, "x")}`;
    const profile = join(profiles, id);
    await mkdir(profile, { recursive: true });
    let chrome: RunningChrome;
    try {
      chrome = await launchChrome({ executable, profile, headless });
    } catch (error) {
      await rm(profile, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
    const now = Date.now();
    const browser: Held = { id, instanceId, threadId, headless, profile, chrome, startedAt: now, lastUsedAt: now };
    held.set(id, browser);
    // A browser that dies on its own (a crash, someone quitting it) is let go too.
    void chrome.exited.then((how) => {
      forget(browser, `the browser ${how}`);
      void rm(profile, { recursive: true, force: true }).catch(() => undefined);
    });
    context?.emit({ type: "browser.opened", data: info(browser), agentId: instanceId, conversationId: threadId });
    return browser;
  };

  const touchThread = (threadId: string) => {
    const browser = ofThread(threadId);
    if (browser) browser.lastUsedAt = Date.now();
  };

  return {
    name: "browser",
    async start(started) {
      context = started;
      profiles = join(started.home, "profiles");
      // An earlier daemon that was killed left its browsers running and their profiles behind.
      const stopped = await stopLeftovers(profiles);
      if (stopped) started.log(`stopped ${stopped} browser process(es) an earlier daemon left running`);
      await rm(profiles, { recursive: true, force: true });
      await mkdir(profiles, { recursive: true });
      // Settings that can't be read now leave the browsers open until the next look.
      const { idleMs = IDLE_MS } = await options().catch((): BrowserPluginOptions => ({}));
      sweep = setInterval(() => void closeIdle().catch(() => undefined), Math.min(idleMs, 60_000));
      sweep.unref();
    },
    async stop() {
      clearInterval(sweep);
      await Promise.all([...held.values()].map((browser) => close(browser, "the daemon stopped")));
    },
    async onTurnStart(turn) {
      turns.set(turn.threadId, (turns.get(turn.threadId) ?? 0) + 1);
      touchThread(turn.threadId);
    },
    async onTurnEnd(turn) {
      const left = (turns.get(turn.threadId) ?? 1) - 1;
      if (left > 0) turns.set(turn.threadId, left);
      else turns.delete(turn.threadId);
      touchThread(turn.threadId);
    },
    methods: {
      /** The thread's browser, opened if it has none: `{ id, websocketUrl }`. */
      async open(params) {
        const instanceId = idParam(params, "instanceId");
        const threadId = idParam(params, "threadId");
        const existing = ofThread(threadId);
        if (existing) {
          existing.lastUsedAt = Date.now();
          return session(existing);
        }
        let starting = opening.get(threadId);
        if (!starting) {
          starting = open(instanceId, threadId).finally(() => opening.delete(threadId));
          opening.set(threadId, starting);
        }
        return session(await starting);
      },
      /** Where to connect to a browser, or why it ended. */
      async get(params): Promise<BrowserSession> {
        const id = idParam(params, "id");
        const browser = held.get(id);
        if (!browser) return { id, websocketUrl: "", ended: ended.get(id) ?? "it was closed, or the daemon restarted since" };
        browser.lastUsedAt = Date.now();
        return session(browser);
      },
      /** Closes a browser for good; its profile goes with it. */
      async release(params) {
        const browser = held.get(idParam(params, "id"));
        if (browser) await close(browser, "its agent closed it");
        return { closed: true };
      },
      /** The browsers open now, all or a project's or a thread's. */
      async list(params) {
        const { instanceId, threadId } = (params ?? {}) as { instanceId?: unknown; threadId?: unknown };
        return [...held.values()]
          .filter((browser) => (typeof instanceId !== "string" || browser.instanceId === instanceId) && (typeof threadId !== "string" || browser.threadId === threadId))
          .map(info);
      },
    },
  };
}
