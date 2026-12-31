import type { FoundryMessageInput } from "glove-foundry";
import { InvalidRequestError } from "../errors.js";
import type { Expectation } from "../plugins/outputs/index.js";
import type { Opening } from "../roots.js";
import { flagOf, optionalTextOf, textOf } from "../routing.js";
import type { Settings } from "../settings.js";
import type { WaitingMessage } from "./waiting-messages.js";

/** What a message brings with it besides its words. */
interface Along {
  /** Merged into the thread's settings before the message is sent; `null` removes one. */
  readonly settings?: Settings;
  /** What the thread is to hand over from now on, instead of what was asked of it before. */
  readonly expects?: ReadonlyArray<Expectation>;
  /** For the run this message starts, as the app reads it from its request. */
  readonly context?: Readonly<Record<string, unknown>>;
  /**
   * The id of another thread, whose agent is told how this one gets on: each
   * time it asks for an answer, and when it is done. One that failed or was
   * stopped isn't: it is told of that, and of how it ends when it goes on. The
   * daemon tells it in an event from `daemon:thread`, so nobody has to wait.
   */
  readonly tell?: string;
}

export interface StartRequest extends Along, Opening {
  /** The project's folder on the daemon's machine: an absolute path, or one from the home there (`~/work/lamp`). Without one the daemon makes a folder for the thread, called after its title. */
  readonly root?: string;
  /** Default: how the message begins. */
  readonly title?: string;
  /** Where the thread works: `project` (the default), or a kind of workspace a plugin makes, such as `worktree`. */
  readonly workspace?: string;
  /** Without one the thread is made and waits: for files to be handed in first, say. */
  readonly message?: FoundryMessageInput;
}

export interface MessageRequest extends Along {
  readonly message: FoundryMessageInput;
}

export interface AnswerRequest {
  readonly approvalId: string;
  readonly decision: "approve" | "deny";
  /** Said to the thread with the answer, so its agent has both at once: why not, say, and what to do instead. */
  readonly message?: FoundryMessageInput;
  /** As with any other message. */
  readonly context?: Along["context"];
  readonly tell?: string;
}

type Body = Readonly<Record<string, unknown>>;

export function readStart(body: Body): StartRequest {
  const [root, title, workspace] = [optionalTextOf(body, "root"), optionalTextOf(body, "title"), optionalTextOf(body, "workspace")];
  return {
    ...(root ? { root } : {}),
    ...flagOf(body, "create"),
    ...flagOf(body, "knownOnly"),
    ...(title ? { title } : {}),
    ...(workspace ? { workspace } : {}),
    ...(body.message === undefined ? {} : { message: readMessage(body.message) }),
    ...along(body),
  };
}

/** Which message is meant, by its event or by its run. */
export function readWaiting(body: Body): WaitingMessage {
  const run = optionalTextOf(body, "run");
  return run ? { run } : { event: textOf(body, "event") };
}

export function readSay(body: Body): MessageRequest {
  return { message: readMessage(body.message), ...along(body) };
}

export function readAnswer(body: Body): AnswerRequest {
  const { decision } = body;
  if (decision !== "approve" && decision !== "deny") throw new InvalidRequestError('decision must be "approve" or "deny".');
  const { context, tell } = along(body);
  return {
    approvalId: textOf(body, "approvalId"),
    decision,
    ...(body.message === undefined ? {} : { message: readMessage(body.message) }),
    ...(context ? { context } : {}),
    ...(tell === undefined ? {} : { tell }),
  };
}

/** The settings and what is expected are read by whoever keeps them, before anything is made. */
function along(body: Body): Along {
  const { settings, expects, context } = body;
  const tell = optionalTextOf(body, "tell");
  if (context !== undefined && !isObject(context)) throw new InvalidRequestError("context must be an object.");
  if (settings !== undefined && !isObject(settings)) throw new InvalidRequestError("settings must be an object.");
  return {
    ...(settings === undefined ? {} : { settings }),
    ...(expects === undefined ? {} : { expects: expects as ReadonlyArray<Expectation> }),
    ...(context === undefined ? {} : { context }),
    ...(tell === undefined ? {} : { tell }),
  };
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

const PARTS: ReadonlySet<unknown> = new Set(["text", "image", "video", "document"]);

/** A message is text, or parts of it with pictures and documents between them. */
function readMessage(value: unknown): FoundryMessageInput {
  if (typeof value === "string" && value.trim()) return value;
  if (Array.isArray(value) && value.length > 0 && value.every(isPart)) return value as FoundryMessageInput;
  throw new InvalidRequestError('message must be a text, or a list of parts such as { "type": "text", "text": "…" }.');
}

function isPart(value: unknown): boolean {
  if (!isObject(value) || !PARTS.has(value.type)) return false;
  if (value.type === "text") return typeof value.text === "string";
  const source = value.source;
  return isObject(source) && typeof source.media_type === "string" && (source.type === "base64" ? typeof source.data === "string" : source.type === "url" && typeof source.url === "string");
}
