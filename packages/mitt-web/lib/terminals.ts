import { readTerminal, type TerminalObject } from "glove-terminals/client";
import { api } from "./api";
import type { EventHub } from "./hub";
import type { MittEvent } from "./types";

// What the person's own agent opens for them to look at, choose from or fill
// in. The daemon keeps each one behind an address of its own, and Glove's
// client reads it there, sends what the person does and follows what changes.

/** What the daemon reports of one that changed: by what the person did, or by its agent. */
const CHANGES: ReadonlySet<string> = new Set(["terminal.changed", "agent.foundry.terminal.changed"]);

/** Which terminal an event says has changed. */
export const changedBy = ({ type, data }: MittEvent): string | undefined => (CHANGES.has(type) && typeof data.id === "string" ? data.id : undefined);

/** Pictures are said to be at a host that never exists (PICTURES_HOST in packages/mitt/src/protocol.ts): the daemon has them. */
const PICTURE = /https:\/\/pictures\.mitt\.invalid\/([\w-]+)\/([\w.-]+)/g;
const withPictures = (terminal: string): string => terminal.replace(PICTURE, (_, threadId: string, name: string) => location.origin + api.pictureUrl(threadId, name));

/**
 * The addresses are the daemon's, which this page only reaches through its own
 * server. The client asks again where an answer came from, so an answer doesn't
 * say that it came from there.
 */
const ask: typeof fetch = async (address, init) => {
  const answer = await api.daemonAt(new URL(String(address), location.origin).pathname, init);
  return new Response(answer.ok && answer.body ? withPictures(await answer.text()) : answer.body, answer);
};

/** Nothing will change any more: it is over, and what its button does has ended. */
const isOver = ({ links, answers }: TerminalObject): boolean => !links.stream && !answers.some(({ action }) => action?.state === "pending" || action?.state === "running");

/** The client gives up a stream that says nothing for a minute. */
const STILL_HERE_MS = 25_000;

/**
 * What changes on one terminal, as its host would stream it. A browser keeps
 * six connections to one address, for all of its tabs together, and the page
 * hears of every change on the one it has already: so it is told from there,
 * and reads the terminal again.
 */
function changesOf(address: string, hub: EventHub, signal: AbortSignal | null | undefined): Response {
  const encoder = new TextEncoder();
  const over = new AbortController();
  const body = new ReadableStream<Uint8Array>({
    start(out) {
      let id: string | undefined;
      const say = (text: string) => out.enqueue(encoder.encode(`${text}\n\n`));
      const read = async () => {
        const terminal = await readTerminal(address, { fetch: ask, signal: over.signal }).catch(() => undefined);
        if (!terminal || over.signal.aborted) return;
        id = terminal.id;
        say(`event: terminal\ndata: ${JSON.stringify(terminal)}`);
        if (!isOver(terminal)) return;
        out.close();
        over.abort();
      };
      const stillHere = setInterval(() => say(": still here"), STILL_HERE_MS);
      const listening = [hub.subscribe((event) => void (id !== undefined && changedBy(event) === id && read())), hub.onReset(() => void read())];
      over.signal.addEventListener("abort", () => {
        clearInterval(stillHere);
        for (const end of listening) end();
      });
      signal?.addEventListener("abort", () => {
        over.abort();
        out.error(signal.reason);
      });
      // What happened since it was read.
      void read();
    },
    cancel: () => over.abort(),
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/** How Glove's client asks for them on this page. */
export const terminalFetch = (hub: EventHub): typeof fetch => async (address, init) => {
  const { pathname } = new URL(String(address), location.origin);
  return pathname.endsWith("/stream") ? changesOf(pathname.replace(/\/stream$/, ""), hub, init?.signal) : ask(address, init);
};
