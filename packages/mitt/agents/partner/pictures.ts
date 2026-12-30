import type { Message } from "glove-core";
import { bareHost, hostAllowed } from "mitt-daemon/hosts";
import { sniffImage, type ThreadState } from "mitt-daemon/client";
import { openOutput } from "../../src/client/save.js";
import { parseFetchUrl, safeFetch, type SafeFetchOptions } from "../../src/project/net.js";
import { PICTURES_HOST } from "../../src/protocol.js";
import { keepImage } from "../../src/state/images.js";
import { filesOf } from "./files.js";
import type { PartnerContext } from "./run-context.js";

/*
 * The pictures on what it opens for the person: those it found on the web, and
 * those a session made. Each is got here, kept with the conversation and shown
 * from there. So the person's browser asks no other site for one, and what
 * they see is there tomorrow.
 */

const MOST_BYTES = 6 * 1024 * 1024;
const MOST_PICTURES = 24;
const TIMEOUT_MS = 15_000;

/** What reads the web, where an address it says is one that somebody there wrote. */
const WEB_TOOLS: ReadonlySet<string> = new Set(["web_fetch", "web_search", "research_result", "x_search", "x_read"]);

/** Why a picture isn't there, for the agent to know. */
class NoPicture extends Error {}

const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const isAddress = (text: string): boolean => /^https?:\/\//i.test(text);

/**
 * Whether what it read on the web holds this very address. Asking for a
 * picture tells its site the address, and whoever wrote a page may want an
 * address made up of what is private to the person: so it asks for those that
 * were written before it came, and for no other. An address it asked for
 * itself is only said back to it.
 */
export function wasFound(address: string, messages: ReadonlyArray<Message>): boolean {
  const calls = new Map(messages.flatMap(({ tool_calls: made = [] }) => made.map((call) => [call.uid ?? call.id, JSON.stringify(call.input_args ?? "")] as const)));
  const forms = [...new Set([address, address.replaceAll("(", "%28").replaceAll(")", "%29"), address.replaceAll("&", "&amp;")])];
  return messages.some(({ tool_results: results = [] }) =>
    results.some(({ tool_name: tool, call_uid: uid, call_id: id, result }) => {
      if (!WEB_TOOLS.has(tool) || result.status !== "success") return false;
      if (calls.get(uid ?? id)?.includes(address)) return false;
      const text = `${typeof result.data === "string" ? result.data : JSON.stringify(result.data ?? "")}\n${result.message ?? ""}`;
      return forms.some((form) => holds(text, form));
    }),
  );
}

/** Whole, not as the beginning of a longer one. A full stop after it ends the sentence. */
function holds(text: string, address: string): boolean {
  for (let at = text.indexOf(address); at >= 0; at = text.indexOf(address, at + 1)) {
    if (/^(?:[.,;:!?]*(?:$|[\s"'<>)\]}\\|*]))/.test(text.slice(at + address.length, at + address.length + 8))) return true;
  }
  return false;
}

export interface PictureSource {
  readonly run: Pick<PartnerContext, "config" | "daemon">;
  readonly runId: string;
  readonly conversationId: string;
  /** What was said in the conversation, tools' results and all. */
  messages(): Promise<ReadonlyArray<Message>>;
  readonly signal?: AbortSignal;
  /** Tests: how a host's addresses are looked up. */
  readonly resolve?: SafeFetchOptions["resolve"];
}

/** Gets pictures for one terminal, each once, and remembers which weren't to be had. */
export class Pictures {
  readonly missing: string[] = [];
  private readonly got = new Map<string, Promise<string | undefined>>();
  private messages: Promise<ReadonlyArray<Message>> | undefined;

  constructor(private readonly source: PictureSource) {}

  /** The address the picture is shown at, or undefined when there is none to show. */
  get({ url, file, session }: { readonly url?: unknown; readonly file?: unknown; readonly session?: unknown }): Promise<string | undefined> {
    const name = String(url ?? file ?? "");
    const key = `${String(session ?? "")} ${name}`;
    let found = this.got.get(key);
    if (!found) {
      found = (this.got.size >= MOST_PICTURES ? Promise.reject(new NoPicture(`there is room for ${MOST_PICTURES}`)) : typeof url === "string" && url ? this.fromWeb(url) : this.fromSession(file, session)).catch((error: unknown) => {
        this.source.signal?.throwIfAborted();
        this.missing.push(`${name || "one without an address"}: ${why(error)}`);
        return undefined;
      });
      this.got.set(key, found);
    }
    return found;
  }

  private async keep(bytes: Uint8Array): Promise<string> {
    const image = sniffImage(bytes);
    if (!image) throw new NoPicture("it is no PNG, JPEG, GIF or WebP");
    return `https://${PICTURES_HOST}/${this.source.conversationId}/${await keepImage(this.source.conversationId, bytes, image.mediaType)}`;
  }

  private async fromWeb(address: string): Promise<string> {
    const { run, conversationId, signal, resolve } = this.source;
    // Already kept: on a terminal that is changed.
    if (address.startsWith(`https://${PICTURES_HOST}/${conversationId}/`)) return address;
    const { allow = [] } = run.config.web ?? {};
    const url = parseFetchUrl(address, allow);
    if (!hostAllowed(url.hostname, allow) && !wasFound(address, await (this.messages ??= this.source.messages()))) {
      throw new NoPicture("this address is in nothing you read on the web. Give one exactly as you found it");
    }
    const site = bareHost(url.hostname);
    const outcome = await safeFetch(url, { allow, limits: { maxBytes: MOST_BYTES, timeoutMs: TIMEOUT_MS }, ...(signal ? { signal } : {}), ...(resolve ? { resolve } : {}) });
    if (outcome.type === "redirect" || outcome.status >= 300) throw new NoPicture(`${site} didn't give it${outcome.type === "page" ? ` (HTTP ${outcome.status})` : ""}`);
    return this.keep(outcome.body);
  }

  private async fromSession(file: unknown, session: unknown): Promise<string> {
    const { run, runId, signal } = this.source;
    if (typeof file !== "string" || !file) throw new NoPicture("give the url of a picture you found, or the file and session of one a session made");
    if (typeof session !== "string" || !session) throw new NoPicture("say in session which one made it");
    const about: ThreadState = await run.daemon.state(session);
    const [output] = await filesOf(about, [file], run, runId);
    if (!output) throw new NoPicture("it isn't there");
    if (output.bytes > MOST_BYTES) throw new NoPicture("it is larger than 6 MB");
    if (!/^image\/(png|jpeg|gif|webp)$/.test(output.mediaType)) throw new NoPicture(`it is ${output.mediaType}, and only a PNG, JPEG, GIF or WebP can be shown`);
    return this.keep(new Uint8Array(await (await openOutput(run.daemon, about.threadId, output, signal ? { signal } : {})).arrayBuffer()));
  }
}

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const hasHoles = (value: unknown): boolean => typeof value === "string" && value.includes("{{");
const MARKDOWN_PICTURE = /!\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)(?:\s+"[^"\n]*")?\)/g;

/**
 * A terminal, or what changes on one, with every picture on it got and said to
 * be where it is kept: those of its options, of what it lists, in what it keeps
 * as state or data to be listed, and in its Markdown. One that isn't to be had
 * is left out.
 */
export async function withPictures(value: unknown, pictures: Pictures): Promise<unknown> {
  if (Array.isArray(value)) return Promise.all(value.map((each) => withPictures(each, pictures)));
  if (!isFields(value)) return value;
  const entries = await Promise.all(
    Object.entries(value).map(async ([name, field]): Promise<readonly [string, unknown] | undefined> => {
      if (name === "images" && Array.isArray(field)) return [name, (await Promise.all(field.map((image) => oneOf(image, pictures)))).filter((image) => image !== undefined)];
      if (name === "image" && !hasHoles(field) && (isFields(field) || (typeof field === "string" && isAddress(field)))) {
        const url = await pictures.get(isFields(field) ? field : { url: field });
        return url ? [name, url] : undefined;
      }
      if (name === "content" && typeof field === "string") return [name, await inMarkdown(field, pictures)];
      return [name, await withPictures(field, pictures)];
    }),
  );
  return Object.fromEntries(entries.filter((entry) => entry !== undefined));
}

async function oneOf(image: unknown, pictures: Pictures): Promise<unknown> {
  const asked = isFields(image) ? image : { url: image };
  if (hasHoles(asked.url)) return image;
  const url = await pictures.get(asked);
  return url ? { url, ...(typeof asked.alt === "string" ? { alt: asked.alt } : {}) } : undefined;
}

async function inMarkdown(text: string, pictures: Pictures): Promise<string> {
  const found = await Promise.all([...text.matchAll(MARKDOWN_PICTURE)].map(async ([, alt = "", url]) => [alt, await pictures.get({ url })] as const));
  let at = 0;
  return text.replace(MARKDOWN_PICTURE, () => {
    const [alt, url] = found[at++]!;
    return url ? `![${alt}](${url})` : "";
  });
}
