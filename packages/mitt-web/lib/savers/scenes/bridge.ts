import type { Glove } from "../../mitt/gloves";
import { clamp, ease, hash, lerp, noise, paint, paints, wrap, type Field, type Paint } from "../field";
import type { Hand } from "../hands";
import { hourAt } from "../light";
import { kindAt } from "../pieces";
import type { Moment, Scene, Show, Size } from "../scene";
import { kept, past, Worker, type Kept, type Spot, type Step } from "../worker";
import { emptyWare, ware, type Drink } from "./bar";
import { button, caller, chart, Deck, DESK, lever, mate, NIGHT, pad, PAPERS } from "./deck";
import { person, type Doing } from "./guests";
import { moggy } from "./moggy";
import { BEASTS, CALLERS, nameOf, Outlook, SIGHTS, VOICES, type Star } from "./outlook";
import { steam } from "./roofs";

// One is the captain. There isn't much to do: one points ahead, and the ship
// goes there. In between somebody calls, or wants something signed, or the
// ship flies through a lot of stones; there is tea, and a cat, and a button
// one had better not press.

const DAY = 420;
const WHITE = paint("#ffffff");
const GLITTER = paints("#ffffff", "#ffe9a0", "#a0f0ff", "#ffc0e8") as [Paint, Paint, Paint, Paint];

type Job = "go" | "hail" | "rocks" | "beast" | "tea" | "sign" | "cat" | "button";
const JOBS: ReadonlyArray<Job> = ["hail", "tea", "rocks", "sign", "beast", "cat", "go", "button"];
const [CUP, PAD]: readonly [Spot, Spot] = [[-24, 10], [0, -20]];
/** Where the officer holds it out. */
const HANDED: Spot = [548, -14];
const CHAIR: ReadonlyArray<Doing> = ["type", "type", "stand", "type"];

class Captain extends Worker<"heart" | "paper" | "glitter"> {
  private deck: Deck;
  /** Which ship one is captain of: out of all of them, that is not always the same. */
  private ship: number;
  private since = 0;
  private flash = 0;
  private readonly out: Outlook;
  protected override readonly sway = 7;
  protected override readonly quick = 2;

  private steps: number | undefined;
  private edits = 0;
  private fresh = 0;
  private number: number;
  private doing: Job | "none" = "none";
  private rest = 2.5;

  /** Which star one is at, and how many steps had been made when one set out for it. */
  private star: number;
  private came = 0;
  private last = 0;

  private readonly tools: { cup: Kept; pad: Kept } = { cup: kept(DESK.cup), pad: kept(HANDED) };
  private readonly tea: Drink;
  /** How much of the cup is there yet. */
  private there = 0;
  private hot = 0;
  private push = 0;
  private lid = 0;
  private down = 0;
  private party = 0;
  private dances = false;
  private alarm = 0;
  private red = false;
  private lean = 0;
  private leans = 0;
  private rings = false;
  private talks: { who: "caller" | "officer" | number; until: number } | undefined;
  private officer: { who: number; x: number; goes: boolean; paper: number } | undefined;
  private signed = 0;
  private cat: { x: number; leaves: boolean; pleased: boolean } | undefined;
  /** They have turned round to one, until then. */
  private stares = 0;
  private glad = 0;
  private door = 0;
  private walker: { who: number; since: number; next: number };
  private chat = 6;

  constructor(size: Size, glove: Glove, seed: number, day?: number) {
    const { width, height } = size;
    const wide = width > height;
    const edge = Math.round(height * (wide ? 0.64 : 0.66));
    const [low, high] = [Math.min(400, width / 2 - 50), Math.max(400, 760 - width / 2)];
    super({
      size, glove, seed, edge,
      day: day ?? hash(seed, 1),
      cams: [low, high, 400],
      from: 380,
      errands: [
        { mood: "watch", for: 6, at: 392, odds: 2 },
        { mood: "wiggle", for: 4, at: 420, odds: 1 },
        { mood: "habit", for: 4, at: 372, odds: 1.4 },
        { mood: "perch", for: 7, at: 432, odds: 1.4 },
        { mood: "flag", for: 5, at: 400, odds: 1 },
        { mood: "yoyo", for: 6, at: 366, odds: 1.2 },
        { mood: "read", for: 6, at: 440, odds: 1 },
        { mood: "stretch", for: 3, odds: 1 },
      ],
    });
    this.star = Math.floor(hash(seed, 2) * 500);
    this.ship = Math.floor(hash(seed, 23) * 90);
    this.deck = this.build();
    this.out = new Outlook(this.deck.screen.wide, this.deck.screen.high, this.starAt(this.star));
    this.number = Math.floor(hash(seed, 21) * 64);
    this.walker = { who: Math.floor(hash(seed, 22) * 60), since: -99, next: 11 };
    this.tea = emptyWare("mug", paint("#f2e8d2"));
    this.tea.layers.push({ colour: paint("#b8642c"), share: 0.86 });
  }
  private build(): Deck {
    const { size, edge, seed, cams } = this;
    return new Deck(size.width, size.height, edge, seed, this.ship, Math.ceil(Math.max(400 - cams[0], cams[1] - 400) * 0.5) + 24);
  }
  private starAt(number: number): Star {
    const seed = this.seed * 91 + number * 13 + 7;
    return { seed, sight: SIGHTS[kindAt(number, SIGHTS.length, this.seed + 4)]!, name: nameOf(seed) };
  }

  // ── What is to be done ──────────────────────────────────────────────────

  private watch(long: number, look = 400): Step {
    return { long, look, run: () => this.palms() };
  }
  private stare(seconds: number): void {
    this.stares = Math.max(this.stares, this.t + seconds);
  }
  private speak(who: "caller" | "officer" | number, seconds: number, side: number, high: number, kind: "order" | "thanks" | "laugh" = "order"): void {
    this.talks = { who, until: this.t + seconds };
    this.said.push([kind, { step: Math.floor(this.t * 3), high, side, long: seconds, loud: 0.9 }]);
  }
  /** One of the lamps on what one is called with. */
  private answer(which: 0 | 2, then: () => void): Step {
    const [x, y] = DESK.call;
    return {
      long: 1.3, look: 372, nod: 0.3,
      run: (share, was) => {
        this.palms(1);
        const press = ease(share, 0.44, 0.56) - ease(share, 0.62, 0.76);
        if (share < 0.8) this.aim("left", x - 22 + which * 14 + 6, y + 40 - press * 7, "point", 0.1, 1.5);
        else this.palms();
        if (!past(0.56, share, was)) return;
        this.hear("switch", x, { loud: 0.7 });
        then();
      },
    };
  }

  /** Ahead with it. */
  private ahead(): Step {
    const [x, y] = DESK.lever;
    return {
      long: 3, look: 392, nod: 0.12,
      run: (share, was) => {
        this.palms(1, 1);
        this.push = ease(share, 0.52, 0.74);
        this.aim("left", x + 2, y + lerp(14, -30, this.push) + 16, share < 0.12 ? "wide" : "fist", 0.1, 1.3);
        // Not before one has said where to.
        if (share > 0.2 && share < 0.86) this.aim("right", 418, 8 - ease(share, 0.36, 0.5) * 16, "point", -0.5, 1.7);
        else this.palms(1);
        if (past(0.2, share, was)) this.stare(0.9);
        if (past(0.54, share, was)) this.hear("latch", x);
        if (!past(0.7, share, was)) return;
        this.said.push(["warp", { loud: 1 }]);
        this.star++;
        this.out.show("warp");
        this.leans = 0;
      },
    };
  }
  private fly(): Step {
    return {
      long: 5.2, look: 400,
      run: (share, was) => {
        this.palms(1);
        // Whoever goes so fast comes out in another world now and then: there it all is the same, but for how it looks.
        if (past(0.5, share, was)) this.slip();
        const [x, y] = DESK.lever;
        this.aim("left", x + 2, y - 14, "fist", 0.1);
      },
    };
  }
  /** Into another world, unless one has only just come to this one. */
  private slip(): void {
    if (this.t - this.since < 150) return;
    this.since = this.t;
    this.ship++;
    this.deck = this.build();
    this.flash = 1;
    this.stare(2.4);
    this.said.push(["chime", { step: 7, loud: 0.8 }], ["thud", { loud: 0.6 }]);
  }
  private stop(): Step {
    const [x, y] = DESK.lever;
    return {
      long: 2.2, look: 400,
      run: (share, was) => {
        this.palms(share < 0.6 ? 1 : 0);
        this.push = 1 - ease(share, 0.1, 0.4);
        if (share < 0.6) this.aim("left", x + 2, y + lerp(14, -30, this.push) + 16, "fist", 0.1, 1.4);
        if (!past(0.36, share, was)) return;
        this.said.push(["swoosh", { loud: 0.9 }], ["chime", { step: 4, loud: 0.5 }]);
        this.out.arrive(this.starAt(this.star));
        this.out.show("cruise");
        this.glad = this.t + 3.4;
      },
    };
  }
  private good(): Step {
    return {
      long: 1.5, look: 400,
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", 456, 40, share > 0.2 ? "good" : "easy", -0.2, 1.2);
        if (past(0.3, share, was)) {
          this.stare(1.8);
          this.glad = this.t + 2;
        }
      },
    };
  }

  /** Somebody is on the screen, and has a lot to say. */
  private listen(long: number, high: number): Step {
    return {
      long, look: 400,
      run: (share, was) => {
        this.palms();
        if (past(0.06, share, was)) this.speak("caller", long * 0.4, 0, high);
        if (past(0.55, share, was)) this.speak("caller", long * 0.36, 0, high);
      },
    };
  }
  private reply(): Step {
    return {
      long: 2.6, look: 400,
      run: (share, was) => {
        this.palms(1, 1);
        const talk = share * 9;
        this.aim("left", 336 - Math.sin(talk) * 7, 46 - Math.max(0, Math.sin(talk)) * 13, "wide", -0.1, 1.5);
        this.aim("right", 464 + Math.sin(talk + 1.4) * 7, 46 - Math.max(0, Math.sin(talk + 1.4)) * 13, "wide", 0.1, 1.5);
        if (past(0.12, share, was)) this.said.push(["hello", {}]);
        if (past(0.6, share, was)) this.said.push(["giggle", { loud: 0.7 }]);
      },
    };
  }
  private bye(high: number): Step {
    return {
      long: 2.4, look: 400,
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", 462 + Math.sin(this.t * 12) * 9, -2, "wide", Math.sin(this.t * 12) * 0.2, 1.8);
        if (past(0.1, share, was)) this.speak("caller", 1, 0, high, this.number % 2 ? "laugh" : "thanks");
      },
    };
  }

  /** Red light, and all of it shakes. */
  private gasp(): Step {
    return {
      long: 1.1, look: 400,
      run: (share, was) => {
        this.palms(1, 1);
        this.aim("left", 338, 6, "wide", 0, 2.6);
        this.aim("right", 462, 6, "wide", 0, 2.6);
        if (past(0.02, share, was) || was === 0) {
          this.out.show("rocks");
          this.red = true;
          this.said.push(["alarm", { loud: 0.9 }]);
        }
      },
    };
  }
  private hold(): Step {
    return {
      long: 9.5, look: 400,
      run: (share, was) => {
        this.palms(1, 1);
        // First to one side, then to the other, and everybody with it.
        this.leans = share > 0.95 ? 0 : Math.sin(share * 19) > 0 ? 1 : -1;
        const points = share > 0.34 && wrap(share * 3.1, 1) < 0.5;
        this.aim("left", 332 + this.lean * 10, 72, "fist", 0.05, 2);
        if (points) this.aim("right", 440 + this.leans * 34, 4, "point", this.leans * 0.45 - 0.3, 2.2);
        else this.aim("right", 468 + this.lean * 10, 72, "fist", -0.05, 2);
        for (const at of [0.2, 0.44, 0.68, 0.9]) if (past(at, share, was)) this.said.push(["alarm", { loud: 0.55 }]);
        for (const at of [0.38, 0.7]) if (past(at, share, was)) this.said.push(["blip", { kind: 6, loud: 0.9 }]);
      },
    };
  }
  private phew(): Step {
    return {
      long: 2.2, look: 400,
      run: (share, was) => {
        this.palms(0, 1);
        // Across one's brow.
        this.aim("right", lerp(486, 392, ease(share, 0.2, 0.7)), share < 0.75 ? 6 : 60, "flat", -0.9, 1.4);
        if (!past(0.04, share, was)) return;
        this.red = false;
        this.leans = 0;
        this.out.show("cruise");
        this.glad = this.t + 2.5;
        this.stare(1.6);
        this.said.push(["quindar", { kind: 1, loud: 0.8 }]);
      },
    };
  }

  /** It is larger than one thought. */
  private marvel(): Step {
    const { beast } = this.out;
    return {
      long: 17.4, look: 400,
      run: (share, was) => {
        const at = share * 17.4;
        const waves = at > 9 && at < 12.5;
        this.palms(0, 1);
        if (waves) this.aim("right", 466 + Math.sin(this.t * 10) * 10, 4, "wide", Math.sin(this.t * 10) * 0.22, 1.8);
        else if (at > 2.6 && at < 5.4) this.aim("right", 430, 0, "point", -0.4, 1.4);
        else this.palms();
        const noise = beast === "whale" ? "whale" : beast === "cat" ? "cat" : beast === "jelly" ? "bubble" : "chime";
        for (const [index, when] of [2.4, 6.4, 8.2, 11.6].entries()) if (past(when / 17.4, share, was)) this.said.push([noise, { step: index * 2, loud: 0.9 }]);
        if (past(2.6 / 17.4, share, was)) this.stare(1.4);
        if (beast === "cat" && past(7.7 / 17.4, share, was)) this.said.push(["thud", { loud: 1 }]);
        if (past(0.99, share, was)) this.out.show("cruise");
      },
    };
  }

  /** It is made of nothing, and very hot. */
  private order(on: boolean): Step {
    const [x, y] = DESK.cup;
    return {
      long: 2.2, look: 452, nod: 0.3,
      run: (share, was) => {
        this.palms(0, 1);
        if (share < 0.42) this.aim("right", x + 4, y + 38 - (ease(share, 0.26, 0.34) - ease(share, 0.36, 0.42)) * 8, "point", 0, 1.8);
        else this.palms();
        if (past(0.34, share, was)) {
          this.hear("blip", x, { kind: 3 });
          this.hear("quindar", x, { loud: 0.7, kind: on ? 0 : 1 });
        }
        const done = ease(share, 0.36, 0.9);
        this.there = on ? done : 1 - done;
        if (on) this.hot = done;
        if (share > 0.36 && share < 0.9) this.glitter(x, y);
      },
    };
  }
  private glitter(x: number, y: number): void {
    if (this.crumbs.length > 60) return;
    const some = Math.floor(this.t * 60);
    this.crumbs.push({ x: x + (hash(some, 1) - 0.5) * 32, y: y - hash(some, 2) * 26, vx: 0, vy: -210, left: 0.3 + hash(some, 3) * 0.4, floor: 200, colour: GLITTER[some & 3]!, kind: "glitter" });
  }
  private sip(): Step {
    const [x, y] = DESK.cup;
    return {
      long: 5.6, look: 440,
      run: (share, was) => {
        this.palms(0, 1);
        if (share < 0.16) this.aim("right", x + 24, y - 8, "hold", 0, 1.6);
        if (past(0.15, share, was)) {
          this.give(this.tools.cup, "right", CUP);
          this.hear("cup", x, { loud: 0.4 });
        }
        if (share < 0.16) return;
        const up = ease(share, 0.18, 0.32) - ease(share, 0.72, 0.82);
        if (share < 0.86) this.aim("right", lerp(x + 24, this.cam + 34, up), lerp(y - 12, 34, up), "hold", -0.24 * up, 1.4);
        for (const at of [0.38, 0.56]) if (past(at, share, was)) this.hear("sip", x, { loud: 1 });
        this.nod = up * -0.25;
        if (past(0.92, share, was)) {
          this.give(this.tools.cup, DESK.cup, CUP);
          this.hear("cup", x, { loud: 0.7 });
        }
        if (share > 0.84) this.aim("right", x + 24, y - 10, share < 0.93 ? "hold" : "easy", 0, 1.5);
      },
    };
  }

  /** Somebody comes with something. */
  private visit(): Step {
    return {
      long: 5.4, look: 446,
      run: (share, was) => {
        this.palms();
        if (past(0.42, share, was)) this.speak("officer", 1.8, 0.4, mate(this.officer!.who).voice);
      },
    };
  }
  private takePad(): Step {
    const [x, y] = HANDED;
    return {
      long: 1.7, look: 440,
      run: (share, was) => {
        this.palms(0, 1);
        if (share < 0.5) this.aim("right", x + 14, y + 26, "hold", 0, 1.6);
        if (past(0.5, share, was)) {
          this.give(this.tools.pad, "left", PAD);
          this.hear("tap", x, { loud: 0.4 });
        }
        if (share >= 0.5) this.aim("left", 392, 66, "flat", 0.3, 1.5);
      },
    };
  }
  private sign(): Step {
    return {
      long: 3.6, look: 412, nod: 0.5,
      run: (share, was) => {
        this.palms(1, 1);
        this.aim("left", 392, 66, "flat", 0.3);
        this.signed = ease(share, 0.26, 0.76);
        const at = this.signed * 30;
        const busy = share > 0.24 && share < 0.78;
        this.aim("right", 392 - 19 + at * 1.05 + 20, 66 - 14 + 24 + (busy ? Math.sin(at * 1.1) * 4 : -6), "pinch", -0.1, 2.6);
        if (past(0.26, share, was)) this.said.push(["scratch", { loud: 1 }]);
        if (past(0.88, share, was)) this.said.push(["blip", { kind: 1, loud: 0.8 }]);
      },
    };
  }
  private backWithIt(): Step {
    const [x, y] = HANDED;
    return {
      long: 1.9, look: 440,
      run: (share, was) => {
        this.palms(1);
        if (share < 0.62) this.aim("left", x - 8, y + 22, "flat", 0.2, 1.4);
        else this.palms();
        if (past(0.6, share, was)) {
          this.give(this.tools.pad, HANDED, PAD);
          this.speak("officer", 0.9, 0.4, mate(this.officer!.who).voice, "thanks");
          this.glad = this.t + 2;
        }
        if (past(0.98, share, was)) this.officer!.goes = true;
      },
    };
  }

  /** It decides by itself when it wants to be petted. */
  private stroke(): Step {
    const [x, y] = DESK.cat;
    return {
      long: 7.4, look: 340,
      run: (share, was) => {
        this.palms(1);
        const { cat } = this;
        if (past(0.02, share, was)) this.said.push(["cat", { loud: 0.5, side: -0.6 }]);
        const near = cat && Math.abs(cat.x - x) < 2;
        if (!near || share > 0.9) {
          this.palms();
          return;
        }
        const goes = Math.sin(this.t * 2.7);
        this.aim("left", x + 52 + goes * 9, y + 6 - Math.abs(goes) * 5, "flat", -0.7, 1.5);
        if (!cat.pleased) {
          cat.pleased = true;
          this.hear("purr", x, { long: 4 });
        }
        if (Math.floor(share * 11) !== Math.floor(was * 11)) this.crumbs.push({ x: x + (hash(Math.floor(share * 11), 4) - 0.5) * 24, y: y - 62, vx: 4, vy: -16, left: 1.6, floor: 900, colour: paint("#ff7a9a"), kind: "heart" });
      },
    };
  }

  /** One only wants to look at it. */
  private near(): Step {
    const [x, y] = DESK.button;
    return {
      long: 4.6, look: 474, nod: 0.25,
      run: (share, was) => {
        this.palms(0, 1);
        const at = [0.1, 0.3, 0.44].filter((from) => share > from).length;
        // Closer and closer, until they look.
        if (share < 0.56) this.aim("right", x + [60, 40, 28, 19][at]!, y + [46, 40, 34, 29][at]!, at ? "point" : "easy", Math.sin(this.t * 20) * 0.03, 1);
        else if (share < 0.86) this.aim("right", x - 40, 66, "easy", Math.sin(this.t * 5) * 0.12, 2.6);
        else this.aim("right", x + 14, y + 26, "pinch", 0, 2.4);
        if (past(0.54, share, was)) {
          this.stare(1.1);
          this.said.push(["squeak", { loud: 0.6, side: -0.2 }]);
        }
      },
    };
  }
  private pressIt(on: boolean): Step {
    const [x, y] = DESK.button;
    return {
      long: on ? 1.7 : 1.5, look: 474, nod: 0.25,
      run: (share, was) => {
        this.palms(0, 1);
        this.lid = on ? ease(share, 0.02, 0.3) : 1 - ease(share, 0.62, 0.9);
        const hit = ease(share, 0.44, 0.54) - ease(share, 0.6, 0.72);
        this.aim("right", x + 4, share < 0.34 && on ? lerp(y + 26, y - 4, this.lid) : y + 28 - hit * 12, share < 0.34 && on ? "pinch" : "flat", 0, 2.6);
        this.down = hit;
        if (past(0.06, share, was) && on) this.hear("latch", x);
        if (past(0.54, share, was)) {
          this.hear("switch", x, { loud: 1 });
          this.dances = on;
          if (on) this.stare(0.8);
        }
      },
    };
  }
  private dance(): Step {
    return {
      long: 11, look: 400,
      run: (share, was) => {
        this.palms(1, 1);
        const beat = this.t * 6;
        this.aim("left", 336 + Math.sin(beat / 2) * 16, 34 - Math.max(0, Math.sin(beat)) * 20, "point", Math.sin(beat / 2) * 0.3, 2);
        this.aim("right", 464 + Math.sin(beat / 2) * 16, 34 - Math.max(0, -Math.sin(beat)) * 20, "point", Math.sin(beat / 2) * 0.3, 2);
        const [now, before] = [share * 44, was * 44].map(Math.floor) as [number, number];
        if (now !== before) this.said.push([now % 4 === 0 ? "bell" : now % 2 ? "marble" : "chime", { step: [0, 2, 4, 5, 7, 4, 2, 9][now % 8]!, loud: 0.6 }]);
        if (now !== before && now % 2 === 0) this.said.push(["thud", { loud: 0.4 }]);
        for (let bit = 0; bit < 2; bit++) {
          const some = Math.floor(this.t * 60) * 2 + bit;
          this.crumbs.push({ x: this.cam + (hash(some, 1) - 0.5) * this.size.width, y: -this.edge - 4, vx: (hash(some, 2) - 0.5) * 30, vy: 40 + hash(some, 3) * 40, left: 2.4, floor: 900, colour: GLITTER[some & 3]!, kind: "paper" });
        }
      },
    };
  }

  private plan(job: Job): Step[] {
    const which = Math.floor(this.number / JOBS.length);
    switch (job) {
      case "go":
        this.came = this.steps ?? 0;
        return [this.ahead(), this.fly(), this.stop(), this.good()];
      case "hail": {
        this.out.caller = CALLERS[kindAt(which, CALLERS.length, this.seed + 8)]!;
        const high = VOICES[this.out.caller];
        this.rings = true;
        return [this.watch(1.5), this.answer(0, () => ((this.rings = false), this.out.show("hail"))), this.listen(5, high), this.reply(), this.listen(3.4, high), this.bye(high), this.answer(2, () => this.out.show("cruise"))];
      }
      case "rocks":
        return [this.gasp(), this.hold(), this.phew()];
      case "beast":
        this.out.beast = BEASTS[kindAt(which, BEASTS.length, this.seed + 9)]!;
        this.out.show("beast");
        return [this.marvel(), this.good()];
      case "tea":
        return [this.order(true), this.sip(), this.sip(), this.order(false)];
      case "sign":
        this.officer = { who: this.number * 3 + 1, x: 860, goes: false, paper: kindAt(which, PAPERS.length, this.seed + 10) };
        this.signed = 0;
        return [this.visit(), this.takePad(), this.sign(), this.backWithIt()];
      case "cat":
        this.cat = { x: this.cams[0] - this.size.width / 2 - 30, leaves: false, pleased: false };
        return [this.stroke()];
      case "button":
        return [this.near(), this.pressIt(true), this.dance(), this.pressIt(false), this.watch(1.6)];
    }
  }

  /** The captain is away for long: all that was begun is let be, and those who are there fly on by themselves. */
  private alone(dt: number): void {
    const was = this.waits;
    this.waits = this.called ? was + dt : 0;
    if (past(14, this.waits, was)) {
      this.step = undefined;
      this.job = [];
      this.doing = "none";
      Object.assign(this.tools.cup, { at: DESK.cup, slip: [0, 0] });
      Object.assign(this.tools.pad, { at: HANDED, slip: [0, 0] });
      [this.there, this.push, this.lid, this.down, this.leans, this.red, this.dances, this.rings] = [0, 0, 0, 0, 0, false, false, false];
      if (this.officer) this.officer.goes = true;
      if (this.cat) this.cat.leaves = true;
      this.out.show("cruise");
    }
    if (this.waits < 14) {
      // Back in the middle of it: then one sees where they have got to.
      if (this.out.shows === "warp" && !this.step && !this.job.length && !this.called) this.job = [this.stop()];
      return;
    }
    const [now, before] = [wrap(this.waits - 14, 58), wrap(this.waits - 14 - dt, 58)];
    if (past(30, now, before)) {
      this.star++;
      this.out.show("warp");
      this.said.push(["warp", { loud: 0.8 }]);
    }
    if (past(33, now, before)) this.slip();
    if (past(36, now, before)) {
      this.out.arrive(this.starAt(this.star));
      this.out.show("cruise");
      this.said.push(["swoosh", { loud: 0.7 }]);
    }
  }
  private waits = 0;

  private labour(dt: number): void {
    if (this.off) return;
    if (this.breaks(false)) {
      this.doing = "none";
      return;
    }
    if (this.carryOn(dt, 1)) return;
    if (this.doing === "cat" && this.cat) this.cat.leaves = true;
    this.atRest();
    this.doing = "none";
    this.rest -= dt;
    if (this.rest > 0 || this.officer) return;
    this.rest = 1.8 + hash(this.number, 5) * 3;
    // The way there is done step by step: once there are enough of them, one goes on.
    if ((this.steps ?? 0) > this.came && this.t - this.last > 46) this.doing = "go";
    else {
      this.number++;
      if (this.number % 5 === 0) return this.takeBreak(13 + hash(this.number, 6) * 9);
      this.doing = JOBS[kindAt(this.number, JOBS.length, this.seed)]!;
    }
    if (this.doing === "go") this.last = this.t;
    this.job = this.plan(this.doing);
  }

  // ── Time ────────────────────────────────────────────────────────────────

  go(moment: Moment): void {
    const { dt, work } = moment;
    this.t += dt;
    this.at += dt / DAY;
    if (this.steps !== undefined && work.steps > this.steps) this.said.push(["blip", { kind: 0, loud: 0.5 }]);
    this.steps = work.steps;
    if (work.edits > this.edits && this.t > dt * 1.5) {
      this.fresh = 1;
      this.said.push(["blip", { kind: 2, loud: 0.8 }]);
    }
    this.edits = work.edits;
    this.fresh = Math.max(0, this.fresh - dt * 0.7);
    this.flash = Math.max(0, this.flash - dt * 0.8);
    this.gone = clamp(this.gone + (this.called ? dt : -dt) * 3.4);
    this.wave = Math.max(0, this.wave - dt);
    this.alone(dt);
    this.labour(dt);
    this.follow(dt, [this.tools.cup, this.tools.pad]);
    this.scatter(dt);
    this.out.lean = this.lean;
    this.out.talks = this.talks?.who === "caller";
    this.out.go(dt, this.starAt(this.star));
    this.others(dt);
    if (this.pause && this.pause.off === undefined && !this.called) this.me.go(moment);
    this.tell(moment);
  }

  /** Those who are there, too. */
  private others(dt: number): void {
    const { t } = this;
    this.alarm = clamp(this.alarm + (this.red ? dt : -dt) * 2.2);
    this.party = clamp(this.party + (this.dances ? dt : -dt) * 1.1);
    this.lean += (this.leans - this.lean) * Math.min(1, dt * 3.2);
    this.hot = Math.max(0, this.hot - dt * 0.02);
    if (this.rings && Math.floor(t * 1.6) !== Math.floor((t - dt) * 1.6)) this.hear("blip", DESK.call[0], { kind: 5, loud: 1 });
    if (this.talks && t > this.talks.until) this.talks = undefined;

    const { officer, cat, walker } = this;
    if (officer) {
      const to = officer.goes ? 880 : HANDED[0] + 26;
      const gap = to - officer.x;
      officer.x += Math.sign(gap) * Math.min(Math.abs(gap), 105 * dt);
      if (officer.goes && Math.abs(gap) < 1) this.officer = undefined;
    }
    if (cat) {
      const to = cat.leaves ? this.cams[0] - this.size.width / 2 - 40 : DESK.cat[0];
      const gap = to - cat.x;
      cat.x += Math.sign(gap) * Math.min(Math.abs(gap), 74 * dt);
      if (cat.leaves && Math.abs(gap) < 1) this.cat = undefined;
    }

    // Now and then somebody only goes through.
    if (t > walker.next && !this.red) Object.assign(walker, { who: walker.who + 1, since: t, next: t + 26 + hash(walker.who, 7) * 30 });
    const near = officer && !officer.goes && officer.x > 760;
    const opens = t - walker.since < 1.5 || near;
    if (opens && this.door === 0 && this.inside > 0.8) this.said.push(["swoosh", { side: 0.6, loud: 0.6 }]);
    this.door = clamp(this.door + (opens ? dt : -dt) * 2.6);

    this.chat -= dt;
    if (this.chat > 0 || this.talks || this.red || this.out.shows === "hail") return;
    this.chat = 9 + hash(Math.floor(t), 31) * 15;
    const who = Math.floor(hash(Math.floor(t), 32) * 4);
    this.speak(who, 1.4, [-0.25, 0.25, -0.7, 0.7][who]!, 0.8 + hash(who, 33) * 0.5);
  }

  // ── The picture ─────────────────────────────────────────────────────────

  paint(field: Field, away: boolean): void {
    this.called = away;
    const { t, size, edge, deck, out, drop } = this;
    const { width, height } = size;
    const night = hourAt(this.at).night * (1 - this.party * 0.4);
    const cam = clamp(this.cam, this.cams[0], this.cams[1]);
    const flies = out.shows === "warp" ? 1 : 0;
    const hard = Math.max(this.alarm * 0.5, out.shook > 0 ? out.shook * 3.4 : 0, flies * 0.9);
    const shake: Spot = [this.lean * -7 + (noise(t * 13, 5) - 0.5) * hard * 3, (noise(t * 15, 9) - 0.5) * hard * 3];
    const stares = t < this.stares;
    const glad = t < this.glad;
    const party = this.party > 0.4;
    const talker = typeof this.talks?.who === "number" ? this.talks.who : -1;
    const doing = CHAIR.map((what, one): Doing => (party ? "wave" : glad && !stares ? (one % 2 ? "wave" : "type") : this.red ? "type" : out.shows === "beast" ? (one === 1 ? "phone" : "stand") : one === 0 && wrap(t, 31) > 24 ? "cup" : talker === one ? "talk" : what));
    const share = (t - this.walker.since) / 9;
    deck.paint(field, out.paint(this.alarm), {
      t, side: (cam - 400) * 0.5, shake, night, alarm: this.alarm, party: this.party, steps: this.steps ?? 0, lean: this.lean, doing, glad, door: this.door, low: edge + 30 + drop,
      turned: [0, 1, 2, 3].map((one) => stares || (party && one % 2 === Math.floor(t) % 2) || (talker === one && one < 2 && wrap(t, 2) < 1.4)),
      talks: [0, 1, 2, 3].map((one) => talker === one && Math.sin(t * 17) > 0),
      ...(share > 0 && share < 1 ? { passes: { who: this.walker.who, share } } : {}),
    });

    if (this.officer) this.guest(field, this.officer, night);
    if (drop < height * 0.85) this.desk(field, cam, night, away, shake);
    if (this.flash > 0) field.veil(WHITE, ease(this.flash));
    if (this.alarm > 0) for (const side of [0, width]) field.glow(side, height, width * 0.34, paint("#ff3a28"), this.alarm * (0.3 + 0.3 * Math.sin(t * 6.2)));
  }

  private guest(field: Field, { who, x, goes, paper }: NonNullable<Captain["officer"]>, night: number): void {
    const { t, tools, drop } = this;
    const [px, foot] = [this.sx(x), this.edge + 96 - this.bow * 12];
    const comes = Math.abs(x - HANDED[0] - 26) > 1;
    const talks = this.talks?.who === "officer" && Math.sin(t * 17) > 0;
    const has = typeof tools.pad.at !== "string";
    person(field, mate(who), px, foot, 13.5, { turn: comes ? (goes ? 1 : -1) : -1, ...(comes ? { walk: x / 34 } : {}), doing: has && !goes ? "read" : t < this.glad ? "wave" : "stand", talks, glad: t < this.glad, blink: wrap(t, 3.3) < 0.13, t, wash: NIGHT, share: night * 0.34 });
    // What it brings, it holds before it.
    if (has) pad(field, comes ? px - 24 : this.sx(tools.pad.at[0] as number) + tools.pad.slip[0], (comes ? foot - 84 : this.sy(tools.pad.at[1] as number) + tools.pad.slip[1]) + drop * 0, paper, this.signed, this.signed >= 1);
  }

  /** The desk, the hands, and all that is on it. */
  private desk(field: Field, cam: number, night: number, away: boolean, shake: Spot): void {
    const { t, tools, hands, drop, officer } = this;
    const lean = Math.round(this.bow * 20 - drop - shake[1] * 0.5);
    this.deck.under(field, cam, lean, night);
    const at = ([x, y]: Spot): Spot => [Math.round(this.sx(x)), Math.round(this.edge + y - lean)];
    if (this.cat) {
      const { x, leaves, pleased } = this.cat;
      const sits = Math.abs(x - DESK.cat[0]) < 1;
      moggy(field, ...at([x, DESK.cat[1]]), t, { way: sits ? 0 : leaves ? -1 : 1, pleased: pleased && !leaves, coat: "smoke", size: 1.7 });
    }
    caller(field, ...at(DESK.call), t, this.rings, this.out.shows === "hail");
    chart(field, ...at(DESK.chart), t, this.edits, this.seed, this.star, this.fresh);
    lever(field, ...at(DESK.lever), this.push, this.deck.trim);
    button(field, ...at(DESK.button), this.lid, this.down, t);

    const { cup } = tools;
    const [hx, hy] = at(DESK.cup);
    if (this.there > 0 && this.there < 1) {
      field.glow(hx, hy - 10, 26, GLITTER[2], Math.sin(this.there * Math.PI) * 0.9);
      for (let beam = 0; beam < 9; beam++) field.rect(hx - 16 + beam * 4, hy - 34 + wrap(beam * 13 + t * 60, 30), 1, 7, GLITTER[beam & 3]!);
    }
    const under = this.under(away);
    const mug = () => {
      const [x, y] = this.placeOf(cup, CUP);
      const held = typeof cup.at === "string";
      const down = held ? under : drop;
      const up = held ? clamp((60 - (this.aims.right.y - 34)) / 60) : 0;
      ware(field, this.tea, x, y + down, { size: 1, tip: up * 0.4, t });
      if (this.hot > 0.1) steam(field, x, y - 18 + down, t, { count: 5, high: 22, wide: 3 });
    };
    if (this.there > 0.55 && typeof cup.at !== "string") mug();

    for (const { x, y, colour, left, kind } of this.crumbs) if (kind === "glitter") field.rect(this.sx(x), this.sy(y) + drop, left > 0.3 ? 2 : 1, 2, colour);
    if (night > 0.05) field.glow(this.size.width / 2 + (400 - cam) * 0.9, this.edge + 44 - lean, 120, paint("#8ae0f0"), night * 0.4, 0.5);
    if (this.pause && !away) this.me.paint(field, this.meAt + drop, { x: this.sx(this.me.x) });

    const { left, right } = hands;
    const inIt = (hand: Hand, which: "left" | "right") => () => {
      if (cup.at === which) mug();
      if (tools.pad.at !== which) return;
      const [x, y] = this.placeOf(tools.pad, PAD);
      pad(field, Math.round(x), Math.round(y + under), officer?.paper ?? 0, this.signed, this.signed >= 1);
      void hand;
    };
    this.grip(field, left, under, inIt(left, "left"));
    this.grip(field, right, under, inIt(right, "right"));
    for (const { x, y, colour, left: more, kind } of this.crumbs) {
      const [cx, cy] = [this.sx(x), this.sy(y) + drop];
      if (kind === "heart") for (const [dx, dy] of [[-1, 0], [1, 0], [0, 1], [-1, 1], [1, 1], [0, 2], [-2, 0], [2, 0]] as const) field.put(cx + dx * 1.4, cy + dy * 1.4, colour);
      else if (kind === "paper") field.rect(cx + Math.sin(t * 6 + x) * 4, cy, Math.sin(t * 9 + x) > 0 ? 3 : 1, more > 0.3 ? 2 : 1, colour);
    }
  }
}

export const BRIDGE = {
  id: "bridge",
  name: "Ahead, please",
  about: "The bridge of a starship, from the captain's chair: point ahead and it goes, take a call from a duck, sign for the cake, mind the rocks, and leave that button alone. Now and then one comes out in another universe, where everything has another colour.",
  work: "Every step lights a lamp on the way to the next star, and every file changed puts another star on the chart.",
  begin: (size: Size, glove: Glove, seed: number, day?: number): Show => new Captain(size, glove, seed, day),
} as const satisfies Scene;
