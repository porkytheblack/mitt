import type { FoundryConversationTranscript } from "glove-foundry";
import type { Answered, DaemonClient, Thread, ThreadState } from "mitt-daemon/client";
import type { Expectation, Output, ResultList } from "mitt-daemon/plugins/outputs";
import { ARCHIVED_SETTING, isArchived, MODE_SETTING, modeOf, type Mode } from "../protocol.js";
import { asSettings, type SessionChoice } from "../models/choice.js";
import { askAgain } from "./away.js";
import type { FromResult } from "../results/from.js";
import { modeFor, type Driver } from "./driver.js";
import { follow, type FollowHandlers } from "./follow.js";
import { handIn, handOn, readyFiles, withFiles, type FileToHandIn } from "./hand-in.js";
import type { Link } from "./link.js";
import { openOutput, saveOutput, type OutputOptions } from "./save.js";
import { waitFor, type WaitOptions } from "./wait.js";

export interface SendOptions {
  /** Files that go with the message. */
  readonly files?: ReadonlyArray<FileToHandIn>;
  /** Results of other sessions that it is to go on from. */
  readonly from?: ReadonlyArray<FromResult>;
  /** What the session is to hand over from now on, instead of what was asked of it before. */
  readonly expects?: ReadonlyArray<Expectation>;
  /** The model it runs on from its next turn on, and how much that thinks. Default: the one it has. */
  readonly choice?: SessionChoice | undefined;
  /** Default: the mode the session is in. */
  readonly mode?: Mode;
  readonly signal?: AbortSignal;
}

export interface Sent {
  /** Whether it joined the turn under way, whose agent reads it at its next step, rather than start one. */
  readonly joined: boolean;
  readonly mode: Mode;
  /** The session was in auto mode, which this driver may not use, and isn't any more. */
  readonly leftAuto?: true;
}

/** Where a result was saved, or why it wasn't. */
export type Saved = { readonly output: Output } & ({ readonly path: string; readonly problem?: undefined } | { readonly path?: undefined; readonly problem: string });

/** One of Mitt's sessions, as a program or another agent works with it. */
export class Session {
  constructor(
    private readonly link: Link,
    private readonly driver: Driver,
    readonly id: string,
  ) {}

  /** How it stands: whether it works, waits for someone or is done, what it said last, what it handed over. */
  state(signal?: AbortSignal): Promise<ThreadState> {
    return askAgain(async () => (await this.link.connect()).state(this.id, { signal }), signal);
  }

  /** Waits until it stops working or needs someone, or the time is up, and answers with how it stands. */
  wait(options?: WaitOptions): Promise<ThreadState> {
    return waitFor(this.link, this.id, options);
  }

  /** Follows it until it stops or needs someone: its words, its tools and what it asks go to the handlers as they come. */
  async follow(handlers: FollowHandlers = {}, signal?: AbortSignal): Promise<ThreadState> {
    return follow(await this.link.connect(), this.id, handlers, signal);
  }

  /** Sends it a message: it starts a turn, or joins the one under way. */
  async send(message: string, { files, from, expects, mode, choice, signal }: SendOptions = {}): Promise<Sent> {
    const asked = mode && modeFor(this.driver, mode);
    const ready = await readyFiles(files);
    const daemon = await this.link.connect();
    const uploads = await handIn(daemon, this.id, ready, signal);
    const handedOn = await handOn(daemon, this.id, from, signal);
    // Looked at last: the person may switch the mode while large files are on their way.
    const thread = await this.thread(daemon, signal);
    const current = modeOf(thread.settings[MODE_SETTING]) ?? "build";
    const leftAuto = !asked && current === "auto" && !this.driver.approve;
    const next = asked ?? (leftAuto ? "build" : current);
    const settings = { ...(next === current ? {} : { [MODE_SETTING]: next }), ...(isArchived(thread) ? { [ARCHIVED_SETTING]: null } : {}), ...asSettings(choice) };
    const said = await daemon.say(this.id, {
      message: withFiles(message, uploads, handedOn),
      ...(Object.keys(settings).length ? { settings } : {}),
      ...(expects ? { expects } : {}),
      context: { ...this.driver.context, mode: next },
      tell: this.driver.thread,
    });
    return { joined: said.joined === true, mode: next, ...(leftAuto ? { leftAuto } : {}) };
  }

  /** Answers a call that waits, for the person: only a driver that may. What is always theirs to allow stays theirs; it can be denied. With a message, the session's agent reads that along with the answer. */
  async answer(approvalId: string, decision: "approve" | "deny", message?: string): Promise<Answered> {
    if (!this.driver.approve) throw new Error("This driver may not answer for the person: only who they gave that to may.");
    const daemon = await this.link.connect();
    if (message === undefined) return daemon.answer(this.id, { approvalId, decision });
    const mode = modeOf((await this.thread(daemon)).settings[MODE_SETTING]) ?? "build";
    return daemon.answer(this.id, { approvalId, decision, message, context: { ...this.driver.context, mode }, tell: this.driver.thread });
  }

  /** Stops what it is doing. False when it did nothing. */
  async stop(): Promise<boolean> {
    const daemon = await this.link.running();
    return daemon ? (await daemon.stopThread(this.id)).stopped : false;
  }

  /** Stops one of the commands it has running in the background, as `state()` lists them. */
  async stopCommand(id: string): Promise<void> {
    await (await this.link.connect()).call("commands.stop", { threadId: this.id, id });
  }

  /** What was said and done, oldest first: a page of it, the last unless `offset` says where to begin. */
  async messages(page: { readonly offset?: number; readonly limit?: number } = {}): Promise<FoundryConversationTranscript> {
    const daemon = await this.link.connect();
    return daemon.foundry.conversationTranscript((await this.thread(daemon)).instanceId, this.id, page);
  }

  /** What it handed over, newest first, and what it was asked for. */
  async outputs(signal?: AbortSignal): Promise<ResultList> {
    return (await this.link.connect()).call<ResultList>("outputs.list", { threadId: this.id }, signal);
  }

  /** One of the results, by its name or its id. */
  async output(name: string, signal?: AbortSignal): Promise<Output> {
    const { outputs } = await this.outputs(signal);
    const found = outputs.find((output) => output.name === name || output.id === name) ?? outputs.find((output) => output.name.toLowerCase() === name.toLowerCase());
    if (found) return found;
    throw new Error(`This session handed over nothing called ${JSON.stringify(name)}. ${outputs.length ? `There is ${outputs.map((output) => output.name).join(", ")}.` : "It has handed over nothing yet."}`);
  }

  /** A result's bytes, as they come: `await (await session.open(output)).text()`. */
  async open(output: Output, options?: OutputOptions): Promise<Response> {
    return openOutput(await this.link.connect(), this.id, output, options);
  }

  /** Saves a result in a folder on this computer, under its own name or the next that is free, and answers with where. */
  async save(output: Output, folder: string, options?: OutputOptions): Promise<string> {
    return saveOutput(await this.link.connect(), this.id, output, folder, options);
  }

  /** Saves all it handed over. One that can't be saved doesn't keep the others. */
  async saveAll(folder: string, signal?: AbortSignal): Promise<Saved[]> {
    const saved: Saved[] = [];
    for (const output of (await this.outputs(signal)).outputs) {
      saved.push(await this.save(output, folder, { signal }).then(
        (path) => ({ output, path }),
        (error: unknown) => ({ output, problem: error instanceof Error ? error.message : String(error) }),
      ));
      signal?.throwIfAborted();
    }
    return saved;
  }

  private async thread(daemon: DaemonClient, signal?: AbortSignal): Promise<Thread> {
    const { instanceId } = await daemon.state(this.id, { signal });
    return daemon.thread(instanceId, this.id);
  }
}
