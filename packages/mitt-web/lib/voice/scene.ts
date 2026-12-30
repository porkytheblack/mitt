import { FRAME, frameOf, LEFT, MIDDLE, paint as paintPose, REST, type Mouth, type Pose, type Thumb } from "../mitt/draw";
import { wayOf, type Glove } from "../mitt/gloves";
import { INK, type Ink } from "../mitt/ink";
import { poseAt } from "../mitt/moods";
import { clamp, ease, Field, hash, lerp, mix, paint, type Paint } from "../savers/field";
import { CLIPBOARD, DOTS, GLOBE, HEADSET, MICROPHONE, NOTE, PLANES } from "./art";
import type { Level } from "./levels";
import type { Ending } from "./line";
import type { FromCall, VoiceState } from "./messages";
import type { Talk } from "./talk";

// A call, as it really goes: the person's microphone, a cord, the voice in
// front with its headset on, and further back, at its desk, the agent it
// passes things on to. Everything here moves because of something that came
// over the line or because of a sound, and is worked out from those and the
// time alone: no canvas and no DOM, so a test can watch it.

/** Its last row is the edge they all stand on. */
export const SCENE = { width: 168, height: 72 } as const;

/** The front one's fingers, and those of the one at the desk. */
const NEAR = { x: 66, y: 71 } as const;
const FAR = { x: 126, y: 54 } as const;
const DESK = { from: 103, to: 163, top: 55 } as const;
const MIC = 4;

/** How long each part of handing something over takes. */
const HAND = { write: 620, fly: 900, caught: 420 } as const;
const STARTLED_MS = 620;
const HELLO_MS = 1_000;
export const GOODBYE_MS = 1_500;
/** It keeps its hand at its ear this long after the last word. */
const ATTENTIVE_MS = 1_300;
/** From one end of the cord to the other. */
const CORD_MS = 420;
/** A mouth's shape stays this long, or it flickers. */
const MOUTH_MS = 70;

export type Doing = "calling" | "hello" | "listening" | "thinking" | "speaking" | "startled" | "muted" | "away" | "goodbye";
export type AtDesk = "resting" | "catching" | "busy" | "throwing";

export interface Sounds {
  readonly you: Level;
  readonly it: Level;
  /** Something of what it says is being heard now. */
  readonly playing: boolean;
}

/** The part of it that the one in front has, for where there is only room for that. */
export const NEAR_PART = { x: 38, y: 20, width: 48, height: 52 } as const;

/** The page's colours that are in it: they aren't the glove's. */
export interface SceneLook {
  readonly page: Paint;
  readonly cord: Paint;
  readonly you: Paint;
  readonly it: Paint;
}

interface Flight {
  readonly to: "desk" | "front";
  readonly at: number;
}

const SKIN = Object.fromEntries(Object.entries(INK).flatMap(([ink, value]) => (value?.startsWith("#") ? [[ink, paint(value)]] : []))) as Readonly<Record<string, Paint>>;
/** The light of the lamp: what is behind it shows through. */
const LIGHT = 0x4a15b4f7;

const landsAt = ({ at }: Flight): number => at + HAND.write + HAND.fly;

export class Scene {
  /** Shows how things are and not how they come about. */
  still = false;
  private stage: Talk["stage"] = "calling";
  private state: VoiceState = "listening";
  private muted = false;
  private works = false;
  private asked = false;
  private how: Ending | undefined;
  private flights: ReadonlyArray<Flight> = [];
  private tools: ReadonlyArray<{ readonly name: string; readonly at: number }> = [];
  private startledAt = -Infinity;
  private greetedAt: number | undefined;
  private overAt = -Infinity;
  private heardAt = -Infinity;
  private stateAt = 0;
  /** When its voice was last heard. */
  private spokeAt = -Infinity;
  private busySince = 0;
  private mouth: Mouth = "smile";
  private mouthAt = -Infinity;
  private gesture = 0;
  private quiet = true;
  private lean = 0;
  private readonly inks: ReadonlyMap<Ink, Paint>;
  private readonly frame = new Field(FRAME.width, FRAME.height);
  private readonly field = new Field(SCENE.width, SCENE.height);

  constructor(readonly glove: Glove) {
    this.inks = new Map(Object.entries({ ...INK, ...glove.inks }).flatMap(([ink, value]) => (value?.startsWith("#") ? [[ink as Ink, paint(value)] as const] : [])));
  }

  get cells(): Uint32Array {
    return this.field.cells;
  }

  /** Something came over the line. */
  hear(message: FromCall, now: number, playing = false): void {
    switch (message.t) {
      case "ready":
        this.tools = [];
        this.greetedAt ??= now;
        return;
      case "state":
        if (message.state !== this.state) this.stateAt = now;
        this.state = message.state;
        return;
      case "hearing":
        this.heardAt = now;
        return;
      case "clear":
        if (playing) this.startledAt = now;
        return;
      case "tool":
        if (message.phase === "start") this.tools = [...this.tools, { name: message.name, at: now }];
        else this.tools = this.tools.filter((_, index) => index !== this.tools.findIndex(({ name }) => name === message.name));
        return;
      case "mitt":
        this.asked = message.phase === "asked";
        if (!this.still) this.flights = [...this.flights.filter((flight) => landsAt(flight) + HAND.caught > now), { to: this.asked ? "desk" : "front", at: now }];
        return;
    }
  }

  /** How the call is, apart from what is said on it. `works`: the personal agent is at something for it. */
  set({ stage, how, muted, works }: { readonly stage: Talk["stage"]; readonly how?: Ending | undefined; readonly muted: boolean; readonly works: boolean }, now: number): void {
    if (stage === "over" && this.stage !== "over") this.overAt = now;
    if (this.works && !works) this.asked = false;
    this.stage = stage;
    this.how = how;
    this.muted = muted;
    this.works = works;
  }

  doing(now: number, playing: boolean): Doing {
    if (this.stage === "over") return "goodbye";
    if (this.stage === "calling") return "calling";
    if (this.stage === "away") return "away";
    if (playing) return "speaking";
    if (now - this.startledAt < STARTLED_MS) return "startled";
    if (this.muted) return "muted";
    // A breath between two sentences.
    if (this.state === "speaking" && this.spokeAt >= this.stateAt) return "speaking";
    // What it says is on its way until it is heard.
    if (this.state !== "listening") return "thinking";
    return now - (this.greetedAt ?? -Infinity) < HELLO_MS ? "hello" : "listening";
  }

  /** The person is saying something, or was a moment ago. It may talk all the while: that is no interruption. */
  hearing(now: number): boolean {
    return !this.muted && now - this.heardAt < ATTENTIVE_MS;
  }

  atDesk(now: number): AtDesk {
    if (this.stage !== "over") {
      const flying = this.flights.findLast((flight) => now >= flight.at && now < landsAt(flight) + HAND.caught);
      if (flying?.to === "front" && now < flying.at + HAND.write) return "throwing";
      if (flying?.to === "desk") {
        if (now >= landsAt(flying) - HAND.fly * 0.7) return "catching";
        return this.works ? "busy" : "resting";
      }
    }
    return this.asked || this.works ? "busy" : "resting";
  }

  /** Paints how things are at this moment. Answers how long that stays true, at least. */
  paint(now: number, sounds: Sounds, look: SceneLook): number {
    const { field } = this;
    field.cells.fill(0);
    const you = this.muted || this.stage !== "on" ? 0 : sounds.you.loud(now);
    if (sounds.playing) this.spokeAt = now;
    const doing = this.doing(now, sounds.playing);
    // While it speaks its own voice may be in the microphone: then only words count.
    if (you > 0.3 && !sounds.playing) this.heardAt = now;
    this.lean += (you - this.lean) * 0.25;
    const pose = this.near(doing, now, sounds.it.loud(now));
    this.desk(now, look);
    this.microphone(you, look);
    this.cord(doing, pose, now, sounds, look);
    if (!pose.headset) field.art(HEADSET, NEAR.x - 27, NEAR.y - HEADSET.length + 1, { ...SKIN, p: this.inks.get("p")!, q: this.inks.get("q")! });
    this.body(pose, NEAR.x, NEAR.y);
    this.signs(doing, pose, now);
    this.fly(now);
    if (this.still) return 160;
    const moving = doing !== "listening" && doing !== "muted";
    const flying = this.flights.some((flight) => now < landsAt(flight) + HAND.caught);
    return moving || flying || you > 0.02 || this.lean > 0.02 ? 33 : 50;
  }

  // ── The one in front ─────────────────────────────────────────────────────

  private near(doing: Doing, now: number, loud: number): Pose {
    const pose: Pose = { ...REST, headset: true, ...this.posture(doing, now, loud) };
    const errand = this.still || this.stage !== "on" ? undefined : this.errand(now);
    // It says what it says while it hands something over.
    const done = errand ? { ...pose, ...errand, ...(doing === "speaking" ? { mouth: pose.mouth } : {}) } : pose;
    return done.eyes === "open" && !this.still && this.blinks(now) ? { ...done, eyes: "blink" } : done;
  }

  private posture(doing: Doing, now: number, loud: number): Partial<Pose> {
    const since = (at: number, ms: number, count: number) => Math.floor((now - at) / ms) % count;
    switch (doing) {
      case "calling":
        // Looks down the cord, and taps a finger.
        return { look: [-1, 1], mouth: "flat", ...(this.still || since(0, 260, 3) ? {} : { legs: [[0, 0], [0, 0], [0, 0], [0, 3]] }) };
      case "hello":
        return { eyes: "happy", mouth: "grin", thumb: this.still || since(this.greetedAt ?? 0, 140, 2) ? "hi" : "out" };
      case "listening":
        return this.hearing(now) ? { ...this.ear(), stand: this.lean > 0.45 ? -1 : 0, mouth: "o" } : { look: [-1, 0] };
      case "thinking": {
        if (this.still) return { look: [1, -1], mouth: "flat" };
        // Its hands are free: what it holds when it thinks by itself stays away.
        return { ...poseAt(wayOf(this.glove, "think"), now - this.stateAt).pose, prop: undefined };
      }
      case "speaking":
        // Both at once: it talks on, with its hand at its ear.
        return { ...this.speaking(now, loud), ...(this.hearing(now) && !this.muted ? this.ear() : {}), headset: !this.muted };
      case "startled": {
        const first = !this.still && now - this.startledAt < 120;
        return { eyes: "wide", mouth: "o", look: [-1, -1], thumb: "up", lift: first ? 3 : 0, stand: first ? 1 : 0, squash: -1, headset: !this.muted };
      }
      case "muted":
        return { headset: false, mouth: "flat" };
      case "away":
        return { eyes: "sad", mouth: "frown", look: [-1, 1] };
      case "goodbye": {
        if (this.how === "failed" || this.how === "lost") return { headset: false, eyes: "sad", mouth: "frown" };
        return { headset: false, eyes: "happy", mouth: "grin", thumb: this.still || now - this.overAt > GOODBYE_MS || since(this.overAt, 150, 2) ? "hi" : "out" };
      }
    }
  }

  /** Leans in to whoever speaks, a hand behind its ear: the louder, the further. */
  private ear(): Partial<Pose> {
    return { thumb: "cup", look: [-1, 0], tilt: this.still ? -2 : -1 - Math.round(clamp(this.lean * 1.4) * 2) };
  }

  /** Its mouth follows its voice, and its hand goes with the words that are said loudest. */
  private speaking(now: number, loud: number): Partial<Pose> {
    if (this.still) return { mouth: "talk", thumb: "out" };
    if (now - this.mouthAt >= MOUTH_MS) {
      const mouth: Mouth = loud < 0.16 ? "smile" : loud < 0.42 ? "o" : loud < 0.74 ? "talk" : "grin";
      if (mouth !== this.mouth) [this.mouth, this.mouthAt] = [mouth, now];
    }
    if (loud > 0.62 && this.quiet) this.gesture++;
    if (loud > 0.62 || loud < 0.34) this.quiet = loud < 0.34;
    const thumbs: ReadonlyArray<Thumb> = ["down", "out", "hi", "out"];
    return { mouth: this.mouth, thumb: thumbs[this.gesture % thumbs.length]!, tilt: this.gesture % 4 === 2 ? 1 : 0, stand: loud > 0.62 ? 1 : 0 };
  }

  /** What it does with a note, over whatever else it is at. */
  private errand(now: number): Partial<Pose> | undefined {
    for (const flight of this.flights) {
      const since = now - flight.at;
      if (flight.to === "desk" && since >= 0) {
        if (since < HAND.write) return { turn: 1, look: [0, 1], mouth: "tongue", thumb: "in", tilt: 0, stand: 0, legs: REST.legs };
        if (since < HAND.write + 140) return { turn: 1, tilt: -2, thumb: "hi", stand: -2 };
        if (since < HAND.write + 380) return { turn: 1, tilt: 3, thumb: "out", look: [1, -1], stand: 1 };
        if (since < HAND.write + HAND.fly) return { turn: 1, look: [1, -1] };
      }
      if (flight.to === "front") {
        const left = now - landsAt(flight);
        if (left > -HAND.fly * 0.8 && left < 0) return { turn: 1, look: [1, -1], eyes: "wide", thumb: "hi", tilt: 0 };
        if (left >= 0 && left < HAND.caught) return { turn: 1, look: [0, 1], eyes: "happy", thumb: "in", squash: left < 120 ? 2 : 0, tilt: 0 };
      }
    }
    return undefined;
  }

  private blinks(now: number): boolean {
    const turn = Math.floor(now / 3_700);
    const from = turn * 3_700 + hash(turn, 5) * 3_300;
    return now >= from && now < from + 130;
  }

  // ── The one at its desk ──────────────────────────────────────────────────

  private desk(now: number, look: SceneLook): void {
    const { field } = this;
    const at = this.atDesk(now);
    if (at !== "busy") this.busySince = now;
    const lit = at !== "resting" && this.stage !== "over";
    for (const x of [DESK.from + 4, DESK.to - 6]) field.rect(x, DESK.top + 3, 2, NEAR.y - DESK.top - 2, SKIN["M"]!);
    if (lit) {
      // The lamp's light, as far as it falls.
      for (let y = 36; y < DESK.top; y++) {
        const half = 3 + (y - 36) * 1.35;
        for (let x = Math.round(150 - half * 1.6); x <= 150 + half * 0.5; x++) field.put(x, y, LIGHT);
      }
    }
    field.run(DESK.from, DESK.to, DESK.top, SKIN["K"]!);
    field.run(DESK.from, DESK.to, DESK.top + 1, SKIN["S"]!);
    field.run(DESK.from, DESK.to, DESK.top + 2, SKIN["M"]!);
    this.lamp(lit);
    this.body(this.far(at, now), FAR.x, FAR.y);
    // Further away, so there is more air before it; with its lamp on it stands out.
    const air = lit ? 0.08 : 0.5;
    for (let y = 0; y < SCENE.height; y++) for (let x = DESK.from - 8; x < SCENE.width; x++) if (field.at(x, y) >>> 24 === 0xff) field.tint(x, y, look.page, air);
  }

  private far(at: AtDesk, now: number): Pose {
    switch (at) {
      case "resting":
        return this.still ? { ...REST, eyes: "blink" } : { ...REST, look: [0, 1], ...(this.blinks(now + 1_900) ? { eyes: "blink" } : {}) };
      case "catching": {
        const left = now - landsAt(this.flights.findLast(({ to }) => to === "desk")!);
        return left < 0 ? { ...REST, gape: true, thumb: "hi", eyes: "wide", look: [-1, -1], mouth: "grin", stand: left > -200 ? 2 : 0 } : { ...REST, eyes: "shut", mouth: "gulp", stand: -3, squash: 2 };
      }
      case "throwing": {
        const since = now - this.flights.findLast(({ to }) => to === "front")!.at;
        if (since < HAND.write - 220) return { ...REST, eyes: "happy", thumb: "in", look: [0, 1], squash: 1, stand: -2 };
        const winds = since < HAND.write - 90;
        return { ...REST, turn: -1, eyes: "happy", mouth: "grin", thumb: winds ? "up" : "out", tilt: winds ? 2 : -2 };
      }
      case "busy": {
        const reel = wayOf(this.glove, "edit");
        return this.still ? { ...REST, ...reel.frames[reel.still]!.pose } : poseAt(reel, now - this.busySince).pose;
      }
    }
  }

  private lamp(lit: boolean): void {
    const { field } = this;
    const steel = SKIN["N"]!;
    field.rect(154, DESK.top - 2, 7, 2, SKIN["K"]!);
    field.line(157, DESK.top - 3, 160, 42, steel);
    field.line(160, 42, 153, 34, steel);
    field.art(["...KKKK..", "..KRRRRK.", ".KRRRRRRK", "KRRRRRRRK", lit ? "KYJJJJYK." : "KNNNNNNK."], 145, 31, SKIN);
  }

  // ── Between them and the person ──────────────────────────────────────────

  private microphone(loud: number, look: SceneLook): void {
    // It lights up from below, as far as the voice is loud.
    const row = (index: number): Paint => (this.muted || this.stage === "over" ? SKIN["Z"]! : loud * 4.6 > 3.4 - index ? look.you : SKIN["A"]!);
    this.field.art(MICROPHONE, MIC, NEAR.y - MICROPHONE.length + 1, { ...SKIN, 0: row(0), 1: row(1), 2: row(2), 3: row(3) });
  }

  /** From the microphone to its ear. The voices run along it, the person's one way and its own the other, both at once if they talk at once. */
  private cord(doing: Doing, pose: Pose, now: number, sounds: Sounds, look: SceneLook): void {
    if (!look.cord) return;
    const from = { x: MIC + 9, y: NEAR.y - 4 };
    const frame = frameOf(pose);
    const to = pose.headset ? { x: NEAR.x - MIDDLE + LEFT - 4 + frame.shift(frame.palm + 4), y: NEAR.y - FRAME.ground + frame.palm + 6 } : { x: NEAR.x - 27, y: NEAR.y - 3 };
    const sag = pose.headset ? 5 : 2;
    const length = to.x - from.x;
    const alive = pose.headset && this.stage === "on";
    let last: number | undefined;
    for (let step = 0; step <= length; step++) {
      const along = step / length;
      if (this.stage === "away" && Math.abs(along - 0.5) < 0.09) {
        last = undefined;
        continue;
      }
      const yours = alive ? sounds.you.ago(along * CORD_MS, now) : 0;
      const its = alive && doing === "speaking" ? sounds.it.ago((1 - along) * CORD_MS, now) : 0;
      // Held at both ends.
      const free = Math.sin(Math.PI * along);
      const wave = this.still ? 0 : (Math.sin(step * 0.78 - now * 0.021) * yours + Math.sin(step * 0.78 + now * 0.021) * its) * 5.2 * free;
      const loud = Math.max(yours, its);
      const y = Math.min(NEAR.y, Math.round(lerp(from.y, to.y, along ** 1.5) + sag * free * (1 - loud * 0.7) + wave));
      const colour = loud < 0.05 ? look.cord : mix(look.cord, its > yours ? look.it : look.you, clamp(loud * 3));
      const [a, b] = last === undefined ? [y, y] : [Math.min(y, last), Math.max(y, last)];
      for (let row = a; row <= b + 1; row++) this.field.put(from.x + step, Math.min(NEAR.y, row), colour);
      last = y;
    }
  }

  /** What it is at itself comes up over its head. */
  private signs(doing: Doing, pose: Pose, now: number): void {
    const frame = frameOf(pose);
    const top = NEAR.y - FRAME.ground + Math.min(frame.cuff, frame.palm - 8) - (pose.headset ? 6 : 2);
    const over = NEAR.x + frame.shift(frame.cuff);
    const tool = this.stage === "on" ? this.tools.findLast(({ name }) => name === "web_search" || name === "background_work") : undefined;
    if (tool) {
      const up = this.still ? 1 : ease(now - tool.at, 0, 220);
      const beat = this.still ? 0 : Math.floor((now - tool.at) / 130);
      const art = tool.name === "web_search" ? GLOBE(beat) : CLIPBOARD(Math.floor(beat / 3));
      this.field.art(art.slice(0, Math.ceil(art.length * up)), over - (art[0]!.length >> 1), Math.round(top - art.length * up), SKIN);
      return;
    }
    if (doing !== "thinking") return;
    const beat = this.still ? 2 : Math.floor((now - this.stateAt) / 260) % 4;
    DOTS.slice(0, beat).forEach(([dx, dy], index) => this.field.rect(over + dx, top + dy, index ? 3 : 2, index ? 3 : 2, SKIN["Y"]!));
  }

  private fly(now: number): void {
    if (this.still || this.stage === "over") return;
    for (const flight of this.flights) {
      const since = now - flight.at;
      const out = flight.to === "desk";
      const near = { x: NEAR.x + 19, y: NEAR.y - 27 };
      const far = { x: FAR.x - 2, y: FAR.y - 33 };
      if (since >= 0 && since < HAND.write) {
        // The note, line after line; then it is folded.
        const at = out ? { x: near.x - 1, y: near.y + 6 } : { x: FAR.x - 20, y: FAR.y - 16 };
        const written = since / (HAND.write - 160);
        if (written < 1) this.field.art(NOTE(Math.floor(written * 4)), at.x, at.y, SKIN);
        else this.field.art(PLANES.level, at.x - 1, at.y + 1, SKIN, !out);
        continue;
      }
      const gone = (since - HAND.write) / HAND.fly;
      if (gone < 0 || gone >= 1) continue;
      const spot = (share: number) => {
        const s = out ? share : 1 - share;
        return { x: lerp(near.x, far.x, s), y: lerp(near.y, far.y, s) - Math.sin(Math.PI * s) * 19 };
      };
      // Quick off the hand, and slower where it comes in.
      const share = 1 - (1 - gone) ** 1.5;
      const [here, next] = [spot(share), spot(Math.min(1, share + 0.04))];
      for (let dot = 1; dot <= 4; dot++) {
        const behind = share - 0.05 - dot * 0.055;
        if (behind > 0) this.field.put(spot(behind).x, spot(behind).y, SKIN["Z"]!);
      }
      const rise = next.y - here.y;
      this.field.art(rise < -0.7 ? PLANES.up : rise > 0.7 ? PLANES.down : PLANES.level, here.x - 5, here.y - 4, SKIN, !out);
    }
  }

  // ── Paint ────────────────────────────────────────────────────────────────

  private body(pose: Pose, x: number, y: number): void {
    const drawn = paintPose(pose, false, this.glove.dress);
    for (let row = 0; row < FRAME.height; row++) for (let column = 0; column < FRAME.width; column++) this.frame.cells[row * FRAME.width + column] = this.inks.get(drawn.at(column, row)) ?? 0;
    this.field.stamp(this.frame, x - MIDDLE, y - FRAME.ground);
  }
}
