import { clamp, dither, Field, hash, lerp, mix, noise, paint, paints, picture, wrap, type Paint } from "../field";
import { letters } from "../letters";
import { hourAt, stars, stopsOf, sunAndMoon, type Hour } from "../light";
import type { Size } from "../scene";
import { guestOf, person } from "./guests";
import { FAR, farPiece, type Country, type Falls } from "./roads";

// The café as one sees it from behind its counter: the room, its windows and
// what goes by outside. Every morning it is another café in another town, and
// the counter is all that comes along.

type View = "houses" | "harbour" | "snow" | "avenue" | "station" | "garden" | "canal" | "desert";
export interface Place {
  readonly name: string;
  readonly view: View;
  readonly far: Pick<Country, "far" | "ridge">;
  readonly falls: Falls;
  readonly wall: { readonly kind: "paint" | "brick" | "tiles" | "planks" | "paper"; readonly light: Paint; readonly body: Paint; readonly shade: Paint };
  /** The lower part of the wall. */
  readonly dado: readonly [Paint, Paint];
  readonly floor: { readonly kind: "boards" | "checks"; readonly one: Paint; readonly two: Paint; readonly line: Paint };
  readonly frame: readonly [Paint, Paint];
  readonly panes: "grid" | "arch" | "wide";
  readonly lamp: "cone" | "globe" | "paper" | "bulb" | "lantern";
  readonly shade: Paint;
  /** The top of the counter, its light and its edge. */
  readonly top: readonly [Paint, Paint, Paint];
  readonly stone: boolean;
  /** What is painted on the machine. */
  readonly accent: Paint;
}

const wall = (kind: Place["wall"]["kind"], ...hexes: readonly [string, string, string]): Place["wall"] => {
  const [light, body, shade] = paints(...hexes) as [Paint, Paint, Paint];
  return { kind, light, body, shade };
};
const floor = (kind: Place["floor"]["kind"], ...hexes: readonly [string, string, string]): Place["floor"] => {
  const [one, two, line] = paints(...hexes) as [Paint, Paint, Paint];
  return { kind, one, two, line };
};
const three = (...hexes: readonly [string, string, string]) => paints(...hexes) as unknown as readonly [Paint, Paint, Paint];
const two = (...hexes: readonly [string, string]) => paints(...hexes) as unknown as readonly [Paint, Paint];

export const PLACES: ReadonlyArray<Place> = [
  { name: "the old town", view: "houses", far: { far: "hills", ridge: three("#a9c4a0", "#86a886", "#68907a") }, falls: "none", wall: wall("paint", "#8fb0a0", "#7a9e8e", "#66897a"), dado: two("#3f5f54", "#32493f"), floor: floor("boards", "#b98452", "#a87446", "#7e5432"), frame: two("#3a2a22", "#6a4a34"), panes: "grid", lamp: "globe", shade: paint("#d8a648"), top: three("#b87a48", "#d89a62", "#7a4a2a"), stone: false, accent: paint("#3f7a68") },
  { name: "the harbour", view: "harbour", far: { far: "isles", ridge: three("#b8d0dc", "#94b4c8", "#7494b0") }, falls: "none", wall: wall("planks", "#f4f8fa", "#e2eaf0", "#c4d2de"), dado: two("#4a84b4", "#38688f"), floor: floor("boards", "#dcc8a8", "#cdb692", "#a48c68"), frame: two("#ffffff", "#c4d2de"), panes: "wide", lamp: "cone", shade: paint("#3f78a8"), top: three("#e8e4da", "#ffffff", "#b0aa9c"), stone: true, accent: paint("#e05a4a") },
  { name: "the mountains", view: "snow", far: { far: "alps", ridge: three("#ffffff", "#a8c0dc", "#7490b8") }, falls: "snow", wall: wall("planks", "#c08a58", "#aa7546", "#855832"), dado: two("#7a3a34", "#5c2a28"), floor: floor("boards", "#8a5c3a", "#7a4e30", "#553420"), frame: two("#4a2c1c", "#7a4e30"), panes: "grid", lamp: "lantern", shade: paint("#c23c3c"), top: three("#7a4a2c", "#a06a44", "#4a2a18"), stone: false, accent: paint("#c23c3c") },
  { name: "the big city", view: "avenue", far: { far: "skyline", ridge: three("#8a9cc0", "#6a7ca4", "#4e5e86") }, falls: "rain", wall: wall("brick", "#c4705a", "#a85844", "#7c3e32"), dado: two("#34343e", "#24242c"), floor: floor("checks", "#d8d4cc", "#4a4852", "#8a868c"), frame: two("#1e1e26", "#44444e"), panes: "grid", lamp: "bulb", shade: paint("#2a2a32"), top: three("#4a4650", "#6c6874", "#2a2830"), stone: true, accent: paint("#e8b440") },
  { name: "the gardens", view: "garden", far: { far: "cone", ridge: three("#ffffff", "#b0a8d4", "#8a84b8") }, falls: "petals", wall: wall("paint", "#f4e6d4", "#ead8c0", "#d0b898"), dado: two("#a87c54", "#86603e"), floor: floor("boards", "#d8b488", "#cca676", "#a88050"), frame: two("#5a3a28", "#86603e"), panes: "wide", lamp: "paper", shade: paint("#fff2dc"), top: three("#d8b080", "#f0cfa4", "#a47c4c"), stone: false, accent: paint("#e07aa8") },
  { name: "the station", view: "station", far: { far: "woods", ridge: three("#c89a5a", "#a8743c", "#7c522c") }, falls: "leaves", wall: wall("tiles", "#3f8a7c", "#2f7468", "#22584f"), dado: two("#e8dcc0", "#c8b890"), floor: floor("checks", "#e8dcc4", "#a8584a", "#8a7a68"), frame: two("#5a3a24", "#8a5c38"), panes: "arch", lamp: "globe", shade: paint("#d8a648"), top: three("#c9beb0", "#ece4d8", "#8c8274"), stone: true, accent: paint("#2f7468") },
  { name: "the canal", view: "canal", far: { far: "plain", ridge: three("#b8cc98", "#98b480", "#789868") }, falls: "rain", wall: wall("paper", "#e8b8a4", "#dca48e", "#c08470"), dado: two("#6a4a5a", "#523848"), floor: floor("boards", "#a07a58", "#8e6a4a", "#664a32"), frame: two("#ffffff", "#d8ccc4"), panes: "arch", lamp: "cone", shade: paint("#6a4a5a"), top: three("#8a5a44", "#b07c60", "#58362a"), stone: false, accent: paint("#4a84b4") },
  { name: "the desert", view: "desert", far: { far: "mesas", ridge: three("#f0b080", "#d4845a", "#a85c44") }, falls: "none", wall: wall("paint", "#f0c89c", "#e4b482", "#c8925e"), dado: two("#3f8a94", "#2f6a74"), floor: floor("checks", "#d88a5c", "#c4744a", "#9a5838"), frame: two("#2f6a74", "#4a9aa4"), panes: "arch", lamp: "lantern", shade: paint("#3f8a94"), top: three("#d4a878", "#f0cca0", "#9c7448"), stone: true, accent: paint("#3f8a94") },
];

/** How large somebody is so far from the counter (0) to the back wall (1), where the feet are, and how much one's own moves move it. */
export const sizeAt = (d: number): number => lerp(15, 6.9, d);
export const footAt = (edge: number, d: number): number => edge + lerp(70, -14, d);
export const sideAt = (d: number): number => lerp(1, 0.55, d);
/** Where the tables stand. */
export const TABLE = 0.62;

const WHITE = paint("#ffffff");
const DARK = paint("#1c1420");
/** How far below and over the counter's edge the windows end. */
const SILL = 50;
const LINTEL = 150;
/** The street: where the houses over there stand, and where one walks. */
const KERB = 31;
const STREET = 0.42;

interface Pane {
  readonly x: number;
  readonly wide: number;
}
interface Spot {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly colour: Paint;
  readonly from: number;
}

export class Parlour {
  readonly place: Place;
  private readonly still: Field;
  private washed: Field;
  private washedFor = -1;
  private lit: readonly [Field, Field] | undefined;
  private litFor = -1;
  private readonly far: Field;
  private readonly street: Field;
  private readonly spots: Spot[] = [];
  private readonly panes: Pane[] = [];
  /** Where the door is, as it is seen from the till. */
  readonly door: { readonly x: number; readonly wide: number };
  private readonly doorX: number;
  private readonly lamps: number[] = [];
  private readonly left: number;
  private readonly home: number;

  constructor(
    private readonly size: Size,
    /** Where the counter's far edge is. */
    private readonly edge: number,
    /** From where to where one looks, and where one stands most of the time. */
    cams: readonly [number, number, number],
    index: number,
    private readonly seed: number,
  ) {
    const { width } = size;
    const [from, to, home] = cams;
    this.place = PLACES[index]!;
    this.left = from;
    this.home = home;
    const wide = Math.ceil(width + (to - from) * 0.55) + 2;
    const door = width > 260 ? 38 : 32;
    this.doorX = Math.round(width - door - (width > 260 ? 26 : 8) + (home - from) * 0.55);
    this.door = { x: home + (this.doorX + door / 2 - (home - from) * 0.55 - width / 2) / 0.55, wide: door };
    const pane = this.place.panes === "wide" ? 104 : 80;
    for (let x = this.doorX - 24 - pane; x > -pane; x -= pane + 20) this.panes.push({ x, wide: pane });
    for (let x = this.doorX + door + 22; x < wide; x += pane + 20) this.panes.push({ x, wide: pane });
    for (let x = this.doorX - 62; x > (home - from) * 0.55 - 30; x -= 112) this.lamps.push(x - (home - from) * 0.55);
    this.still = picture(wide, size.height, (field) => this.build(field));
    this.washed = this.still;
    this.far = picture(width + (to - from) * 0.25 + 2, FAR.tall, (field) => {
      for (let piece = 0; piece * FAR.wide < field.width; piece++) field.stamp(farPiece(piece, this.place.far, seed + index), piece * FAR.wide, 0);
    });
    this.street = picture(width + (to - from) * STREET + 2, 150, (field) => this.across(field));
  }

  /** Where on the screen something is, that is so far to the side and so far off. */
  at(x: number, d: number, cam: number): number {
    return this.size.width / 2 + (x - cam) * sideAt(d);
  }

  // ── The room, which never moves ─────────────────────────────────────────

  private build(field: Field): void {
    const { place, edge } = this;
    const { width, height } = field;
    const { light, body, shade, kind } = place.wall;
    const foot = edge - 14;
    const ceiling = edge - LINTEL - 24;
    for (let y = 0; y < foot; y++) for (let x = 0; x < width; x++) {
      let colour = body;
      if (kind === "paint") colour = noise(x / 23, y >> 4) + dither(x, y) * 0.4 > 1.05 ? light : body;
      else if (kind === "brick") {
        const row = Math.floor(y / 6);
        const along = x + (row % 2) * 6;
        colour = y % 6 === 5 || along % 12 === 11 ? shade : hash(Math.floor(along / 12), row) > 0.72 ? light : hash(Math.floor(along / 12), row) < 0.16 ? mix(body, shade, 0.5) : body;
      } else if (kind === "tiles") colour = y % 9 === 8 || (x + (Math.floor(y / 9) % 2) * 7) % 14 === 13 ? shade : y % 9 === 0 || (x + (Math.floor(y / 9) % 2) * 7) % 14 === 0 ? light : body;
      else if (kind === "planks") colour = x % 11 === 10 ? shade : x % 11 === 0 ? light : hash(x >> 1, y >> 4) > 0.86 ? mix(body, shade, 0.3) : body;
      else colour = x % 18 < 9 ? body : light;
      if (kind === "paper" && x % 18 === 4 && y % 12 < 3) colour = shade;
      field.put(x, y, colour);
    }
    // Over it the ceiling, with its beams.
    if (ceiling > 0) {
      for (let y = 0; y < ceiling; y++) for (let x = 0; x < width; x++) field.put(x, y, mix(shade, DARK, 0.25 + ((ceiling - y) / ceiling) * 0.3));
      for (let beam = -8; beam < 9; beam++) {
        const near = width / 2 + beam * 74;
        const base = width / 2 + beam * 44;
        field.shape([[base - 3, ceiling], [base + 3, ceiling], [near + 7, 0], [near - 5, 0]], mix(place.frame[0], DARK, 0.2));
      }
      field.rect(0, ceiling - 1, width, 3, place.frame[1]);
      field.rect(0, ceiling + 2, width, 1, shade);
    }
    const [panel, line] = place.dado;
    field.rect(0, edge - SILL + 6, width, SILL - 20, panel);
    field.rect(0, edge - SILL + 5, width, 2, mix(panel, WHITE, 0.25));
    for (let x = 6; x < width; x += 28) {
      field.rect(x, edge - SILL + 11, 22, 1, line);
      field.rect(x, edge - SILL + 11, 1, 21, line);
      field.rect(x + 21, edge - SILL + 11, 1, 21, mix(panel, WHITE, 0.12));
    }
    field.rect(0, foot - 2, width, 2, line);

    // The floor runs off to where one's eyes are.
    const eyes = edge - 90;
    for (let y = foot; y < height; y++) {
      const near = y - eyes;
      const row = Math.floor(5_600 / near);
      for (let x = 0; x < width; x++) {
        const across = ((x - width / 2) * 76) / near;
        const board = Math.floor(across / 11);
        const { one, two: other, line: gap } = place.floor;
        let colour: Paint;
        if (place.floor.kind === "checks") colour = (board + row) & 1 ? one : other;
        else colour = across - board * 11 < 0.8 ? gap : (hash(board, 3) + hash(board, row >> 1) * 0.5) > 0.8 ? one : other;
        if (y < foot + 5) colour = mix(colour, DARK, 0.24 - (y - foot) * 0.04);
        field.put(x, y, colour);
      }
    }

    for (const { x, wide } of this.panes) this.window(field, x, wide);
    this.doorway(field);
    this.decor(field);
    // A lighter wall over where the door is, and the sign.
    const sign = Math.round(this.doorX + this.door.wide / 2 - 14);
    field.rect(sign, edge - LINTEL + 17, 29, 13, DARK);
    field.rect(sign + 1, edge - LINTEL + 18, 27, 11, place.dado[1]);
    letters(field, "COFFEE", sign + 3, edge - LINTEL + 21, paint("#ffe9b0"));
  }

  private window(field: Field, x: number, wide: number): void {
    const { edge, place } = this;
    const [dark, light] = place.frame;
    const [top, foot] = [edge - LINTEL, edge - SILL];
    const arch = place.panes === "arch" ? wide / 2 : 0;
    const inside = (column: number, row: number, less: number) => {
      const [dx, dy] = [column - (x + wide / 2 - 0.5), row - (top + arch * 0.62)];
      if (column < x + less || column >= x + wide - less || row < top + less || row >= foot - less) return false;
      return !arch || dy > 0 || (dx / (wide / 2 - less)) ** 2 + (dy / (arch * 0.62 - less)) ** 2 < 1;
    };
    for (let row = top - 1; row <= foot; row++) for (let column = x - 1; column <= x + wide; column++) {
      if (inside(column, row, 3)) field.cells[row * field.width + column] = column >= 0 && column < field.width && row >= 0 && row < field.height ? 0 : field.cells[row * field.width + column]!;
      else if (inside(column, row, 0)) field.put(column, row, inside(column + 1, row + 1, 1) && !inside(column - 1, row - 1, 0) ? light : dark);
    }
    const bar = (a: number, b: number, w: number, h: number) => {
      for (let row = b; row < b + h; row++) for (let column = a; column < a + w; column++) if (inside(column, row, 3)) field.put(column, row, dark);
    };
    if (place.panes === "grid") {
      for (const share of [1, 2]) bar(Math.round(x + (wide * share) / 3) - 1, top, 2, foot - top);
      bar(x, Math.round(top + (foot - top) * 0.34), wide, 2);
    } else if (place.panes === "arch") {
      bar(x + (wide >> 1) - 1, top, 2, foot - top);
      bar(x, Math.round(top + arch * 0.62), wide, 2);
    } else bar(x, top + 20, wide, 2);
    // The sill, and what somebody put on it.
    field.rect(x - 4, foot, wide + 8, 3, light);
    field.rect(x - 4, foot + 3, wide + 8, 1, dark);
    for (let pot = 0; pot < 3; pot++) {
      if (hash(x + pot, this.seed) < 0.35) continue;
      const at = x + 10 + pot * ((wide - 20) / 2);
      plant(field, at, foot, Math.floor(hash(x + pot, 7) * 5), hash(pot, x));
    }
  }

  private doorway(field: Field): void {
    const { edge, place, doorX: x } = this;
    const { wide } = this.door;
    const [dark, light] = place.frame;
    const [top, foot] = [edge - 14 - 96, edge - 14];
    field.rect(x - 4, top - 4, wide + 8, foot - top + 4, dark);
    field.rect(x - 4, top - 4, wide + 8, 1, light);
    field.rect(x - 4, top - 4, 1, foot - top + 4, light);
    for (let row = Math.max(0, top); row < foot; row++) for (let column = Math.max(0, x); column < Math.min(field.width, x + wide); column++) field.cells[row * field.width + column] = 0;
    // The mat.
    field.shape([[x - 2, foot + 1], [x + wide + 2, foot + 1], [x + wide + 9, foot + 9], [x - 9, foot + 9]], mix(place.dado[0], DARK, 0.3));
  }

  /** What hangs where there is wall left. */
  private decor(field: Field): void {
    const { edge, place, seed } = this;
    const gaps = [...this.panes.map(({ x, wide }) => x + wide + 10), ...this.panes.map(({ x }) => x - 10)].filter((x) => x > 4 && x < field.width - 4 && Math.abs(x - this.doorX - this.door.wide / 2) > this.door.wide / 2 + 14);
    for (const x of new Set(gaps)) {
      const kind = Math.floor(hash(x, seed) * 3);
      const y = edge - 104;
      if (kind === 0) {
        // Small pictures, one over the other.
        for (let row = 0; row < 3; row++) {
          field.rect(x - 6, y + row * 16, 12, 13, place.frame[0]);
          field.rect(x - 5, y + row * 16 + 1, 10, 11, paints("#f0e0c0", "#a8d0e0", "#f0b0a0", "#c8d8a0")[Math.floor(hash(x, row) * 4)]!);
          field.disc(x + hash(row, x) * 4 - 2, y + 6 + row * 16, 2.2, paints("#e05a4a", "#3f7a68", "#4a5a9a", "#e8b440")[Math.floor(hash(row, x + 3) * 4)]!);
        }
      } else if (kind === 1) {
        // A lamp on the wall.
        field.rect(x - 1, y + 8, 3, 9, place.frame[1]);
        field.shape([[x - 5, y + 8], [x + 6, y + 8], [x + 3, y - 1], [x - 2, y - 1]], paint("#ffe6b0"));
        this.spots.push({ x, y: y + 5, r: 26, colour: paint("#ffcf7a"), from: 0.2 });
      } else {
        // Cups on hooks.
        field.rect(x - 8, y, 17, 2, place.frame[0]);
        for (let cup = 0; cup < 3; cup++) {
          field.rect(x - 7 + cup * 6, y + 3, 4, 5, paints("#ffffff", "#e8b440", "#c8483c", "#5a9ac4")[Math.floor(hash(x, cup) * 4)]!);
          field.put(x - 3 + cup * 6, y + 5, WHITE);
        }
      }
    }
  }

  // ── What is outside ─────────────────────────────────────────────────────

  /** The other side of the street. Its foot is the foot of the picture, less `KERB`. */
  private across(field: Field): void {
    const { view } = this.place;
    const { seed } = this;
    const { width } = field;
    const low = field.height - KERB;
    const ground = (light: string, body: string) => {
      field.rect(0, low, width, KERB, paint(body));
      field.rect(0, low, width, 2, paint(light));
      for (let x = 0; x < width; x++) for (let y = low + 3; y < field.height; y++) if (hash(x, y) > 0.95) field.put(x, y, paint(light));
    };
    const light = (x: number, y: number, r: number, colour: string, from = 0.3) => this.spots.push({ x: x + 100_000, y, r, colour: paint(colour), from });
    const lampPost = (x: number) => {
      field.rect(x, low - 42, 2, 42, paint("#2c2c38"));
      field.rect(x - 3, low - 46, 8, 5, paint("#ffe9b0"));
      field.rect(x - 4, low - 48, 10, 2, paint("#2c2c38"));
      light(x + 1, low - 43, 22, "#ffd98a");
    };
    const tree = (x: number, colours: readonly [string, string, string], size: number) => {
      field.rect(x - 1, low - size * 0.9, 3, size * 0.9, paint("#5e4230"));
      for (let puff = 0; puff < 9; puff++) field.disc(x + (hash(puff, x) - 0.5) * size * 1.1, low - size * (0.9 + hash(x, puff) * 0.7), size * (0.22 + hash(puff + 3, x) * 0.16), paint(colours[puff < 3 ? 2 : puff < 7 ? 1 : 0]!));
    };
    const pine = (x: number, tall: number, snow: boolean) => {
      for (let row = 0; row < tall; row++) {
        const half = ((row % 9) * 0.5 + (row / tall) * 7 + 1) * (tall / 44);
        field.run(x - half, x + half, low - tall + row, snow && row % 9 > 5 ? paint("#eef4ff") : paint(row % 9 > 6 ? "#2c5a48" : "#3f7a5c"));
      }
    };
    const fronts = (kinds: "town" | "canal" | "city") => {
      for (let x = -8, count = 0; x < width; count++) {
        const any = (which: number) => hash(count, seed + which);
        const wide = kinds === "canal" ? 24 + Math.floor(any(1) * 12) : kinds === "city" ? 52 + Math.floor(any(1) * 30) : 34 + Math.floor(any(1) * 22);
        const tall = kinds === "city" ? 112 + any(2) * 40 : 52 + any(2) * 34;
        const colour = paints(...(kinds === "city" ? ["#8a7a86", "#a8806c", "#6a7488", "#b89c84"] : ["#e8b088", "#d88a78", "#f0d49c", "#a8c4b4", "#c8a0b0", "#94b0cc", "#b05a4a"]))[Math.floor(any(3) * (kinds === "city" ? 4 : 7))]!;
        const top = Math.round(low - tall);
        const shade = mix(colour, paint("#3a2a44"), 0.24);
        field.rect(x, top, wide, tall, colour);
        field.rect(x + wide - 3, top, 3, tall, shade);
        const roof = paints("#8a4a3c", "#5a4a5a", "#6a5a50")[Math.floor(any(4) * 3)]!;
        if (kinds === "canal") for (let step = 0; step < 5; step++) field.rect(x + step * wide * 0.1, top - 3 - step * 4, wide * (1 - step * 0.2), 4, step === 4 ? WHITE : colour);
        else if (kinds === "town") field.shape([[x - 2, top + 1], [x + wide + 2, top + 1], [x + wide - 6, top - 13], [x + 6, top - 13]], roof);
        else field.rect(x - 1, top, wide + 2, 3, shade);
        const cols = Math.max(2, Math.floor(wide / 14));
        for (let row = 0; top + 8 + row * 17 < low - 26; row++) for (let col = 0; col < cols; col++) {
          const [wx, wy] = [x + ((col + 0.5) * wide) / cols - 3, top + 7 + row * 17];
          field.rect(wx, wy, 7, 10, paint("#48587a"));
          field.rect(wx, wy, 7, 1, shade);
          field.rect(wx + 1, wy + 2, 2, 4, paint("#7c94b8"));
          field.rect(wx - 1, wy + 10, 9, 1, WHITE);
          if (hash(row * 9 + col, count + seed) > 0.42) this.spots.push({ x: wx + 100_000, y: wy, r: -7, colour: paint(hash(col, row + count) > 0.8 ? "#a8c8ff" : "#ffd98a"), from: 0.18 + hash(row, col + count) * 0.6 });
        }
        // The shop below.
        const cloth = paints("#c8483c", "#3f7a68", "#4a5a9a", "#e8b440", "#a85a8a")[Math.floor(any(5) * 5)]!;
        field.rect(x + 3, low - 19, wide - 7, 19, paint("#3c4660"));
        field.rect(x + 3, low - 19, wide - 7, 1, shade);
        this.spots.push({ x: x + 4 + 100_000, y: low - 17, r: -(wide - 10), colour: paint("#ffe2a0"), from: 0.28 });
        for (let stripe = 0; stripe < wide - 2; stripe++) for (let row = 0; row < 6; row++) if (row < 5 || stripe % 6 < 4) field.put(x + 1 + stripe, low - 25 + row, Math.floor(stripe / 3) % 2 ? WHITE : cloth);
        x += wide + (kinds === "city" ? 3 : 0);
      }
    };
    if (view === "houses") {
      ground("#c8b8a4", "#a89886");
      fronts("town");
      for (let x = 30; x < width; x += 118) lampPost(x);
      for (let x = 88; x < width; x += 118) tree(x, ["#a8d080", "#78aa5c", "#50804a"], 26);
    } else if (view === "avenue") {
      ground("#8a8a98", "#5e5e6c");
      fronts("city");
      for (let x = 50; x < width; x += 96) lampPost(x);
      for (let x = 14; x < width; x += 140) {
        const sign = ["BOOKS", "RAMEN", "JAZZ", "HOTEL"][Math.floor(hash(x, seed) * 4)]!;
        field.rect(x, low - 74, 11, sign.length * 6 + 5, paint("#22223a"));
        letters(field, sign, x + 4, low - 71, paint("#ff7ab0"), 1, true);
        light(x + 5, low - 58, 26, "#ff5a9a", 0.15);
      }
    } else if (view === "canal") {
      ground("#c8b8a4", "#8a7a70");
      fronts("canal");
      field.rect(0, low - 2, width, KERB, paint("#4a7a90"));
      field.rect(0, low - 4, width, 3, paint("#a89484"));
    } else if (view === "harbour") {
      // Water up to where the sky begins.
      field.rect(0, low - 34, width, 34, paint("#5aa4cc"));
      for (let y = low - 34; y < low; y++) for (let x = 0; x < width; x++) if (hash(x >> 2, y) > 0.9) field.put(x, y, paint("#a0d8ec"));
      ground("#d8c4a0", "#b89c78");
      for (let x = 20; x < width; x += 58) {
        field.rect(x, low - 9, 5, 10, paint("#4a4a58"));
        field.rect(x - 1, low - 10, 7, 3, paint("#6a6a7a"));
        for (let link = 0; link < 53; link++) field.put(x + 5 + link, low - 6 + Math.sin((link / 53) * Math.PI) * 4, paint("#8a7a60"));
      }
      // A light at the end of the pier.
      const x = width * 0.42;
      for (let row = 0; row < 62; row++) field.run(x - 5 - row * 0.05, x + 5 + row * 0.05, low - 92 + row, Math.floor(row / 12) % 2 ? paint("#e05a4a") : WHITE);
      field.rect(x - 6, low - 100, 13, 9, paint("#ffe9b0"));
      field.shape([[x - 7, low - 100], [x + 8, low - 100], [x, low - 108]], paint("#e05a4a"));
      field.rect(x - 14, low - 31, 29, 5, paint("#8a7a70"));
      light(x, low - 96, 40, "#fff0b8", 0.2);
    } else if (view === "snow") {
      ground("#ffffff", "#dce8f8");
      for (let x = 6; x < width; x += 15 + hash(x, 5) * 26) pine(x, 26 + hash(x, seed) * 34, true);
      for (let x = 70; x < width; x += 190) {
        field.rect(x, low - 30, 50, 30, paint("#8a5a38"));
        for (let row = 4; row < 30; row += 5) field.rect(x, low - 30 + row, 50, 1, paint("#6a4228"));
        field.shape([[x - 8, low - 27], [x + 58, low - 27], [x + 25, low - 52]], WHITE);
        for (const wx of [8, 34]) {
          field.rect(x + wx, low - 22, 9, 9, paint("#48587a"));
          this.spots.push({ x: x + wx + 100_000, y: low - 22, r: -9, colour: paint("#ffd98a"), from: 0.2 });
        }
        field.rect(x + 21, low - 18, 9, 18, paint("#4a2c1c"));
      }
    } else if (view === "station") {
      ground("#c8c0b4", "#98908a");
      field.rect(0, low - 3, width, 6, paint("#5a4a44"));
      field.rect(0, low - 5, width, 2, paint("#c8c8d0"));
      for (let x = 40; x < width; x += 100) {
        field.rect(x, low - 64, 4, 60, paint("#2f5a50"));
        field.shape([[x - 30, low - 66], [x + 34, low - 66], [x + 24, low - 74], [x - 20, low - 74]], paint("#3f7468"));
        light(x + 2, low - 60, 26, "#ffe2a0");
      }
    } else if (view === "garden") {
      ground("#b8d890", "#8cb868");
      for (let x = 10; x < width; x += 44 + hash(x, 5) * 30) tree(x, ["#ffd4e4", "#f8a8c8", "#d880a8"], 30 + hash(x, seed) * 16);
      field.rect(0, low - 10, width, 11, paint("#6a9a58"));
      for (let x = 0; x < width; x++) if (hash(x, 9) > 0.6) field.put(x, low - 11 - (hash(x, 4) > 0.5 ? 1 : 0), paint(hash(x, 2) > 0.8 ? "#ffe08a" : "#8cb868"));
      for (let x = 60; x < width; x += 170) {
        field.rect(x, low - 20, 7, 20, paint("#a8a0a0"));
        field.rect(x - 4, low - 26, 15, 6, paint("#ffe9b0"));
        field.shape([[x - 8, low - 26], [x + 15, low - 26], [x + 3, low - 33]], paint("#8a8288"));
        light(x + 3, low - 23, 20, "#ffd98a");
      }
    } else {
      ground("#f4cc98", "#e0ae78");
      for (let x = 0; x < width; x++) {
        const dune = 8 + noise(x / 40, seed) * 14;
        for (let row = 0; row < dune; row++) field.put(x, low - row, row > dune - 2 ? paint("#ffe0b0") : paint("#ecbc88"));
      }
      for (let x = 24; x < width; x += 52 + hash(x, 6) * 40) {
        const tall = 24 + hash(x, seed) * 22;
        const [body, lit] = [paint("#4a8a5a"), paint("#74b47c")];
        field.rect(x, low - tall, 6, tall, body);
        field.rect(x + 1, low - tall, 1, tall, lit);
        for (const arm of [-1, 1]) {
          const up = tall * (0.4 + hash(x, arm + 3) * 0.2);
          field.rect(arm < 0 ? x - 7 : x + 6, low - up, 7, 4, body);
          field.rect(arm < 0 ? x - 7 : x + 10, low - up - 10, 4, 12, body);
        }
      }
    }
  }

  /** Who and what goes by, in front of all that. `wet`: how hard it rains. */
  private goBy(field: Field, t: number, cam: number, hour: Hour, wet: number): void {
    const { edge, place, seed } = this;
    const { width } = field;
    const tone = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.8);
    const off = (cam - this.left) * 0.46;
    /** One every so many seconds, that takes so long from the one side to the other. */
    const each = (every: number, long: number, salt: number, wide: number, draw: (x: number, way: -1 | 1, index: number) => void) => {
      const now = t / every + hash(salt, seed);
      for (let index = Math.floor(now - long / every); index <= now; index++) {
        const share = ((now - index) * every) / long + (hash(index, salt) - 0.5) * 0.06;
        if (share < 0 || share > 1) continue;
        const way = hash(index, salt + 1) > 0.5 ? 1 : -1;
        draw((way > 0 ? lerp(-wide, width * 1.3 + wide, share) : lerp(width * 1.3 + wide, -wide, share)) - off, way, index);
      }
    };
    const road = edge - 27;
    const night = hour.night;
    const lit = (x: number, y: number, w: number, h: number) => field.rect(x, y, w, h, mix(paint("#a8d0ec"), paint("#ffe2a0"), night));
    const { view } = place;
    if (view === "station") each(31, 9, 40, 420, (x, way, index) => {
      const colour = tone(paints("#c8483c", "#3f7a68", "#4a5a9a", "#e8b440")[Math.floor(hash(index, 3) * 4)]!);
      for (let car = 0; car < 4; car++) {
        const at = x - 210 + car * 106;
        field.rect(at, edge - KERB - 47, 103, 42, colour);
        field.rect(at, edge - KERB - 47, 103, 5, tone(paint("#e8e2d4")));
        field.rect(at, edge - KERB - 14, 103, 2, tone(WHITE));
        for (let one = 0; one < 6; one++) {
          lit(at + 5 + one * 16, edge - KERB - 38, 11, 15);
          if (hash(index * 4 + car, one) > 0.35) field.oval(at + 10 + one * 16, edge - KERB - 26, 3, 4, tone(paints("#5a4a5a", "#8a5636", "#3a3844")[one % 3]!));
        }
        for (const wheel of [14, 26, 78, 90]) field.disc(at + wheel, edge - KERB - 4, 4, DARK);
      }
      if (night > 0.3) field.glow(x + way * 215, edge - KERB - 18, 30, paint("#fff0c0"), 0.6 * night);
    });
    if (view === "houses" || view === "avenue") {
      each(26, 11, 50, 130, (x, _, index) => {
        // The tram, or a bus.
        const colour = tone(paints("#e8b440", "#c8483c", "#e8e2d4")[Math.floor(hash(index, 3) * 3)]!);
        field.rect(x - 58, road - 40, 116, 38, colour);
        field.rect(x - 58, road - 40, 116, 4, tone(WHITE));
        field.rect(x - 58, road - 12, 116, 3, mix(colour, DARK, 0.3));
        for (let one = 0; one < 7; one++) {
          lit(x - 53 + one * 15.6, road - 33, 12, 16);
          if (hash(index, one + 9) > 0.4) field.oval(x - 47 + one * 15.6, road - 20, 3, 5, tone(paints("#5a4a5a", "#8a5636", "#3a3844")[one % 3]!));
        }
        for (const wheel of [-40, -26, 26, 40]) field.disc(x + wheel, road - 3, 5, DARK);
        field.line(x, road - 40, x + 9, road - 58, DARK);
      });
      each(11, 8, 60, 40, (x, way, index) => {
        const colour = tone(paints("#c8483c", "#5a9ac4", "#e8e2d4", "#3f7a68", "#e0a03c", "#4a4a5a")[Math.floor(hash(index, 3) * 6)]!);
        field.shape([[x - 20, road - 4], [x + 20, road - 4], [x + 20, road - 12], [x + 13, road - 13], [x + 7, road - 21], [x - 9, road - 21], [x - 15, road - 13], [x - 20, road - 12]], colour);
        lit(x - 8, road - 19, 7, 7);
        lit(x + 1, road - 19, 6, 7);
        for (const wheel of [-12, 12]) field.disc(x + wheel, road - 3, 4, DARK);
        if (night > 0.3) field.glow(x + way * 25, road - 9, 16, paint("#fff0c0"), 0.7 * night);
      });
    }
    if (view === "harbour" || view === "canal") each(view === "canal" ? 17 : 21, 38, 70, 60, (x, way, index) => {
      const y = view === "canal" ? edge - KERB + 9 : edge - KERB - 9 - hash(index, 2) * 14;
      const bob = Math.round(Math.sin(t * 1.3 + index));
      const hull = tone(paints("#c8483c", "#3f7a68", "#ffffff", "#4a5a9a")[Math.floor(hash(index, 3) * 4)]!);
      field.shape([[x - 24, y - 9 + bob], [x + 24, y - 9 + bob], [x + 18, y + bob], [x - 18, y + bob]], hull);
      if (view === "harbour") {
        field.rect(x, y - 54 + bob, 1, 45, tone(paint("#6a4a34")));
        field.shape([[x + way * 2, y - 52 + bob], [x + way * 2, y - 12 + bob], [x + way * 23, y - 12 + bob]], tone(WHITE));
        field.shape([[x - way * 2, y - 46 + bob], [x - way * 2, y - 12 + bob], [x - way * 15, y - 12 + bob]], tone(paint("#ffd4a8")));
      } else {
        field.rect(x - 13, y - 18 + bob, 26, 9, tone(paint("#f0e6d0")));
        for (let one = 0; one < 3; one++) lit(x - 10 + one * 8, y - 16 + bob, 5, 5);
      }
    });
    if (view === "snow") {
      // Up the mountain and down again, all day.
      const [x0, y0, slope] = [-off, edge - 128, 0.16];
      for (let x = 0; x < width; x++) field.put(x, y0 + (x - x0) * slope, tone(paint("#4a5468")));
      for (let car = 0; car < 8; car++) {
        const x = wrap(car * 96 + t * 7, 768) - 60 - off;
        const y = Math.round(y0 + (x - x0) * slope);
        field.rect(x, y, 1, 9, tone(paint("#4a5468")));
        field.rect(x - 7, y + 9, 15, 13, tone(car % 2 ? paint("#c23c3c") : paint("#e8b440")));
        lit(x - 5, y + 11, 11, 5);
      }
    }
    if (view === "desert") each(43, 40, 80, 90, (x, way, index) => {
      for (let one = 0; one < 3; one++) {
        const [cx, y, hide] = [x - way * one * 38, edge - KERB + 2, tone(paint(one % 2 ? "#c08a54" : "#a8743f"))];
        const step = Math.sin(t * 3 + one) * 3;
        for (const leg of [-9, -5, 7, 11]) field.line(cx + leg, y - 14, cx + leg + (leg % 2 ? step : -step), y, hide, 2);
        field.oval(cx, y - 18, 14, 6, hide);
        field.oval(cx - 1, y - 24, 6, 6, hide);
        field.line(cx + way * 13, y - 18, cx + way * 20, y - 31, hide, 3);
        field.oval(cx + way * 23, y - 32, 5, 3, hide);
        field.rect(cx - 6, y - 24, 11, 5, tone(paints("#c8483c", "#3f8a94", "#e8b440")[(index + one) % 3]!));
      }
    });
    // Those on foot.
    const busy = view === "avenue" ? 2.6 : view === "desert" ? 9 : 4.2;
    each(busy, 26, 90, 16, (x, way, index) => {
      if (x < -20 || x > width + 20) return;
      const guest = guestOf(index + 4_000);
      person(field, guest, x, edge - 17, 5.6, { turn: way, walk: t * 1.9 + index, wash: hour.wash, share: hour.share * 0.75, t });
      if (wet > 0.25 && index % 3) {
        const cloth = tone(paints("#c8483c", "#e8b440", "#4a5a9a", "#3a3844", "#e07aa8")[wrap(index, 5)]!);
        const y = edge - 17 - (guest.child ? 54 : 66);
        for (let row = 0; row < 7; row++) field.run(x - 6 - row * 1.3, x + 6 + row * 1.3, y + row, row === 6 ? mix(cloth, DARK, 0.3) : cloth);
        field.rect(x, y + 7, 1, 18, DARK);
      }
      if (index % 7 === 3) {
        // With a dog.
        const [dx, y, hide] = [x + way * 13, edge - 17, tone(paints("#c08a54", "#4a4038", "#e8e2d4")[index % 3 < 0 ? 0 : index % 3]!)];
        field.rect(dx - 5, y - 7, 10, 4, hide);
        field.rect(dx + way * 5 - 2, y - 11, 5, 5, hide);
        for (const leg of [-4, 3]) field.rect(dx + leg + Math.round(Math.sin(t * 9 + leg)), y - 3, 1, 3, hide);
        field.put(dx - way * 6, y - 8 - Math.round(Math.abs(Math.sin(t * 12)) * 2), hide);
      }
    });
  }

  /** What falls from the sky outside. */
  private weather(field: Field, t: number, wet: number): void {
    const { edge, place, seed } = this;
    const [top, low] = [edge - LINTEL, edge - 14];
    const many = field.width / 4;
    if (place.falls === "rain") {
      if (wet < 0.05) return;
      for (let drop = 0; drop < many * wet * 1.6; drop++) {
        const y = wrap(hash(drop, seed) * 150 + t * (230 + hash(drop, 2) * 90), 150) + top;
        const x = wrap(hash(drop, 3) * field.width - (y - top) * 0.16, field.width);
        for (let row = 0; row < 7; row++) field.tint(x - row * 0.16, y + row, paint("#d8ecff"), 0.45);
      }
    } else if (place.falls !== "none") {
      const colours = place.falls === "snow" ? [WHITE] : place.falls === "petals" ? paints("#ffd4e4", "#f8a8c8") : place.falls === "leaves" ? paints("#e08a3c", "#c8582c", "#e8b440") : paints("#fff8e8");
      for (let flake = 0; flake < many * 0.8; flake++) {
        const fall = place.falls === "snow" ? 17 : 12;
        const y = wrap(hash(flake, seed) * 150 + t * (fall + hash(flake, 2) * 12), low - top) + top;
        const x = wrap(hash(flake, 3) * field.width + Math.sin(t * 0.8 + flake) * 8 + t * 6, field.width);
        const big = hash(flake, 5) > 0.6 ? 2 : 1;
        field.rect(x, y, big, big === 2 && place.falls === "snow" ? 2 : 1, colours[flake % colours.length]!);
      }
    }
  }

  /** How hard it rains, 0 to 1. */
  wet(t: number): number {
    return this.place.falls === "rain" ? clamp((noise(t / 47, this.seed + 3) - 0.28) * 2.2) : 0;
  }

  // ── All of it ───────────────────────────────────────────────────────────

  /** `ajar`: how far the door is open. `dark`: how far the lights are out. `gust`: how much the lamps swing. */
  paint(field: Field, { t, day, cam, ajar, dark, gust }: { t: number; day: number; cam: number; ajar: number; dark: number; gust: number }): void {
    const { edge, size } = this;
    const hour = hourAt(day);
    const wet = this.wet(t);
    const [top, low] = [Math.max(0, edge - LINTEL), edge - 14];
    const grey = mix(hour.sky[1], paint("#7a8494"), 0.5);
    const gloom = clamp(wet * 1.2) * 0.75;
    field.sky(stopsOf(gloom > 0 ? { ...hour, sky: [mix(hour.sky[0], grey, gloom), mix(hour.sky[1], grey, gloom), mix(hour.sky[2], grey, gloom)] } : hour), top - 20, low);
    if (gloom < 0.4) {
      stars(field, t, hour.night, { bottom: Math.max(1, edge - 60), seed: this.seed });
      sunAndMoon(field, day, edge - 50);
    }
    const turned = cam - this.left;
    // The light outside changes slowly: what it does to the houses is worked out once a second.
    const second = Math.floor(day * 460);
    if (second !== this.litFor) {
      this.litFor = second;
      const over = (from: Field, colour: Paint, much: number) => picture(from.width, from.height, (into) => into.stamp(from, 0, 0, { wash: colour, share: much }));
      this.lit = [over(this.far, mix(hour.air, grey, gloom), 0.42 + hour.share * 0.4), over(this.street, hour.wash, Math.min(0.85, hour.share * 0.95 + gloom * 0.15))];
    }
    field.stamp(this.lit![0], -turned * 0.25, edge - KERB - 14 - FAR.tall);
    field.stamp(this.lit![1], -turned * STREET, edge - 150);
    for (const { x, y, r, colour, from } of this.spots) {
      if (x < 50_000 || hour.night <= from) continue;
      const at = Math.round(x - 100_000 - turned * STREET);
      const up = edge - 150 + y;
      if (r < 0) field.rect(at, up, -r, r === -7 ? 10 : 9, mix(field.at(at + 1, up + 3) || colour, colour, clamp((hour.night - from) * 4)));
      else field.glow(at, up, r, colour, 0.6 * hour.night);
    }
    this.goBy(field, t, cam, hour, wet);
    this.weather(field, t, wet);

    // The door, as far as it is open.
    const [dark1, light] = this.place.frame;
    const doorAt = Math.round(this.doorX - turned * 0.55);
    const [head, wide] = [edge - 14 - 96, this.door.wide];
    const leaf = Math.max(4, Math.round(wide * (1 - ajar * 0.8)));
    const slant = Math.round(ajar * 7);
    for (let column = 0; column < leaf; column++) {
      const more = Math.round((column / leaf) * slant);
      const rim = column < 4 || column >= leaf - 4;
      for (let row = head; row < low + more; row++) {
        const up = row - head;
        if (rim || up < 5 || (up > 62 && up < 66) || row > low + more - 6) field.put(doorAt + column, row, up === 4 || up === 65 || column === leaf - 4 ? light : dark1);
        else if (up >= 66) field.put(doorAt + column, row, mix(this.place.dado[0], dark1, 0.2));
      }
    }
    field.rect(doorAt + leaf - 6, head + 52, 2, 8, paint("#e8c060"));

    // The room, in the light there is.
    const share = clamp(hour.night * 0.3 + gloom * 0.06);
    if (Math.abs(share - this.washedFor) > 0.012) {
      this.washedFor = share;
      this.washed = share < 0.012 ? this.still : picture(this.still.width, this.still.height, (into) => into.stamp(this.still, 0, 0, { wash: paint("#2a1638"), share }));
    }
    field.stamp(this.washed, -turned * 0.55, 0);
    // By day the sun lies on the floor under the windows.
    const sun = clamp(1 - hour.night * 3) * (1 - gloom) * (1 - dark);
    if (sun > 0.1) for (const { x, wide: pane } of this.panes) {
      const at = x - turned * 0.55;
      for (let row = 0; row < 44; row += 1) {
        const lean = row * lerp(-1.4, 1.4, clamp(day / 0.6));
        for (let column = 4; column < pane - 4; column++) if ((column % Math.round(pane / 3)) > 2 && dither(Math.round(at + column + lean), low + row) < 0.7 * (1 - row / 44)) field.tint(at + column + lean, low + row, paint("#fff0c0"), 0.3 * sun);
      }
    }
    // On the glass: light that lies across it, and drops that run down.
    for (const { x, wide: pane } of this.panes) {
      const at = Math.round(x - turned * 0.55);
      if (wet > 0.1) for (let drop = 0; drop < 26 * wet; drop++) {
        const dx = 4 + hash(drop, x) * (pane - 9);
        const age = wrap(t * (0.1 + hash(drop, 4) * 0.16) + hash(drop, 9), 1);
        const y = edge - LINTEL + 6 + age * (LINTEL - SILL - 14);
        for (let row = 0; row < 5; row++) field.tint(at + dx, y - row, WHITE, 0.6 - row * 0.1);
      } else for (let row = 0; row < 40; row++) for (const line of [0, 1, 5]) field.tint(at + pane * 0.72 + line - row * 0.5, edge - LINTEL + 8 + row, WHITE, 0.16 * (1 - hour.night));
    }
    // The bell over the door.
    const ring = Math.sin(t * 19) * gust * 3;
    field.rect(doorAt + wide / 2 + 6, head - 7, 1, 5, paint("#8a6a3a"));
    field.disc(doorAt + wide / 2 + 6 + ring, head, 2.4, paint("#ffd34d"));

    const on = clamp((hour.night - 0.05) * 3 + gloom * 0.6) * (1 - dark);
    for (const { x, y, r, colour } of this.spots) if (x < 50_000 && on > 0.05) field.glow(x - turned * 0.55, y, r, colour, 0.5 * on);
    this.lamps.forEach((x, index) => {
      const at = x - (cam - this.home) * 0.72;
      if (at < -40 || at > size.width + 40) return;
      const sway = Math.sin(t * 1.9 + index) * (0.6 + gust * 5);
      this.lamp(field, at, sway, on, hour.night);
    });
  }

  private lamp(field: Field, x: number, sway: number, on: number, night: number): void {
    const { edge, place } = this;
    const y = edge - 128;
    field.line(x, 0, x + sway, y, DARK);
    const at = Math.round(x + sway);
    const [glass, warm] = [mix(paint("#fff4dc"), paint("#d8ccc0"), 1 - on), mix(paint("#b8a890"), paint("#fff0b8"), on)];
    const { shade } = place;
    if (place.lamp === "cone") {
      field.shape([[at - 3, y], [at + 4, y], [at + 15, y + 12], [at - 14, y + 12]], shade);
      field.shape([[at - 3, y], [at - 1, y], [at - 8, y + 12], [at - 14, y + 12]], mix(shade, WHITE, 0.3));
      field.oval(at, y + 13, 12, 1.6, warm);
    } else if (place.lamp === "globe") {
      field.rect(at - 2, y - 2, 5, 4, shade);
      field.disc(at, y + 10, 9, mix(glass, warm, 0.5));
      field.disc(at - 2, y + 8, 5, glass);
    } else if (place.lamp === "paper") {
      field.oval(at, y + 11, 17, 13, mix(shade, warm, on * 0.6));
      for (let rib = -8; rib < 12; rib += 5) field.run(at - 17 * Math.sqrt(Math.max(0, 1 - (rib / 13) ** 2)), at + 17 * Math.sqrt(Math.max(0, 1 - (rib / 13) ** 2)), y + 11 + rib, mix(shade, paint("#a88a68"), 0.3));
    } else if (place.lamp === "bulb") {
      field.rect(at - 2, y - 3, 5, 6, shade);
      field.oval(at, y + 9, 5, 7, mix(paint("#c8a878"), paint("#ffdf9a"), on));
      field.line(at - 2, y + 11, at, y + 5, mix(paint("#8a5a34"), WHITE, on));
      field.line(at, y + 5, at + 2, y + 11, mix(paint("#8a5a34"), WHITE, on));
    } else {
      field.shape([[at - 6, y + 1], [at + 7, y + 1], [at + 1, y - 5]], shade);
      field.rect(at - 6, y + 1, 13, 15, mix(paint("#b8906a"), paint("#ffd98a"), on));
      for (const bar of [-6, 0, 6]) field.rect(at + bar, y + 1, 1, 15, shade);
      field.rect(at - 7, y + 16, 15, 2, shade);
    }
    if (on > 0.05) field.glow(at, y + 12, 46, paint("#ffcf7a"), 0.42 * on * (0.4 + night * 0.6));
  }
}

/** Something green in a pot. */
export function plant(field: Field, x: number, foot: number, kind: number, dice: number): void {
  const pot = paints("#c8744a", "#e8e2d4", "#5a9ac4", "#e8b440")[Math.floor(dice * 4)]!;
  const [leaf, lit] = paints("#4a8a4a", "#7cb86a") as [Paint, Paint];
  field.rect(x - 4, foot - 7, 9, 7, pot);
  field.rect(x - 5, foot - 8, 11, 2, mix(pot, WHITE, 0.3));
  if (kind === 0) for (let blade = -3; blade < 4; blade++) field.line(x, foot - 8, x + blade * 3, foot - 24 + Math.abs(blade) * 4, blade % 2 ? leaf : lit, 2);
  else if (kind === 1) {
    field.oval(x, foot - 15, 5, 8, leaf);
    for (let spine = 0; spine < 8; spine++) field.put(x - 4 + ((spine * 5) % 9), foot - 21 + ((spine * 3) % 13), lit);
    field.disc(x + 1, foot - 23, 1.6, paint("#f07aa0"));
  } else if (kind === 2) for (let stem = -1; stem < 2; stem++) {
    field.line(x, foot - 8, x + stem * 5, foot - 20, leaf);
    field.disc(x + stem * 5, foot - 21, 2.4, paints("#f0705a", "#ffd34d", "#e07aa8")[stem + 1]!);
    field.put(x + stem * 5, foot - 21, WHITE);
  } else for (let puff = 0; puff < 7; puff++) field.disc(x + (hash(puff, kind) - 0.5) * 15, foot - 11 - hash(kind, puff) * 11, 3.2, puff % 3 ? leaf : lit);
}
