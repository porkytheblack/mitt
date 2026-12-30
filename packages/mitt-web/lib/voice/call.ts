import { useSyncExternalStore } from "react";
import { api } from "../api";
import { daemonBase } from "../profile";
import { gloveIn, type ProfileColor } from "../profiles";
import { Level } from "./levels";
import { Line, type Ending } from "./line";
import type { FromCall } from "./messages";
import { GOODBYE_MS, Scene, type Sounds } from "./scene";
import { microphoneAllowed, Sound, SoundError, TROUBLE } from "./sound";
import { ended, hear, lineChanged, NEW_TALK, type Talk } from "./talk";

// The call the person is on, wherever on the page they are. There is one at
// most, and it isn't React's: sound comes fifty times a second, and only what
// can be read on the page is told to the page. It belongs to the profile it
// was begun in, and is taken along when the page of another is loaded.

/** Whose call it is: what the profile and its agent look like. */
export interface Whose {
  readonly profile: string;
  /** What the person calls the profile, where they have more than one. */
  readonly in?: string;
  readonly color: ProfileColor;
  readonly glove?: string;
  /** Their agent's name. */
  readonly agent: string;
}

export interface Call extends Whose {
  readonly id: string;
  /** The conversation it was begun from. */
  readonly threadId: string;
  readonly path: string;
  readonly startedAt: number;
  readonly muted: boolean;
  /** Without a microphone the person writes, and hears the answers. */
  readonly ears: boolean;
  /** The browser holds its sound back until the page is touched. */
  readonly asleep: boolean;
  /** Its voice is being heard. What it says comes faster than it is spoken, so this lasts longer than its state. */
  readonly playing: boolean;
  /** Made small, so that the conversation has its place back. */
  readonly small: boolean;
  readonly talk: Talk;
}

export interface Trouble {
  readonly text: string;
  /** The person can talk by writing instead. */
  readonly without?: { readonly threadId: string; readonly whose: Whose };
}

export interface Desk {
  readonly call?: Call;
  /** One is being begun: `asking` while the browser asks for the microphone. */
  readonly beginning?: "asking" | "calling";
  readonly trouble?: Trouble | undefined;
}

/** What is kept while the page is loaded anew. */
type Kept = Omit<Call, "asleep" | "playing" | "talk"> & { readonly leftAt: number };
const KEPT = "mitt:call";
/** The other end waits for half a minute. */
const TAKE_UP_MS = 25_000;

/** Why it is over, where the person didn't end it themselves. */
const BECAUSE: Readonly<Partial<Record<Ending, string>>> = {
  idle: "Nothing was said for a while, so the call was ended.",
  time: "The call was ended: it had gone on for as long as one can.",
  failed: "The call broke off. You can call again.",
  lost: "The line broke and didn't come back. You can call again.",
  moved: "The call goes on in another tab.",
};

const now = () => performance.now();
const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));
const lineOf = (profile: string, path: string): string => `${window.location.origin.replace(/^http/, "ws")}${daemonBase(profile)}${path}`;

class CallDesk {
  private desk: Desk = {};
  private readonly listeners = new Set<() => void>();
  private sound: Sound | undefined;
  private line: Line | undefined;
  private over: ReturnType<typeof setTimeout> | undefined;
  private playing = false;
  private works = false;
  private keys = 0;
  /** Which attempt to begin one is the latest: one that was given up answers to nobody. */
  private attempt = 0;
  private readonly you = new Level();
  private readonly it = new Level();
  /** Painted by whoever shows it: large in the conversation, or small over the rest. */
  scene: Scene | undefined;
  readonly sounds: Sounds;

  constructor() {
    const { you, it } = this;
    const isPlaying = () => this.playing;
    this.sounds = {
      you,
      it,
      get playing() {
        return isPlaying();
      },
    };
  }

  readonly read = (): Desk => this.desk;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(desk: Desk): void {
    this.desk = desk;
    for (const listener of this.listeners) listener();
  }

  private change(change: Partial<Call>): void {
    const { call } = this.desk;
    if (!call) return;
    this.set({ ...this.desk, call: { ...call, ...change } });
    this.tellScene();
  }

  private tellScene(): void {
    const { call } = this.desk;
    if (call) this.scene?.set({ stage: call.talk.stage, how: call.talk.how, muted: call.muted, works: this.works }, now());
  }

  // ── Beginning ────────────────────────────────────────────────────────────

  /** Calls the agent from this conversation. One that is on already, in another tab, comes here. */
  async begin(threadId: string, whose: Whose, { ears = true }: { ears?: boolean } = {}): Promise<void> {
    if (this.desk.beginning) return;
    if (this.desk.call && this.desk.call.talk.stage !== "over") return this.change({ small: false });
    this.gone();
    this.set({ beginning: ears ? "asking" : "calling" });
    const attempt = ++this.attempt;
    const sound = this.makeSound();
    try {
      await sound.open({ ears });
      if (attempt !== this.attempt) return;
      this.set({ beginning: "calling" });
      const { call: on } = await api.voice();
      if (attempt !== this.attempt) return;
      const started = on ? { ...on, path: `/voice/${on.id}` } : await api.startCall(threadId);
      if (attempt !== this.attempt) return void api.endCall(started.id, whose.profile).catch(() => undefined);
      const since = on ? (await api.calls(on.threadId).catch(() => [])).find(({ id }) => id === on.id)?.startedAt : undefined;
      this.take({ ...whose, ...started, startedAt: since ? Date.parse(since) : Date.now(), muted: false, ears, small: false }, sound);
    } catch (cause) {
      if (attempt !== this.attempt) return;
      sound.close();
      this.sound = undefined;
      const without = cause instanceof SoundError && cause.trouble !== "broken" && ears;
      this.set({ trouble: { text: cause instanceof SoundError ? TROUBLE[cause.trouble] : messageOf(cause), ...(without ? { without: { threadId, whose } } : {}) } });
    }
  }

  /** The person thought better of it, before anybody answered. */
  giveUp(): void {
    if (!this.desk.beginning) return;
    this.attempt++;
    this.release();
    this.set({});
  }

  private makeSound(): Sound {
    this.playing = false;
    this.you.quiet();
    this.it.quiet();
    this.sound = new Sound({
      heard: (pcm, level) => {
        this.line?.speak(pcm);
        this.you.heard(level, now());
      },
      said: (playing, level) => {
        this.it.heard(level, now());
        if (playing === this.playing) return;
        this.playing = playing;
        this.change({ playing });
      },
      gone: () => this.lostMicrophone(),
    });
    return this.sound;
  }

  /** The call is this page's from here on. */
  private take(kept: Omit<Kept, "leftAt">, sound: Sound): void {
    this.scene = new Scene(gloveIn(kept));
    this.set({ call: { ...kept, asleep: sound.asleep, playing: false, talk: NEW_TALK } });
    sound.mute(kept.muted);
    this.tellScene();
    this.line = new Line(lineOf(kept.profile, kept.path), {
      message: (message) => this.heard(message),
      sound: (pcm) => this.sound?.play(pcm),
      connected: (connected) => {
        const { call } = this.desk;
        if (!connected) this.sound?.clear();
        if (call) this.change({ talk: lineChanged(call.talk, connected) });
      },
      over: (how) => this.finish(how),
    });
    if (sound.asleep) this.listenForTouch();
  }

  private heard(message: FromCall): void {
    const { call } = this.desk;
    if (!call) return;
    this.scene?.hear(message, now(), this.playing);
    if (message.t === "clear") this.sound?.clear();
    this.change({ talk: hear(call.talk, message, () => `c${this.keys++}`) });
  }

  // ── While it is on ───────────────────────────────────────────────────────

  mute(muted: boolean): void {
    this.sound?.mute(muted);
    this.change({ muted });
  }

  /** Says it in writing. Answers whether it went. */
  say(text: string): boolean {
    return this.line?.tell({ t: "say", text }) ?? false;
  }

  /** Stops what it is saying. */
  interrupt(): void {
    if (!this.playing && this.desk.call?.talk.state !== "speaking") return;
    this.sound?.clear();
    this.scene?.hear({ t: "clear" }, now(), true);
    this.line?.tell({ t: "barge_in" });
  }

  size(small: boolean): void {
    this.change({ small });
  }

  /** Whether the agent it passes things on to is at something, as far as this page can tell. */
  setWorks(works: boolean): void {
    if (this.works === works) return;
    this.works = works;
    this.tellScene();
  }

  private lostMicrophone(): void {
    this.change({ ears: false });
    this.set({ ...this.desk, trouble: { text: "The microphone is gone. You can go on in writing, or hang up and call again." } });
  }

  private listenForTouch(): void {
    const touched = () => {
      this.sound?.wake();
      window.removeEventListener("pointerdown", touched, true);
      window.removeEventListener("keydown", touched, true);
      this.change({ asleep: false });
    };
    window.addEventListener("pointerdown", touched, true);
    window.addEventListener("keydown", touched, true);
    // It may have been allowed after all, a moment later.
    setTimeout(() => this.sound && !this.sound.asleep && this.desk.call?.asleep && touched(), 400);
  }

  // ── The end ──────────────────────────────────────────────────────────────

  hangUp(): void {
    const { call } = this.desk;
    if (!call || call.talk.stage === "over") return;
    if (!this.line?.tell({ t: "end" })) void api.endCall(call.id, call.profile).catch(() => undefined);
    this.finish("ended");
  }

  private finish(how: Ending): void {
    const { call } = this.desk;
    if (!call) return;
    this.release();
    const because = BECAUSE[how];
    this.set({ call: { ...call, playing: false, talk: ended(call.talk, how) }, ...(because ? { trouble: { text: because } } : {}) });
    this.tellScene();
    // Time to wave.
    this.over = setTimeout(() => this.gone(), GOODBYE_MS + 300);
  }

  /** Lets go of the microphone, the loudspeaker and the line. */
  private release(): void {
    this.line?.leave();
    this.sound?.close();
    this.line = undefined;
    this.sound = undefined;
    this.playing = false;
    this.you.quiet();
    this.it.quiet();
  }

  private gone(): void {
    clearTimeout(this.over);
    this.release();
    this.scene = undefined;
    const { trouble } = this.desk;
    this.set(trouble ? { trouble } : {});
  }

  dismiss(): void {
    this.set({ ...this.desk, trouble: undefined });
  }

  // ── From one page to the next ────────────────────────────────────────────

  /** The page goes: the call is put where the next one finds it. */
  leave(): void {
    const { call } = this.desk;
    if (!call) return this.giveUp();
    if (call.talk.stage === "over") return;
    try {
      sessionStorage.setItem(KEPT, JSON.stringify({ ...call, asleep: undefined, playing: undefined, talk: undefined, leftAt: Date.now() }));
    } catch {
      // Then it ends by itself, when nobody comes for it.
    }
    this.release();
    this.scene = undefined;
    this.set({});
  }

  /** Takes up the call that the last page of this tab was on. */
  async resume(): Promise<void> {
    let kept: Kept | undefined;
    try {
      kept = JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as Kept | undefined;
      sessionStorage.removeItem(KEPT);
    } catch {
      return;
    }
    if (!kept || this.desk.call || this.desk.beginning) return;
    const { leftAt, ...call } = kept;
    if (Date.now() - leftAt > TAKE_UP_MS) return;
    this.set({ beginning: "calling" });
    const sound = this.makeSound();
    const ears = call.ears && (await microphoneAllowed());
    try {
      await sound.open({ ears });
    } catch (cause) {
      sound.close();
      this.sound = undefined;
      this.set({ trouble: { text: cause instanceof SoundError ? TROUBLE[cause.trouble] : messageOf(cause) } });
      void api.endCall(call.id, call.profile).catch(() => undefined);
      return;
    }
    this.take({ ...call, ears }, sound);
    if (call.ears && !ears) this.lostMicrophone();
  }

  /** The network is back. */
  hurry(): void {
    this.line?.hurry();
  }
}

export const callDesk = new CallDesk();

/** Keeps the call through what happens to the page. Called once for a page. */
export function keepCall(): () => void {
  const leave = () => callDesk.leave();
  const back = () => void callDesk.resume();
  const online = () => callDesk.hurry();
  void callDesk.resume();
  window.addEventListener("pagehide", leave);
  window.addEventListener("pageshow", back);
  window.addEventListener("online", online);
  return () => {
    window.removeEventListener("pagehide", leave);
    window.removeEventListener("pageshow", back);
    window.removeEventListener("online", online);
  };
}

const NOBODY: Desk = {};
export const useCallDesk = (): Desk => useSyncExternalStore(callDesk.subscribe, callDesk.read, () => NOBODY);
