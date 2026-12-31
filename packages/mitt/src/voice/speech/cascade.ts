import { EventEmitter } from "eventemitter3";
import type { Message, ModelAdapter, ModelPromptResult, Tool, ToolResult } from "glove-core";
import type { S2SAdapter, S2SEvents, S2SSessionConfig, S2STool } from "glove-voice-s2s";
import { Aloud, aloud, withoutTags } from "./aloud.js";
import { Playback } from "./playback.js";
import { LINE_FORMAT, LINE_RATE } from "./sound.js";
import { Steady } from "./steady.js";
import { Sentences, forEars, heardOf, isMeant } from "./words.js";

/** What hears the person, and tells when they have finished. */
export interface Ears {
  open(events: EarEvents): Promise<void>;
  hear(pcm: Int16Array): void;
  close(): Promise<void>;
}

export interface EarEvents {
  /** What they have said so far of what they are saying. */
  partial(text: string): void;
  /** All of it: their turn is over. */
  final(text: string): void;
  /** It hears nothing any more. */
  lost(error: Error): void;
}

/** What makes speech of a text. */
export interface Mouth {
  /** Begins a reply. Called before its first words are known, so that whatever takes time to open is open by then. */
  begin(events: MouthEvents): Utterance;
}

export interface MouthEvents {
  sound(pcm: Int16Array): void;
  /** All of the reply has been made. */
  done(): void;
  failed(error: Error): void;
}

export interface Utterance {
  say(sentence: string): void;
  /** No more comes. */
  end(): void;
  /** Nothing more of it is wanted. */
  cut(): void;
}

export interface CascadeParts {
  /** New ones for each connection. */
  ears(): Ears;
  /** One for the call, once it is known to work. */
  mouth(): Promise<Mouth>;
  readonly model: ModelAdapter;
  /** What the model left out of an answer, as a note that has it make up for it. `said`: what it had spoken; `called`: the tools it used for it. */
  amiss?(answer: { readonly said: string; readonly called: ReadonlyArray<string> }): string | undefined;
  /** What goes wrong with the model, in words for the person. */
  troubled?(error: Error): Error;
  /** Tools whose answer the model needn't hear when it has said something as it called them: what they do is done. */
  readonly settled?: ReadonlySet<string>;
  /** What a request to the model took. */
  spent?(result: Pick<ModelPromptResult, "tokens_in" | "tokens_out" | "cache_read_input_tokens" | "cache_creation_input_tokens">): void;
}

type Call = NonNullable<Message["tool_calls"]>[number];

/** One answer of the agent's, from the end of what the person said to the last word they hear of it. */
interface Answer {
  readonly stop: AbortController;
  readonly utterance: Utterance;
  /** Where in the history it begins. */
  readonly from: number;
  /** What was given to be spoken. */
  text: string;
  /** Some of it was made, so they may have heard it. */
  hasSound: boolean;
  /** The tools the model used for it. */
  readonly called: string[];
  /** The model was told once what it had left out. */
  isReminded: boolean;
  /** The speech of all of it is there. */
  isMade: boolean;
  /** The results of the calls it waits for, by id. */
  readonly results: Map<string, (output: unknown) => void>;
}

/** With no word for this long, what was heard was no beginning of anything. */
const ABANDONED_MS = 3_000;
/** While sentences are made this long may lie between two of them. */
const BETWEEN_MS = 2_500;

/** So little is left of what the agent says that the person may be answering it. */
const NEARLY_OVER_MS = 1_200;

const TRIES = 3;

/**
 * A call out of three parts: ears, a quick text model and a mouth, each at
 * work before the one before has finished. It is the session that Foundry's
 * `voiceCall` runs, and owns what a service that does all three does itself:
 * whose turn it is, stopping when it is spoken over, what of a reply was
 * heard, and the model's tools. What the model wants heard it puts in
 * <speech>; nothing else it writes is spoken.
 */
export class Cascade extends EventEmitter<S2SEvents> implements S2SAdapter {
  readonly mode = "transport" as const;
  readonly inputFormat = LINE_FORMAT;
  private closed = true;
  private ears: Ears | undefined;
  private mouth!: Mouth;
  private tools: Tool<unknown>[] = [];
  private readonly history: Message[] = [];
  private answer: Answer | undefined;
  private isHearing = false;
  private hearingTimer: ReturnType<typeof setTimeout> | undefined;
  /** Something reached it that it is to say something about, once it is quiet. */
  private isOwed = false;
  private readonly steady = new Steady((pcm) => this.ears?.hear(pcm));
  private readonly playback = new Playback(
    {
      started: () => this.emit("agent_speech_started"),
      stopped: () => this.finished(),
    },
    BETWEEN_MS,
  );

  constructor(private readonly parts: CascadeParts) {
    super();
  }

  get isConnected(): boolean {
    return !this.closed;
  }

  async connect({ instructions = "", tools = [] }: S2SSessionConfig = {}): Promise<void> {
    this.parts.model.setSystemPrompt(instructions);
    this.tools = tools.map(asTool);
    this.closed = false;
    try {
      [this.mouth] = await Promise.all([this.parts.mouth(), this.listen()]);
    } catch (error) {
      this.closed = true;
      await this.ears?.close();
      throw error;
    }
    this.steady.start();
    this.emit("connected");
  }

  async disconnect(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.hearingTimer);
    this.steady.stop();
    this.drop();
    this.playback.clear();
    await this.ears?.close();
    this.emit("disconnected");
  }

  sendAudio(pcm: Int16Array): void {
    this.steady.push(pcm);
  }

  injectText(text: string, { respond = false, role }: { respond?: boolean; role?: "user" | "system" } = {}): void {
    this.history.push({ sender: "user", text: respond && role !== "system" ? text : asNote(text) });
    if (!respond) return;
    this.isOwed = true;
    this.seeToOwed();
  }

  sendToolResult(callId: string, output: unknown): void {
    const settle = this.answer?.results.get(callId);
    if (settle) return settle(output);
    // The person spoke over the answer that asked for it.
    this.history.push({ sender: "user", text: asNote(`What you called ${callId} for came back: ${typeof output === "string" ? output : JSON.stringify(output)}`) });
  }

  updateSession({ instructions, tools }: Partial<S2SSessionConfig>): void {
    if (instructions !== undefined) this.parts.model.setSystemPrompt(instructions);
    if (tools) this.tools = tools.map(asTool);
  }

  interrupt(): void {
    this.cutShort();
  }

  // ── The person ───────────────────────────────────────────────────────────

  private async listen(): Promise<void> {
    const ears = this.parts.ears();
    const isOurs = (): boolean => this.ears === ears && !this.closed;
    await ears.open({
      partial: (text) => isOurs() && this.partial(text),
      final: (text) => isOurs() && this.final(text),
      lost: (error) => isOurs() && void this.listenAgain(error),
    });
    this.ears = ears;
  }

  private async listenAgain(lost: Error): Promise<void> {
    void this.ears?.close().catch(() => undefined);
    this.ears = undefined;
    let trouble = lost;
    for (let attempt = 0; attempt < TRIES; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
      if (this.closed) return;
      try {
        return await this.listen();
      } catch (error) {
        trouble = asError(error);
      }
    }
    if (this.closed) return;
    this.emit("error", trouble);
    await this.disconnect();
  }

  private partial(text: string): void {
    if (!text.trim()) return;
    if (!this.isHearing) {
      this.isHearing = true;
      this.emit("user_speech_started");
    }
    clearTimeout(this.hearingTimer);
    this.hearingTimer = setTimeout(() => this.heardOut(), ABANDONED_MS);
    this.emit("user_transcript", text, false);
    // Whoever goes on speaking hasn't had their answer yet, and whoever speaks over it doesn't want the rest.
    if (this.answer && isMeant(text)) this.cutShort();
  }

  private final(text: string): void {
    const said = text.trim();
    // Said to the end of an answer it is a word on that: "Shall I?" "Yes."
    const isOver = !this.answer || (this.answer.isMade && this.playback.aheadMs < NEARLY_OVER_MS);
    const isNod = !isOver && !isMeant(said);
    if (said && !isNod) {
      // Not every ear says something before it has all of it.
      if (this.answer) this.cutShort();
      this.history.push({ sender: "user", text: said });
      this.emit("user_transcript", said, true);
    }
    this.heardOut();
    if (said && !isNod) void this.reply();
  }

  /** They say nothing any more. */
  private heardOut(): void {
    clearTimeout(this.hearingTimer);
    if (!this.isHearing) return;
    this.isHearing = false;
    this.emit("user_speech_stopped");
    this.seeToOwed();
  }

  // ── The agent ────────────────────────────────────────────────────────────

  private seeToOwed(): void {
    if (this.isOwed && !this.answer && !this.isHearing && !this.closed) void this.reply();
  }

  private async reply(): Promise<void> {
    this.isOwed = false;
    const answer: Answer = {
      stop: new AbortController(),
      from: this.history.length,
      text: "",
      hasSound: false,
      called: [],
      isReminded: false,
      isMade: false,
      results: new Map(),
      utterance: this.mouth.begin({
        sound: (pcm) => {
          if (this.answer !== answer) return;
          answer.hasSound = true;
          this.playback.play(pcm, LINE_RATE);
          this.emit("audio", pcm, LINE_FORMAT);
        },
        done: () => {
          if (this.answer !== answer) return;
          answer.isMade = true;
          if (this.playback.speaking) this.playback.finish();
          else this.finished();
        },
        failed: (error) => this.answer === answer && this.fail(error),
      }),
    };
    this.answer = answer;
    try {
      while (await this.think(answer));
      if (this.answer === answer) answer.utterance.end();
    } catch (error) {
      if (this.answer === answer) this.fail(asError(error));
    }
  }

  /** One request to the model, and what it calls for. Whether it has to go on from there. */
  private async think(answer: Answer): Promise<boolean> {
    const { model, troubled, spent, settled } = this.parts;
    const heard = new Aloud();
    const sentences = new Sentences();
    let hasStreamed = false;
    const say = (sentence: string): void => {
      const text = forEars(sentence);
      if (!text || this.answer !== answer) return;
      const piece = `${answer.text ? " " : ""}${text}`;
      answer.text += piece;
      answer.utterance.say(text);
      this.emit("agent_transcript_delta", piece);
    };
    const before = answer.text.length;
    const result = await model
      .prompt(
        { messages: joined(this.history), tools: this.tools },
        async (type, data) => {
          if (type !== "text_delta") return;
          hasStreamed = true;
          for (const sentence of sentences.push(heard.push((data as { readonly text: string }).text))) say(sentence);
        },
        answer.stop.signal,
      )
      .catch((error: unknown) => {
        throw troubled?.(asError(error)) ?? error;
      });
    spent?.(result);
    if (this.answer !== answer) return false;
    const text = result.messages.map((message) => message.text).join("");
    // Not every model sends its words as it finds them.
    if (!hasStreamed) for (const sentence of sentences.push(heard.push(text))) say(sentence);
    say(sentences.end());
    // The voice may fail at the last of it, and then none of this was said.
    if (this.answer !== answer) return false;
    const calls = result.messages.flatMap(({ tool_calls = [] }) => tool_calls);
    this.history.push({ sender: "agent", text, ...(calls.length ? { tool_calls: calls } : {}) });
    if (!calls.length) {
      const missing = this.missing(answer, text);
      if (!missing) return false;
      if (answer.isReminded) {
        // It doesn't take to <speech>: better all it writes than nothing.
        if (!answer.text) for (const sentence of sentences.push(`${withoutTags(text)}\n`)) say(sentence);
        return false;
      }
      answer.isReminded = true;
      this.history.push({ sender: "user", text: asNote(missing) });
      return true;
    }
    answer.called.push(...calls.map(({ tool_name }) => tool_name));
    await this.call(calls, answer);
    // Reminded to call it, it had said what there was to say.
    const hasSaid = answer.text.length > before || (answer.isReminded && answer.text.length > 0);
    return this.answer === answer && !(hasSaid && calls.every(({ tool_name }) => settled?.has(tool_name)));
  }

  /** What an answer lacks as the model ends it. Quick models forget themselves, and the person would wait for nothing. */
  private missing({ text, called }: Answer, written: string): string | undefined {
    if (text) return this.parts.amiss?.({ said: text, called });
    // Nothing written and nothing looked up is silence as it is meant to be.
    return written.trim() || called.length ? NOT_HEARD : undefined;
  }

  /** Has the tools run, and keeps what they answer. The history is whole at any time: a call the person speaks over counts as under way. */
  private async call(calls: ReadonlyArray<Call>, answer: Answer): Promise<void> {
    const results: ToolResult[] = calls.map((call, index) => ({ tool_name: call.tool_name, call_id: call.id ?? `${call.tool_name}-${index}`, result: { status: "success", data: "It is under way. You hear of it later." } }));
    this.history.push({ sender: "user", text: "", tool_results: results });
    const answers = results.map(
      (result) =>
        new Promise<void>((resolve) => {
          answer.stop.signal.addEventListener("abort", () => resolve(), { once: true });
          answer.results.set(result.call_id!, (output) => {
            answer.results.delete(result.call_id!);
            result.result = asResult(output);
            resolve();
          });
        }),
    );
    calls.forEach((call, index) => this.emit("tool_call", { callId: results[index]!.call_id!, name: call.tool_name, arguments: JSON.stringify(call.input_args ?? {}) }));
    await Promise.all(answers);
  }

  /** The person has heard all of it. */
  private finished(): void {
    const { answer } = this;
    if (!answer) return;
    // A pause while more is being thought of or made.
    if (!answer.isMade) return void this.emit("agent_speech_stopped");
    this.answer = undefined;
    if (answer.text) {
      this.emit("agent_transcript_done", answer.text);
      this.emit("agent_speech_stopped");
    }
    this.seeToOwed();
  }

  private fail(error: Error): void {
    const { answer } = this;
    if (answer?.stop.signal.aborted) return;
    this.emit("error", error);
    // What was made of it is still heard.
    if (this.playback.speaking && answer) {
      answer.isMade = true;
      this.playback.finish();
      return;
    }
    this.drop();
    if (answer?.text && !answer.hasSound) this.unsay(answer, "", "What you said couldn't be spoken, and they heard nothing of it:");
    this.emit("agent_speech_stopped");
  }

  /** The rest of the answer isn't wanted. The model is told how much of it was heard. */
  private cutShort(): void {
    const { answer } = this;
    const { heardMs, heardShare, speaking } = this.playback;
    this.drop();
    this.playback.clear();
    this.emit("interrupted");
    if (!answer?.text) return;
    const heard = speaking ? heardOf(answer.text, { ...(answer.isMade ? { share: heardShare } : {}), ms: heardMs }) : "";
    this.unsay(answer, heard);
    if (heard) this.emit("agent_transcript_done", heard);
    if (speaking) this.emit("agent_speech_stopped");
  }

  /** Has the history say only what was heard of an answer, and the model know of the rest. */
  private unsay({ from, text }: Answer, heard: string, why = heard ? "They spoke over you after that, and didn't hear:" : "They spoke before you did, and heard nothing of:"): void {
    const since = this.history.splice(from).filter(({ sender, tool_calls }) => sender === "user" || tool_calls?.length);
    const missed = text.trim().slice(heard.length).trim();
    this.history.push(
      ...since.map((message) => (message.sender === "agent" ? { ...message, text: "" } : message)),
      ...(heard ? [{ sender: "agent" as const, text: aloud(heard) }] : []),
      ...(missed ? [{ sender: "user" as const, text: asNote(`${why} ${missed}`) }] : []),
    );
  }

  private drop(): void {
    const { answer } = this;
    this.answer = undefined;
    answer?.stop.abort();
    answer?.utterance.cut();
  }
}

const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

const NOT_HEARD = "Your user has heard nothing: only what stands in <speech> is spoken. If there is something for them to hear, say it now, in <speech>. If not, write nothing.";

/** What the model is told that the person didn't say. */
const asNote = (text: string): string => `<note>\n${text}\n</note>`;

/** Models want the two to take turns: what came one after the other from the person's side is one message. */
function joined(history: ReadonlyArray<Message>): Message[] {
  const messages: Message[] = [];
  for (const message of history) {
    const last = messages.at(-1);
    const isPlain = (one: Message): boolean => one.sender === "user" && !one.tool_results?.length;
    if (last && isPlain(last) && isPlain(message)) messages[messages.length - 1] = { ...last, text: `${last.text}\n\n${message.text}` };
    else messages.push(message);
  }
  return messages;
}

function asResult(output: unknown): ToolResult["result"] {
  const { status, data, message } = (typeof output === "object" && output !== null ? output : { data: output }) as { readonly status?: ToolResult["result"]["status"]; readonly data?: unknown; readonly message?: string };
  return { status: status ?? "success", data: data ?? null, ...(message ? { message } : {}) };
}

/** Whoever runs the call runs its tools. The model only needs to know of them. */
const asTool = ({ name, description, parameters }: S2STool): Tool<unknown> =>
  ({
    name,
    description,
    jsonSchema: parameters,
    run: async () => {
      throw new Error(`${name} runs with the call.`);
    },
  }) as unknown as Tool<unknown>;
