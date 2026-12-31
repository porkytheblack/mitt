import { clamp, dither, ease, Field, hash, lerp, mix, paint, paints, picture, wrap, type Paint } from "../field";
import { letters } from "../letters";
import { kindAt } from "../pieces";
import type { Spot } from "../worker";
import { guestOf, person, type Doing, type Guest } from "./guests";

// The bridge of a ship as somebody would have built it who likes orange: a
// wall with a window that isn't one, those who sit before it, and the desk of
// whoever has to say where it goes.

const WHITE = paint("#ffffff");
const DARK = paint("#171b26");
type Four = readonly [lit: Paint, body: Paint, dim: Paint, low: Paint];
const fours = (rows: ReadonlyArray<ReadonlyArray<string>>) => rows.map((row) => paints(...row) as unknown as Four);
/** What the walls, the bands on them and the carpet can be: somewhere there is a ship for each of these. */
const WALLS = fours([["#f2e8d2", "#d8cbb0", "#b3a488", "#8b7d68"], ["#dcf0e4", "#b4d4c2", "#8cb09c", "#66877a"], ["#f8dcd8", "#e4b8b4", "#bf928f", "#94706f"], ["#d8e6f4", "#b0c4da", "#8aa0b8", "#667a92"], ["#c89a68", "#a87c4e", "#86603a", "#5e4228"], ["#5e6888", "#48506e", "#383e58", "#282c42"], ["#eceef2", "#ccd0da", "#a4aab8", "#7c8292"]]);
const TRIMS = fours([["#ffa860", "#e27a38", "#a8522a", "#6e3420"], ["#ff8a80", "#d84840", "#98302c", "#64201e"], ["#ffe080", "#e8b838", "#a88020", "#6c5014"], ["#7ce0d8", "#38a8a4", "#24787a", "#185052"], ["#c8a0f8", "#9468d0", "#664498", "#422c64"], ["#a8e080", "#68b048", "#487c34", "#305224"]]);
const CARPETS = fours([["#4c969c", "#2f6e76", "#214e58", "#173842"], ["#a05068", "#7a3850", "#5a283c", "#401c2c"], ["#5070b0", "#385088", "#283a68", "#1c284a"], ["#5c9060", "#3e6c46", "#2c5034", "#1e3826"], ["#7c5ca0", "#5a4078", "#422e5a", "#2e2040"], ["#a07850", "#7a5838", "#5a4028", "#402c1c"]]);
const [STEEL, STEEL_LIT, STEEL_DIM] = paints("#8b93a6", "#c8cedc", "#5a6072") as [Paint, Paint, Paint];
export const LAMPS: ReadonlyArray<Paint> = paints("#ffcf4a", "#6cf0a0", "#7cc8ff", "#ff7a5a", "#f0a0e0");
const GLASS = paint("#10202c");
export const NIGHT = paint("#141a3e");
export const ALARM = paint("#b8140c");

/** Where things are on the desk, in its own measure: the middle is 400. */
export const DESK = {
  call: [250, 30], lever: [312, 40], chart: [400, 42], cup: [488, 34], button: [560, 34], cat: [182, 20],
} as const satisfies Readonly<Record<string, Spot>>;
export const CHART = { wide: 104, high: 50 } as const;
/** How many lamps there are on the way over the screen. */
export const ROUTE = 24;

/** Who works here, and what they wear. */
const WEARS = [["#6cc0a0", "#9ce4c4", "#48907a"], ["#a08ad8", "#c8b4f4", "#7462a8"], ["#e8806a", "#ffac94", "#b45a48"], ["#e8c050", "#ffe288", "#b48e30"]] as const;
/** Everybody aboard, by their number. */
export function mate(number: number): Guest {
  const wears = WEARS[number % WEARS.length]!;
  const odd = number % 5 === 3 ? "alien" : number % 5 === 4 ? "robot" : number % 11 === 6 ? "cat" : undefined;
  const seed = number * 37 + 5;
  const one = guestOf(seed, odd);
  return { ...one, child: false, top: number % 2 ? "roll" : "plain", hair: one.hair === "cap" || one.hair === "beanie" ? "bun" : one.hair, wears };
}

export interface Seen {
  readonly t: number;
  /** Which part of the wall is in the middle, and by how much all of it shakes. */
  readonly side: number;
  readonly shake: Spot;
  readonly night: number;
  readonly alarm: number;
  readonly party: number;
  /** How many lamps of the way are lit. */
  readonly steps: number;
  /** Thrown this way, all at once. */
  readonly lean: number;
  /** What those in front do, one by one, and how far they have turned round to one. */
  readonly doing: ReadonlyArray<Doing>;
  readonly turned: ReadonlyArray<boolean>;
  readonly talks: ReadonlyArray<boolean>;
  readonly glad: boolean;
  /** How far the door is open, and who goes past, and how far they are. */
  readonly door: number;
  /** The desk begins here: under it nothing is seen of the floor. */
  readonly low: number;
  readonly passes?: { readonly who: number; readonly share: number };
}

export class Deck {
  /** The screen, on the wall as it is. */
  readonly screen: { readonly wide: number; readonly high: number; readonly top: number };
  private readonly room: Field;
  private readonly desk: Field;
  private readonly margin: number;
  /** Where the wall ends and the floor begins. */
  private readonly foot: number;
  private readonly crew: ReadonlyArray<Guest>;
  private readonly wall: Four;
  readonly trim: Four;
  private readonly cloth: Four;
  /** What is on the walls, and on the floor. */
  private readonly weave: readonly [wall: number, floor: number];
  /** Where the two at the wall stand, and the door. */
  private readonly posts: { readonly left: number; readonly door: number; readonly right: number };

  constructor(
    private readonly width: number,
    private readonly height: number,
    readonly edge: number,
    seed: number,
    /** Which of all the ships that there are. */
    ship: number,
    margin: number,
  ) {
    const tall = height > width;
    const wide = Math.min(312, width - 22);
    const high = tall ? Math.round(wide * 0.76) : Math.round(Math.min(124, height * 0.46));
    this.screen = { wide, high, top: edge - high - (tall ? 44 : 27) };
    this.margin = margin;
    this.wall = WALLS[kindAt(ship, WALLS.length, seed + 1)]!;
    this.trim = TRIMS[kindAt(ship, TRIMS.length, seed + 2)]!;
    this.cloth = CARPETS[kindAt(ship, CARPETS.length, seed + 3)]!;
    this.weave = [kindAt(ship, 4, seed + 4), kindAt(ship, 3, seed + 5)];
    this.foot = this.screen.top + high + 10;
    this.posts = { left: -wide / 2 - 44, door: wide / 2 + 46, right: wide / 2 + 112 };
    this.crew = [0, 1, 2, 3].map((one) => mate(Math.floor(hash(seed + ship, one + 60) * 15) * 4 + ((one + ship) % 4)));
    this.room = picture(width + margin * 2, height, (field) => this.build(field));
    this.desk = picture(860, height - edge + 44, (field) => this.join(field));
  }

  // ── What never moves ────────────────────────────────────────────────────

  private build(field: Field): void {
    const { foot, screen, posts } = this;
    const [weave, floor] = this.weave;
    const mid = field.width / 2;
    const half = field.width / 2;
    const { top, high, wide } = screen;
    for (let y = 0; y < field.height; y++) for (let x = 0; x < field.width; x++) {
      const off = Math.abs(x - mid) / half;
      const dots = dither(x, y);
      if (y > foot) {
        // A carpet, with rings in it round where one sits.
        const down = (y - foot) / Math.max(1, field.height - foot);
        const far = Math.hypot((x - mid) / (180 + down * 260), (1 - down) * 1.1);
        const ring = floor === 0 ? wrap(far * 5, 1) < 0.12 : floor === 1 ? wrap(Math.atan2(1 - down + 0.12, (x - mid) / 220) * 7, 1) < 0.1 : wrap(Math.floor(((x - mid) / (60 + down * 90)) * 3) + Math.floor(down * down * 9 + down * 7), 2) === 0;
        const light = 0.55 - far * 0.5 + down * 0.25;
        field.cells[y * field.width + x] = ring && (floor < 2 || dots > 0.6) ? this.cloth[0] : light > dots * 0.6 ? this.cloth[1] : this.cloth[2];
        continue;
      }
      // The wall goes round one: lighter ahead than at one's sides.
      const up = y / Math.max(1, foot);
      const [across, row] = [x - mid, y];
      const hollow = weave === 1 ? (Math.hypot(wrap(across + (Math.floor(row / 15) % 2) * 9, 18) - 9, wrap(row, 15) - 7.5) < 5.4 ? -0.34 : 0) : weave === 2 ? (wrap(row, 13) < 1.5 || wrap(across + Math.floor(row / 13) * 31, 74) < 1 ? -0.6 : 0) : weave === 3 ? (wrap(across + row, 22) < 1.4 || wrap(across - row, 22) < 1.4 ? -0.5 : 0) : 0;
      const light = 1.05 - off * 0.75 - Math.abs(up - 0.7) * 0.6 + hollow;
      field.cells[y * field.width + x] = light > 0.7 + dots * 0.5 ? this.wall[0] : light > 0.18 + dots * 0.34 ? this.wall[1] : this.wall[2];
    }
    // The ceiling, and the light that goes round in it.
    const roof = Math.max(12, top - 30);
    for (let x = 0; x < field.width; x++) {
      const down = roof - 9 * ((x - mid) / half) ** 2 - 2;
      for (let y = 0; y < down; y++) field.cells[y * field.width + x] = mix(DARK, STEEL_DIM, clamp((y / down) * 0.8 + (dither(x, y) - 0.5) * 0.2));
      field.rect(x, down, 1, 2, this.wall[0]);
      field.rect(x, down + 2, 1, 2, this.wall[3]);
      if (wrap(x - mid + 13, 78) < 52) field.rect(x, down - 6, 1, 3, paint("#fff4d0"));
    }
    if (roof > 60) for (const [r, thick] of [[96, 5], [66, 3], [38, 3]] as const) for (let step = 0; step < 700; step++) {
      const way = (step / 700) * Math.PI * 2;
      for (let lane = 0; lane < thick; lane++) field.put(Math.round(mid + Math.cos(way) * (r - lane)), Math.round(roof * 0.46 + Math.sin(way) * (r - lane) * 0.3), wrap(step, 50) < 40 ? paint("#fff4d0") : STEEL);
    }
    // Ribs, and between them panels.
    for (let rib = -6; rib <= 6; rib++) {
      const x = mid + Math.sign(rib) * (wide / 2 + 12 + (Math.abs(rib) - 1) * 66);
      if (!rib || x < -10 || x > field.width + 10) continue;
      field.rect(x - 3, roof - 4, 6, foot - roof + 4, this.wall[2]);
      field.rect(x - 3, roof - 4, 2, foot - roof + 4, this.wall[0]);
      field.rect(x + 2, roof - 4, 1, foot - roof + 4, this.wall[3]);
      for (let bolt = roof + 8; bolt < foot; bolt += 22) field.rect(x - 1, bolt, 2, 2, this.wall[3]);
    }
    // Two bands run round all of it.
    field.rect(0, foot - 15, field.width, 5, this.trim[1]);
    field.rect(0, foot - 15, field.width, 1, this.trim[0]);
    field.rect(0, foot - 9, field.width, 2, this.cloth[1]);
    field.rect(0, foot - 3, field.width, 3, this.wall[3]);
    field.rect(0, foot, field.width, 3, this.cloth[3]);

    // The way, over the screen.
    field.block(mid - wide / 2 + 10, top - 20, wide - 20, 11, DARK, STEEL_DIM, this.wall[3]);
    // The screen has a rim as an old television has.
    this.plate(field, mid - wide / 2 - 9, top - 8, wide + 18, high + 16, 10, this.wall[3]);
    this.plate(field, mid - wide / 2 - 8, top - 8, wide + 16, high + 14, 10, this.trim[1]);
    this.plate(field, mid - wide / 2 - 7, top - 6, wide + 14, high + 12, 9, this.trim[2]);
    this.plate(field, mid - wide / 2 - 5, top - 5, wide + 10, high + 10, 8, DARK);

    // A desk at the wall on the left, the door, and another desk.
    for (const at of [posts.left, posts.right, posts.left - 118]) {
      const x = mid + at;
      this.plate(field, x - 27, top + 6, 54, high * 0.62, 7, this.wall[3]);
      this.plate(field, x - 26, top + 6, 52, high * 0.62 - 1, 7, STEEL_DIM);
      this.plate(field, x - 23, top + 9, 46, high * 0.62 - 7, 5, GLASS);
      field.shape([[x - 30, foot - 26], [x + 30, foot - 26], [x + 34, foot - 14], [x - 34, foot - 14]], STEEL);
      field.rect(x - 30, foot - 27, 60, 1, STEEL_LIT);
      field.rect(x - 34, foot - 14, 68, 14, STEEL_DIM);
      field.rect(x - 34, foot - 14, 68, 1, STEEL);
    }
    const [x, tall] = [mid + posts.door, Math.min(96, foot - roof - 8)];
    this.plate(field, x - 24, foot - tall - 5, 48, tall + 8, 9, this.trim[1]);
    this.plate(field, x - 22, foot - tall - 3, 44, tall + 6, 8, this.trim[2]);
    field.rect(x - 19, foot - tall, 38, tall, DARK);
    field.rect(0, foot, field.width, 3, this.cloth[3]);
    letters(field, "OUT", x - 5, foot - tall - 14, this.wall[3]);
  }
  /** A plate with round corners. */
  private plate(field: Field, x: number, y: number, wide: number, high: number, r: number, colour: Paint): void {
    for (let row = 0; row < high; row++) {
      const off = row < r ? r - row - 0.5 : row >= high - r ? row - high + r + 0.5 : 0;
      const cut = off > 0 ? r - Math.sqrt(Math.max(0, r * r - off * off)) : 0;
      field.run(x + cut, x + wide - 1 - cut, y + row, colour);
    }
  }

  /** What one's hands lie on. The picture is 860 wide, so that its middle is the 400 of the desk. */
  private join(field: Field): void {
    const { width, height } = field;
    const rise = (x: number) => ((x - 430) / 430) ** 2 * 16;
    for (let x = 0; x < width; x++) {
      const top = Math.round(rise(x));
      for (let y = top; y < height; y++) {
        const down = y - top;
        let colour: Paint;
        if (down < 1) colour = this.wall[0];
        else if (down < 5) colour = this.wall[1];
        else if (down < 6) colour = this.wall[3];
        else if (down < 8) colour = this.trim[1];
        else if (down < 9) colour = this.trim[2];
        else if (down > 82) {
          // And before all of it a cushion, for one's wrists.
          const over = (down - 82) / 14;
          colour = down === 83 ? this.cloth[3] : over < 0.3 + dither(x, y) * 0.24 ? paint("#8a4a34") : over < 0.9 + dither(x, y) * 0.3 ? paint("#6e3828") : paint("#532a20");
          if (wrap(x, 34) < 1 && down > 84) colour = paint("#532a20");
          if (over > 2.6) {
            // Under it is one's own lap, and the seat.
            const knee = Math.abs(Math.abs(x - 430) - 46 - over * 1.4) / (30 + over * 1.7);
            const lit = 1 - knee - over * 0.02 + (dither(x, y) - 0.5) * 0.24;
            colour = over < 2.8 ? DARK : knee < 1 ? (lit > 0.62 ? paint("#4a5a8a") : lit > 0.2 ? paint("#35426c") : paint("#26304f")) : over < 5 ? paint("#1a1420") : wrap(y, 26) < 1 ? paint("#a8522a") : paint("#8a4022");
            if (knee < 1 && Math.abs(knee - 0.86) < 0.03) colour = paint("#e27a38");
          }
        } else colour = 0.86 - down / 110 - Math.abs(x - 430) / 1_100 > dither(x, y) * 0.9 ? this.cloth[2] : this.cloth[3];
        field.cells[y * width + x] = colour;
      }
    }
    const at = ([x, y]: Spot): Spot => [x + 30, y];
    const bed = (spot: Spot, wide: number, high: number) => {
      const [x, y] = at(spot);
      this.plate(field, x - wide / 2 - 1, y - high / 2 - 1, wide + 2, high + 3, 6, this.cloth[3]);
      this.plate(field, x - wide / 2, y - high / 2 + 1, wide, high, 6, mix(this.cloth[1], WHITE, 0.16));
      this.plate(field, x - wide / 2, y - high / 2, wide, high, 6, this.cloth[1]);
    };
    // What one is called on.
    bed([DESK.call[0], DESK.call[1] + 4], 66, 50);
    const [cx, cy] = at(DESK.call);
    this.plate(field, cx - 28, cy - 16, 34, 22, 3, DARK);
    for (let row = 0; row < 5; row++) for (let hole = 0; hole < 5; hole++) field.rect(cx + 11 + hole * 3, cy - 15 + row * 4, 2, 2, this.cloth[3]);
    letters(field, "TALK", cx - 26, cy + 21, this.wall[2]);
    // The lever has a slit.
    bed([DESK.lever[0], DESK.lever[1]], 34, 66);
    const [lx, ly] = at(DESK.lever);
    field.rect(lx - 3, ly - 26, 6, 48, DARK);
    for (let notch = 0; notch < 6; notch++) field.rect(lx + 6, ly - 24 + notch * 9, notch % 5 ? 4 : 7, 1, this.wall[2]);
    letters(field, "FAST", lx - 7, ly - 32, this.wall[2]);
    // The chart.
    const [mx, my] = at(DESK.chart);
    this.plate(field, mx - CHART.wide / 2 - 5, my - CHART.high / 2 - 5, CHART.wide + 10, CHART.high + 11, 7, this.wall[3]);
    this.plate(field, mx - CHART.wide / 2 - 5, my - CHART.high / 2 - 5, CHART.wide + 10, CHART.high + 9, 7, this.wall[1]);
    this.plate(field, mx - CHART.wide / 2 - 2, my - CHART.high / 2 - 2, CHART.wide + 4, CHART.high + 4, 5, this.wall[3]);
    this.plate(field, mx - CHART.wide / 2, my - CHART.high / 2, CHART.wide, CHART.high, 4, GLASS);
    // Where the tea comes from.
    bed([DESK.cup[0], DESK.cup[1] - 2], 56, 62);
    const [tx, ty] = at(DESK.cup);
    field.oval(tx, ty, 21, 9, this.wall[3]);
    field.oval(tx, ty - 1, 20, 8, paint("#243c48"));
    field.oval(tx, ty - 1, 15, 5.4, paint("#3a5a68"));
    field.disc(tx, ty + 18, 6, this.wall[3]);
    letters(field, "TEA", tx - 24, ty + 16, this.wall[2]);
    // And what one had better leave alone.
    const [bx, by] = at(DESK.button);
    for (let row = 0; row < 44; row++) for (let column = 0; column < 52; column++) field.put(bx - 26 + column, by - 22 + row, row < 5 || row > 38 || column < 5 || column > 46 ? (wrap(column + row, 12) < 6 ? paint("#f0c040") : DARK) : this.cloth[3]);
    letters(field, "NO!", bx - 5, by + 28, paint("#f0c040"));
  }

  // ── What does ───────────────────────────────────────────────────────────

  /** Where on the field the middle of the wall is. */
  private mid({ side, shake }: Pick<Seen, "side" | "shake">): number {
    return Math.round(this.width / 2 - side + shake[0]);
  }

  paint(field: Field, view: Field, seen: Seen): void {
    const { screen, foot, posts, margin, room, width, height } = this;
    const { t, night, alarm, party, steps, lean, shake, door } = seen;
    const mid = this.mid(seen);
    const down = Math.round(shake[1]);
    // Shaken, there is a little of its rim again under it.
    const left = clamp(Math.round(width / 2 + margin - mid), 0, margin * 2);
    for (let y = 0; y < height; y++) {
      const row = clamp(y - down, 0, height - 1) * room.width;
      field.cells.set(room.cells.subarray(row + left, row + left + width), y * width);
    }
    const dim = night * 0.5;
    if (dim > 0) for (let y = 0; y < Math.min(height, seen.low); y++) for (let x = 0; x < width; x++) {
      const index = y * width + x;
      field.cells[index] = mix(field.cells[index]!, NIGHT, dim);
    }
    const y = (at: number) => at + down;

    // What is ahead.
    const [sx, sy] = [Math.round(mid - screen.wide / 2), y(screen.top)];
    for (let row = 0; row < view.height; row++) {
      const cut = row < 5 ? 5 - row : row >= view.height - 5 ? row - view.height + 6 : 0;
      const [from, to] = [Math.max(0, -sx, cut), Math.min(view.width - cut, width - sx)];
      if (sy + row >= 0 && sy + row < height && to > from) field.cells.set(view.cells.subarray(row * view.width + from, row * view.width + to), (sy + row) * width + sx + from);
    }
    // Its light falls on the floor.
    const hue = view.at(Math.floor(view.width / 2), Math.floor(view.height * 0.8)) || WHITE;
    field.glow(mid, y(foot + 10), screen.wide * 0.46, mix(hue, paint("#8ac8f0"), 0.5), 0.35, 0.24);

    // The way there: a lamp for every step.
    const gap = (screen.wide - 36) / (ROUTE - 1);
    const at = steps % ROUTE;
    for (let lamp = 0; lamp < ROUTE; lamp++) {
      const x = mid - screen.wide / 2 + 18 + lamp * gap;
      const lit = lamp < at;
      field.rect(x - 1, y(screen.top - 16), 3, 3, lit ? LAMPS[1]! : mix(DARK, STEEL_DIM, 0.6));
      if (lit) field.put(x, y(screen.top - 16), WHITE);
    }
    const ship = mid - screen.wide / 2 + 18 + at * gap;
    field.shape([[ship - 3, y(screen.top - 18)], [ship + 5, y(screen.top - 14.5)], [ship - 3, y(screen.top - 11)]], wrap(t, 0.8) < 0.5 ? WHITE : LAMPS[0]!);

    // The desks at the wall have a life of their own.
    for (const [which, post] of [posts.left, posts.right, posts.left - 118].entries()) this.station(field, mid + post, y, which, t, alarm);
    this.gate(field, mid + posts.door, y, door, t);

    const { passes } = seen;
    if (passes) {
      const x = lerp(posts.door, -posts.door - 60, passes.share);
      person(field, mate(passes.who), mid + x, y(foot + 14), 6.4, { turn: -1, walk: passes.share * 24, t, wash: NIGHT, share: dim * 0.8, look: [-1, 0] });
    }
    // Those at the wall.
    for (const [which, post] of [posts.left, posts.right].entries()) {
      const one = which + 2;
      const turned = seen.turned[one] ?? false;
      person(field, this.crew[one]!, mid + post + (which ? -9 : 9) + lean * 9, y(foot + 20), 7, { turn: turned ? (which ? -1 : 1) : 0, back: !turned, doing: seen.doing[one] ?? "type", talks: seen.talks[one] ?? false, glad: seen.glad, blink: wrap(t + which * 2, 3.7) < 0.12, t, wash: NIGHT, share: dim * 0.8 });
    }

    // Before the screen, two and two seats.
    const bench = y(foot + 9);
    field.shape([[mid - 104, bench], [mid + 104, bench], [mid + 122, bench + 16], [mid - 122, bench + 16]], mix(STEEL, NIGHT, dim));
    field.rect(mid - 104, bench - 1, 208, 2, mix(STEEL_LIT, NIGHT, dim));
    field.rect(mid - 122, bench + 16, 244, 22, mix(STEEL_DIM, NIGHT, dim));
    field.rect(mid - 122, bench + 18, 244, 3, mix(this.trim[1], NIGHT, dim));
    for (let lamp = 0; lamp < 34; lamp++) {
      const on = hash(lamp, Math.floor(t * 1.6 + lamp * 0.37)) > 0.42;
      field.rect(mid - 100 + lamp * 6, bench + 4 + (lamp % 3) * 4, 3, 2, on ? (alarm > 0.3 ? LAMPS[3]! : LAMPS[lamp % 5]!) : this.cloth[3]);
    }
    for (const which of [0, 1]) {
      const x = mid + (which ? 58 : -58) + lean * 13;
      const ground = y(foot + 64);
      const turned = seen.turned[which] ?? false;
      const doing = seen.doing[which] ?? "type";
      const hop = party * Math.abs(Math.sin(t * 6 + which)) * 5;
      person(field, this.crew[which]!, x, ground - hop, 8.2, { sits: true, back: !turned, doing, talks: seen.talks[which] ?? false, glad: seen.glad, blink: wrap(t + which * 1.7, 4.3) < 0.12, t: t + which * 3, wash: NIGHT, share: dim * 0.8, turn: 0 });
      const [seat, lit, low] = [this.trim[1], this.trim[0], this.trim[2]].map((ink) => mix(ink, NIGHT, dim)) as [Paint, Paint, Paint];
      if (!turned) {
        this.plate(field, x - 17, ground - 57, 34, 40, 9, low);
        this.plate(field, x - 16, ground - 57, 31, 38, 9, seat);
        this.plate(field, x - 12, ground - 54, 8, 28, 4, lit);
      }
      field.rect(x - 19, ground - 22, 38, 8, seat);
      field.rect(x - 19, ground - 22, 38, 1, lit);
      field.rect(x - 3, ground - 14, 6, 26, mix(STEEL_DIM, NIGHT, dim));
      field.oval(x, ground + 12, 17, 5, mix(STEEL, NIGHT, dim));
    }

    if (alarm > 0) {
      const beat = 0.5 + 0.5 * Math.sin(t * 6.2);
      field.veil(ALARM, alarm * (0.1 + beat * 0.17));
      for (const side of [-1, 1]) field.glow(mid + side * (screen.wide / 2 + 20), y(screen.top - 4), 54, paint("#ff5a3c"), alarm * beat);
    }
    if (party > 0) this.dance(field, mid, y, t, party);
  }

  private station(field: Field, x: number, y: (at: number) => number, which: number, t: number, alarm: number): void {
    const { screen, foot } = this;
    if (x < -40 || x > this.width + 40) return;
    const [left, top, wide, high] = [Math.round(x - 21), y(screen.top + 11), 42, Math.round(screen.high * 0.62 - 11)];
    const ink = alarm > 0.3 ? LAMPS[3]! : LAMPS[(which + 1) % 5]!;
    if (which === 0) {
      // How everything is, in waves.
      for (let row = 0; row < 3; row++) for (let step = 0; step < wide; step++) field.put(left + step, top + (row + 0.5) * (high / 3) + Math.sin(step / (3 + row * 2) + t * (2 + row)) * (high / 8) * Math.sin(t * 0.7 + row), LAMPS[(row + which) % 5]!);
    } else if (which === 1) {
      field.ring(x, top + high / 2, Math.min(wide, high) / 2 - 1, mix(ink, GLASS, 0.5));
      field.ring(x, top + high / 2, Math.min(wide, high) / 4, mix(ink, GLASS, 0.6));
      const way = t * 1.8;
      for (let tail = 0; tail < 9; tail++) field.line(x, top + high / 2, x + Math.cos(way - tail * 0.07) * (high / 2 - 2), top + high / 2 + Math.sin(way - tail * 0.07) * (high / 2 - 2), mix(ink, GLASS, tail / 9));
      for (let spot = 0; spot < 4; spot++) if (wrap(way - hash(spot, 3) * 6.28, 6.28) < 3) field.rect(x + Math.cos(hash(spot, 3) * 6.28) * high * 0.3, top + high / 2 + Math.sin(hash(spot, 3) * 6.28) * high * 0.3, 2, 2, WHITE);
    } else for (let bar = 0; bar < 8; bar++) {
      const tall = (0.2 + 0.7 * Math.abs(Math.sin(t * 0.6 + bar * 1.9))) * high;
      field.rect(left + bar * 5 + 1, top + high - tall, 4, tall, LAMPS[bar % 5]!);
    }
    for (let lamp = 0; lamp < 9; lamp++) field.rect(x - 26 + lamp * 6, y(foot - 23) + (lamp % 2) * 4, 3, 2, hash(lamp + which * 9, Math.floor(t * 1.3 + lamp * 0.4)) > 0.4 ? LAMPS[(lamp + which) % 5]! : STEEL_DIM);
  }

  private gate(field: Field, x: number, y: (at: number) => number, open: number, t: number): void {
    const { foot, screen } = this;
    if (x < -30 || x > this.width + 30) return;
    const roof = Math.max(12, screen.top - 30);
    const tall = Math.min(96, foot - roof - 8);
    const top = y(foot - tall);
    // The corridor, which goes on behind it.
    if (open > 0.02) {
      field.rect(x - 19, top, 38, tall, this.wall[2]);
      for (let rib = 0; rib < 4; rib++) field.rect(x - 19 + rib * 12, top, 1, tall, this.wall[3]);
      field.rect(x - 19, top + tall - 16, 38, 4, this.trim[1]);
      field.rect(x - 14, top + 6, 28, 3, WHITE);
    }
    const shut = Math.round(19 * (1 - ease(open)));
    for (const side of [-1, 1]) {
      const left = side < 0 ? x - 19 : x + 19 - shut;
      field.rect(left, top, shut, tall, this.wall[1]);
      if (shut < 2) continue;
      field.rect(side < 0 ? x - 19 + shut - 1 : left, top, 1, tall, this.wall[3]);
      field.rect(left, top + tall * 0.4, shut, 3, this.trim[1]);
      if (shut > 12) field.rect(side < 0 ? x - 12 : x + 5, top + 14, 7, 16, GLASS);
    }
    field.disc(x, y(foot - tall - 19), 2, open > 0.02 ? LAMPS[1]! : wrap(t, 3) < 0.2 ? WHITE : LAMPS[3]!);
  }

  /** What the button is for. */
  private dance(field: Field, mid: number, y: (at: number) => number, t: number, much: number): void {
    const { screen, width } = this;
    field.veil(paint("#1c1030"), much * 0.42);
    for (let spot = 0; spot < 9; spot++) {
      const [x, down] = [width / 2 + Math.sin(t * (0.7 + spot * 0.13) + spot * 2) * width * 0.52, this.edge * (0.45 + 0.42 * Math.sin(t * (0.9 + spot * 0.09) + spot * 1.3))];
      field.glow(x, down, 40, LAMPS[spot % 5]!, much, 0.7);
    }
    const down = lerp(-24, screen.top + 14, ease(much));
    field.line(mid, 0, mid, y(down), DARK);
    for (let dy = -13; dy <= 13; dy++) {
      const half = Math.sqrt(169 - dy * dy);
      for (let dx = -Math.floor(half); dx <= half; dx++) {
        const across = Math.asin(clamp(dx / Math.max(1, half), -1, 1)) + t * 1.4;
        const tile = hash(Math.floor(across * 4), Math.floor((dy + 13) / 4));
        field.put(mid + dx, y(down) + dy, wrap(across * 4, 1) < 0.14 || wrap(dy + 13, 4) < 1 ? STEEL_DIM : tile > 0.8 ? WHITE : tile > 0.55 ? LAMPS[Math.floor(tile * 50) % 5]! : STEEL_LIT);
      }
    }
  }

  /** The desk, so far down and to the side. */
  under(field: Field, cam: number, lean: number, night: number): void {
    field.stamp(this.desk, this.width / 2 - cam - 30, this.edge - lean, night > 0 ? { wash: NIGHT, share: night * 0.42 } : {});
  }
}

/** The lever: 0 is all the way back, 1 ahead. */
export function lever(field: Field, x: number, y: number, push: number, [lit, body, dim]: Four): Spot {
  const [kx, ky] = [x, y + lerp(14, -30, push)];
  field.line(x, y - 2, kx, ky + 6, STEEL_DIM, 7);
  field.line(x - 1, y - 2, kx - 1, ky + 6, STEEL_LIT, 3);
  field.oval(kx, ky, 12, 8, dim);
  field.oval(kx, ky - 1, 11, 7, body);
  field.oval(kx - 3, ky - 4, 5, 2, lit);
  return [kx, ky];
}

/** The one button, under its glass. `lid`: how far that is up. `down`: it is pressed. */
export function button(field: Field, x: number, y: number, lid: number, down: number, t: number): void {
  field.oval(x, y + 5, 15, 8, DARK);
  field.oval(x, y + 3 - (1 - down) * 5, 13, 7, paint("#8a1a18"));
  field.oval(x, y - (1 - down) * 5, 13, 7, wrap(t, 1.6) < 0.8 || down > 0 ? paint("#ff4a3a") : paint("#d02c24"));
  field.oval(x - 4, y - 3 - (1 - down) * 5, 4, 1.6, paint("#ffb0a0"));
  const glass = paint("#bfe8f4");
  // Its hinge is at the far side.
  const top = lerp(-13, -36, lid);
  const foot = lerp(12, -14, lid);
  for (let row = top; row < foot; row++) {
    const share = (row - top) / (foot - top);
    const half = 19 * Math.sqrt(1 - (1 - Math.min(1, share * 2.4)) ** 2);
    for (let column = -half; column <= half; column++) field.tint(x + column, y + row, glass, Math.abs(column) > half - 1.4 || row < top + 1.4 ? 0.8 : column < -half * 0.5 && column > -half * 0.72 ? 0.6 : 0.16);
  }
}

/** Where one is called: its lamp, and who is on it. */
export function caller(field: Field, x: number, y: number, t: number, rings: boolean, on: boolean): void {
  if (on) for (let bar = 0; bar < 14; bar++) {
    const tall = 1 + Math.abs(Math.sin(t * 9 + bar * 1.3)) * 14;
    field.rect(x - 26 + bar * 2, y - 5 - tall / 2, 1, tall, LAMPS[1]!);
  } else if (rings) {
    if (wrap(t, 0.5) < 0.3) letters(field, "CALL!", x - 21, y - 7, LAMPS[0]!);
  } else field.rect(x - 26, y - 5, 28, 1, LAMPS[1]!);
  for (const [which, ink] of [LAMPS[1]!, LAMPS[0]!, LAMPS[3]!].entries()) {
    const lit = which === 0 ? rings && wrap(t, 0.5) < 0.3 : which === 2 ? on : wrap(t, 2.2) < 0.4;
    field.oval(x - 22 + which * 14, y + 15, 6, 4, DARK);
    field.oval(x - 22 + which * 14, y + 13, 5, 3.4, lit ? mix(ink, WHITE, 0.4) : mix(ink, DARK, 0.4));
    if (lit) field.glow(x - 22 + which * 14, y + 13, 16, ink, 0.6);
  }
}

/** The stars one has been to. `fresh`: how new the last is. */
export function chart(field: Field, x: number, y: number, t: number, stars: number, seed: number, at: number, fresh: number): void {
  const { wide, high } = CHART;
  const [left, top] = [x - wide / 2, y - high / 2];
  const line = paint("#1e4452");
  for (let column = 13; column < wide; column += 13) field.rect(left + column, top + 1, 1, high - 2, line);
  for (let row = 10; row < high; row += 10) field.rect(left + 1, top + row, wide - 2, 1, line);
  // What everybody knew of before.
  for (let dust = 0; dust < 26; dust++) if (Math.sin(t * 1.3 + dust * 2) > -0.7) field.put(left + 3 + hash(dust, seed) * (wide - 6), top + 3 + hash(dust, seed + 1) * (high - 6), dust % 4 ? paint("#4a8496") : paint("#9ad0dc"));
  // Six of them make a figure, and eight figures are a sheet of it.
  const many = stars === 0 ? 0 : ((stars - 1) % 48) + 1;
  const sheet = Math.floor(Math.max(0, stars - 1) / 48) + seed;
  const spot = (which: number): Spot => {
    const figure = Math.floor(which / 6);
    const cell = wrap(figure * 3 + sheet, 8);
    const [column, row] = [cell % 4, cell >> 2];
    const across = [0.1, 0.32, 0.5, 0.68, 0.9, 0.62][which % 6]!;
    return [Math.round(left + 5 + (column + across * 0.86) * ((wide - 10) / 4)), Math.round(top + 5 + (row + 0.06 + hash(which, sheet) * 0.8) * ((high - 10) / 2))];
  };
  let [px, py] = spot(0);
  for (let star = 0; star < many; star++) {
    const [sx, sy] = spot(star);
    if (star % 6) field.line(px, py, sx, sy, paint("#3a7484"));
    [px, py] = [sx, sy];
  }
  for (let star = 0; star < many; star++) {
    const [sx, sy] = spot(star);
    const ink = LAMPS[star % 5]!;
    field.rect(sx - 1, sy, 3, 1, ink);
    field.rect(sx, sy - 1, 1, 3, ink);
    if (Math.sin(t * 2 + star) > 0.2) field.put(sx, sy, WHITE);
  }
  if (many && fresh > 0) {
    field.ring(px, py, 2 + (1 - fresh) * 16, WHITE);
    field.glow(px, py, 14, WHITE, fresh);
  }
  // And here one is.
  const [hx, hy] = many ? spot(at % many) : [x, y];
  field.ring(hx, hy, 4 + Math.sin(t * 3), LAMPS[0]!);
}

export const PAPERS = ["MORE TEA?", "CAKE FRIDAY", "NEW CHAIR?", "PARTY?", "CAT FOOD", "PLANTS?", "DAY OFF?", "TOO LOUD!"] as const;
/** What is brought to be signed: so much of one's name is on it, and whether it is done. */
export function pad(field: Field, x: number, y: number, which: number, signed: number, done: boolean): void {
  field.block(x - 27, y - 19, 54, 38, paint("#b3a488"), WHITE, paint("#8b7d68"));
  field.rect(x - 24, y - 16, 48, 32, done ? paint("#1c4a3a") : GLASS);
  const text = PAPERS[which % PAPERS.length]!;
  const [one, two = ""] = text.length > 9 ? text.split(" ") : [text];
  letters(field, one!, x - 21, y - 13, LAMPS[1]!);
  letters(field, two, x - 21, y - 6, LAMPS[1]!);
  field.rect(x - 20, y + 11, 34, 1, STEEL_DIM);
  let [px, py] = [x - 19, y + 6];
  for (let step = 1; step <= signed * 30; step++) {
    const [nx, ny] = [x - 19 + step * 1.05, y + 6 + Math.sin(step * 1.1) * 4 * Math.cos(step * 0.23)];
    field.line(px, py, nx, ny, WHITE);
    [px, py] = [nx, ny];
  }
  if (done) {
    field.disc(x + 18, y - 9, 5, LAMPS[1]!);
    field.line(x + 15, y - 9, x + 17, y - 7, DARK, 2);
    field.line(x + 17, y - 7, x + 21, y - 12, DARK, 2);
  }
}
