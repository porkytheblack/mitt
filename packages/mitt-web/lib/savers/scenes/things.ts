import { clamp, dither, Field, hash, mix, paint, picture, type Paint } from "../field";

// What stands beside a road that is driven along: each is drawn for the size
// it is seen at, so that it is as crisp a long way off as right beside the car.

const inks = new Map<string, Paint>();
/** A colour by its name in hex, worked out once. */
export function ink(hex: string): Paint {
  let colour = inks.get(hex);
  if (colour === undefined) inks.set(hex, (colour = paint(hex)));
  return colour;
}

/** What shines after dark: where on the thing, how far, in what colour. */
interface Lamp {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly colour: Paint;
}

type Corner = readonly [x: number, y: number];

/** Somewhere to draw where the thing is one unit tall, its foot in the middle at 0, 0. */
export class Art {
  readonly lamps: Lamp[] = [];

  constructor(
    readonly field: Field,
    readonly x: number,
    readonly h: number,
    readonly seed: number,
  ) {}

  /** One of the dice of this one. */
  any(which: number): number {
    return hash(this.seed, which);
  }
  one<T>(which: number, of: ReadonlyArray<T>): T {
    return of[Math.floor(this.any(which) * of.length)]!;
  }
  box(left: number, low: number, right: number, high: number, colour: string): void {
    const { h, x } = this;
    const [a, b] = [Math.round(x + left * h), Math.round(x + right * h)];
    const [top, foot] = [Math.round(h - high * h), Math.round(h - low * h)];
    this.field.rect(a, top, Math.max(1, b - a), Math.max(1, foot - top), ink(colour));
  }
  oval(cx: number, cy: number, rx: number, ry: number, colour: string): void {
    this.field.oval(Math.round(this.x + cx * this.h), Math.round(this.h - cy * this.h), rx * this.h, Math.max(0.4, ry * this.h), ink(colour));
  }
  shape(colour: string, ...corners: ReadonlyArray<Corner>): void {
    this.field.shape(corners.map(([x, y]) => [this.x + x * this.h, this.h - y * this.h] as const), ink(colour));
  }
  line(x0: number, y0: number, x1: number, y1: number, colour: string, thick = 0): void {
    this.field.line(this.x + x0 * this.h, this.h - y0 * this.h, this.x + x1 * this.h, this.h - y1 * this.h, ink(colour), Math.max(1, Math.round(thick * this.h)));
  }
  lamp(x: number, y: number, colour: string, r = 0.02): void {
    this.lamps.push({ x, y, r, colour: ink(colour) });
  }
  /** A crown of leaves: a heap of them, lit from the left and above. */
  crown(cx: number, cy: number, rx: number, ry: number, [light, body, shade]: readonly [string, string, string], salt = 0): void {
    this.oval(cx + rx * 0.08, cy - ry * 0.12, rx, ry, shade);
    for (let puff = 0; puff < 6; puff++) {
      const [dx, dy] = [(this.any(salt + puff) - 0.5) * 1.3, (this.any(salt + puff + 7) - 0.4) * 1.1];
      this.oval(cx + dx * rx * 0.7, cy + dy * ry * 0.7, rx * 0.55, ry * 0.5, puff % 3 ? body : shade);
    }
    for (let puff = 0; puff < 4; puff++) this.oval(cx + (this.any(salt + puff + 14) - 0.75) * rx * 0.9, cy + (this.any(salt + puff + 20) * 0.7) * ry * 0.8, rx * 0.3, ry * 0.24, light);
    const specks = Math.floor(rx * this.h);
    for (let speck = 0; speck < specks; speck++) {
      const [sx, sy] = [(this.any(speck + 40) - 0.5) * 1.7 * rx, (this.any(speck + 90) - 0.5) * 1.7 * ry];
      this.box(cx + sx, cy + sy, cx + sx, cy + sy, speck % 2 ? light : shade);
    }
  }
}

export interface Thing {
  /** How tall it is, in metres. */
  readonly tall: number;
  /** How wide that is, beside how tall. */
  readonly wide: number;
  readonly draw: (art: Art) => void;
}
export const thing = (tall: number, wide: number, draw: (art: Art) => void): Thing => ({ tall, wide, draw });

// ── What grows ───────────────────────────────────────────────────────────

const BARK = "#6b4a34";
const GREENS = [["#a9d06a", "#6fa84c", "#467a40"], ["#8cc46c", "#4f9450", "#336846"], ["#c4d86c", "#8cb04c", "#5a8040"]] as const;
const AUTUMN = [["#ffcf5c", "#e8963a", "#b0602c"], ["#ff9a5c", "#d85a34", "#94382c"], ["#ffe27a", "#dcb03c", "#9c7a30"], ["#e87a5c", "#b84038", "#7a2c34"]] as const;
const CHERRY = [["#fff0f4", "#ffc4d8", "#e08cb0"], ["#ffe4ee", "#ffaecb", "#d0789c"]] as const;

const tree = (leaves: ReadonlyArray<readonly [string, string, string]>, tall = 8) =>
  thing(tall, 0.95, (a) => {
    a.box(-0.035, 0, 0.035, 0.5, BARK);
    a.line(0, 0.3, -0.16, 0.5, BARK, 0.03);
    a.line(0, 0.35, 0.17, 0.55, BARK, 0.03);
    const inks = a.one(0, leaves);
    a.crown(-0.16, 0.56, 0.24, 0.17, inks, 1);
    a.crown(0.17, 0.6, 0.25, 0.18, inks, 2);
    a.crown(0, 0.76, 0.3, 0.22, inks, 3);
  });

const pine = (snow: boolean) =>
  thing(11, 0.46, (a) => {
    const [light, body, shade] = a.one(0, [["#5f9c63", "#3a7450", "#245040"], ["#6fa878", "#458060", "#2a5a4a"]] as const);
    a.box(-0.025, 0, 0.025, 0.2, BARK);
    for (let tier = 0; tier < 5; tier++) {
      const [low, high, half] = [0.09 + tier * 0.17, 0.09 + tier * 0.17 + 0.26, 0.21 - tier * 0.036];
      a.shape(shade, [-half, low], [half, low], [0, high]);
      a.shape(body, [-half, low], [half * 0.45, low], [0, high]);
      a.shape(snow ? "#f2f7ff" : light, [-half, low + 0.012], [-half * 0.35, low + 0.03], [0, high]);
      if (snow) a.shape("#c9d8ee", [half * 0.3, low + 0.03], [half * 0.8, low + 0.03], [0.02, high - 0.05]);
    }
  });

const palm = thing(8, 0.9, (a) => {
  const lean = (a.any(0) - 0.5) * 0.3;
  for (let part = 0; part < 14; part++) {
    const [low, high] = [part / 18, (part + 1) / 18];
    a.box(lean * low * low * 1.6 - 0.03 + part * 0.0008, low, lean * low * low * 1.6 + 0.03 - part * 0.0008, high, part % 2 ? "#b08050" : "#8a5e3a");
  }
  const [x, y] = [lean * 0.97, 0.79];
  for (const [dx, dy] of [[-0.4, 0.02], [-0.34, 0.15], [-0.16, 0.2], [0.14, 0.21], [0.33, 0.14], [0.41, 0], [-0.28, -0.12], [0.27, -0.13]] as const) {
    a.line(x, y, x + dx * 0.55, y + dy + 0.07, "#7cc46a", 0.045);
    a.line(x + dx * 0.55, y + dy + 0.07, x + dx, y + dy - 0.06, "#3f8a4c", 0.035);
  }
  for (const dx of [-0.035, 0.02, 0.05]) a.oval(x + dx, y - 0.04, 0.026, 0.028, "#6a4428");
});

const cypress = thing(9, 0.24, (a) => {
  a.box(-0.015, 0, 0.015, 0.08, BARK);
  for (let part = 0; part < 12; part++) {
    const y = 0.09 + part * 0.075;
    const half = 0.1 * Math.sin(Math.min(1, (13 - part) / 11) * 1.57);
    a.oval(0.01, y, half, 0.06, "#27503c");
    a.oval(-0.015, y + 0.01, half * 0.7, 0.045, part % 2 ? "#3c7050" : "#458058");
    a.oval(-half * 0.5, y + 0.02, half * 0.26, 0.03, "#6fa86a");
  }
});

const cactus = thing(4.4, 0.62, (a) => {
  const [light, body, shade] = ["#8cc07a", "#5c9458", "#3c6a48"];
  const arm = (side: 1 | -1, low: number, high: number) => {
    a.box(side < 0 ? -0.22 : 0, low, side < 0 ? 0 : 0.22, low + 0.08, body);
    a.box(side * 0.22 - 0.045, low, side * 0.22 + 0.045, high, body);
    a.oval(side * 0.22, high, 0.045, 0.035, light);
    a.box(side * 0.22 + 0.02, low, side * 0.22 + 0.045, high, shade);
  };
  a.box(-0.07, 0, 0.07, 0.93, body);
  a.oval(0, 0.93, 0.07, 0.06, light);
  a.box(0.03, 0, 0.07, 0.93, shade);
  a.box(-0.05, 0, -0.03, 0.93, light);
  arm(-1, 0.3 + a.any(1) * 0.15, 0.62 + a.any(2) * 0.16);
  if (a.any(3) > 0.3) arm(1, 0.38 + a.any(4) * 0.16, 0.68 + a.any(5) * 0.12);
  if (a.any(6) > 0.5) a.oval(0, 1, 0.03, 0.02, "#ff7a9a");
});

/** So tall that one sees no more of it than the trunk. */
const redwood = thing(34, 0.24, (a) => {
  const half = 0.052;
  for (let part = 0; part < 34; part++) {
    const [low, wide] = [part / 34, half * (1 + (part ? Math.max(0, 3 - part) * 0.13 : 0.62))];
    a.box(-wide, low, wide, low + 0.031, "#8f4f38");
    a.box(wide * 0.35, low, wide, low + 0.031, "#5e3230");
    a.box(-wide, low, -wide * 0.62, low + 0.031, "#c07a50");
  }
  for (let groove = 0; groove < 9; groove++) a.line(-half * 0.8 + groove * half * 0.2, 0, -half * 0.75 + groove * half * 0.19, 1, groove % 3 ? "#703c30" : "#a8623e", 0.002);
  for (let branch = 0; branch < 11; branch++) {
    const [side, y] = [branch % 2 ? 1 : -1, 0.34 + branch * 0.058];
    a.oval(side * (0.065 + a.any(branch) * 0.03), y, 0.05, 0.013, "#2c5a44");
    a.oval(side * (0.06 + a.any(branch) * 0.03), y + 0.006, 0.036, 0.007, "#5a9460");
  }
});

const birch = thing(8, 0.6, (a) => {
  a.box(-0.022, 0, 0.022, 0.86, "#efe9dc");
  for (let mark = 0; mark < 9; mark++) a.box(-0.022, 0.05 + mark * 0.09 + a.any(mark) * 0.03, a.any(mark + 9) * 0.03 - 0.01, 0.06 + mark * 0.09 + a.any(mark) * 0.03, "#54505c");
  const inks = a.one(0, AUTUMN);
  a.crown(0, 0.72, 0.21, 0.24, inks, 4);
  a.crown(-0.1, 0.52, 0.14, 0.12, inks, 5);
  a.crown(0.12, 0.56, 0.13, 0.12, inks, 6);
});

const acacia = thing(7, 1.35, (a) => {
  a.line(0, 0, 0.03, 0.42, "#7a5238", 0.06);
  a.line(0.03, 0.4, -0.3, 0.72, "#7a5238", 0.035);
  a.line(0.03, 0.4, 0.32, 0.72, "#7a5238", 0.035);
  a.line(0.03, 0.4, 0.05, 0.78, "#7a5238", 0.035);
  for (const [x, y, r] of [[-0.32, 0.77, 0.3], [0.3, 0.78, 0.32], [0, 0.87, 0.42]] as const) {
    a.oval(x, y - 0.02, r, 0.075, "#4a6a38");
    a.oval(x - 0.03, y + 0.02, r * 0.92, 0.055, "#7c9c48");
    a.oval(x - 0.1, y + 0.05, r * 0.5, 0.025, "#b8c468");
  }
});

const bush = (leaves: ReadonlyArray<readonly [string, string, string]>, blooms?: ReadonlyArray<string>) =>
  thing(1.5, 1.7, (a) => {
    const inks = a.one(0, leaves);
    a.crown(-0.35, 0.34, 0.42, 0.34, inks, 1);
    a.crown(0.36, 0.32, 0.42, 0.32, inks, 2);
    a.crown(0, 0.52, 0.5, 0.44, inks, 3);
    if (blooms) for (let bloom = 0; bloom < 13; bloom++) a.oval((a.any(bloom + 60) - 0.5) * 1.35, 0.2 + a.any(bloom + 80) * 0.6, 0.055, 0.055, blooms[bloom % blooms.length]!);
  });

const fern = thing(1.2, 1.8, (a) => {
  for (let frond = 0; frond < 9; frond++) {
    const lean = (frond - 4) / 4;
    a.line(0, 0, lean * 0.45, 0.72 - Math.abs(lean) * 0.3, "#4f9a52", 0.05);
    a.line(lean * 0.45, 0.72 - Math.abs(lean) * 0.3, lean * 0.85, 0.55 - Math.abs(lean) * 0.38, frond % 2 ? "#8cc86a" : "#3a7848", 0.05);
  }
});

const reeds = (stalk: string, head: string, tall: number, round = false) =>
  thing(tall, 1.1, (a) => {
    for (let one = 0; one < 11; one++) {
      const [x, high, lean] = [(one / 10 - 0.5) * 0.95, 0.62 + a.any(one) * 0.3, (a.any(one + 20) - 0.5) * 0.12];
      a.line(x, 0, x + lean, high, stalk, 0.03);
      if (round) {
        a.oval(x + lean, high, 0.085, 0.085, head);
        a.oval(x + lean, high, 0.04, 0.04, "#6b4226");
      } else a.oval(x + lean, high, 0.035, 0.1, head);
    }
  });

const tulips = thing(0.7, 3.4, (a) => {
  const colour = a.one(1, ["#e8483c", "#ffd34d", "#ff9ac4", "#a05ac8", "#ff8a3c", "#fff4ea"]);
  for (let one = 0; one < 19; one++) {
    const [x, high] = [(one / 18 - 0.5) * 3.1, 0.55 + a.any(one) * 0.2];
    a.line(x, 0, x, high, "#5a9c4c", 0.05);
    a.box(x - 0.1, 0.05, x - 0.05, 0.35, "#7cb85c");
    a.box(x - 0.08, high, x + 0.08, high + 0.22, colour);
  }
});

const rock = (light: string, body: string, shade: string) =>
  thing(1.8, 1.6, (a) => {
    const tip = (a.any(0) - 0.5) * 0.5;
    a.shape(body, [-0.75, 0], [-0.62, 0.42], [-0.3, 0.78], [tip, 0.98], [0.45, 0.7], [0.74, 0.3], [0.78, 0]);
    a.shape(shade, [0.1, 0], [0.24, 0.5], [tip + 0.1, 0.95], [0.45, 0.7], [0.74, 0.3], [0.78, 0]);
    a.shape(light, [-0.6, 0.42], [-0.3, 0.76], [tip, 0.96], [-0.05, 0.62]);
  });

// ── Who lives there ──────────────────────────────────────────────────────

const beast = (tall: number, wide: number, body: string, shade: string, more: (a: Art) => void) =>
  thing(tall, wide, (a) => {
    for (const x of [-0.3, -0.2, 0.2, 0.3]) a.box(x * wide - 0.035, 0, x * wide + 0.035, 0.45, x === -0.2 || x === 0.2 ? shade : body);
    a.oval(0, 0.55, wide * 0.36, 0.2, shade);
    a.oval(0, 0.59, wide * 0.36, 0.17, body);
    more(a);
  });
const cow = beast(1.6, 1.5, "#f4ece0", "#c4b4a8", (a) => {
  const patch = a.one(1, ["#4a3a3c", "#a8623c"]);
  a.oval(-0.2, 0.62, 0.16, 0.11, patch);
  a.oval(0.22, 0.55, 0.12, 0.1, patch);
  a.oval(0.62, 0.76, 0.14, 0.13, "#f4ece0");
  a.box(0.52, 0.8, 0.72, 0.9, patch);
  a.oval(0.68, 0.69, 0.08, 0.06, "#f0b0a8");
  a.line(0.55, 0.9, 0.5, 0.99, "#e6dcc0", 0.03);
  a.line(0.68, 0.9, 0.74, 0.99, "#e6dcc0", 0.03);
});
const sheep = beast(1.1, 1.5, "#fffaf0", "#d8d0cc", (a) => {
  for (let curl = 0; curl < 7; curl++) a.oval(-0.42 + curl * 0.14, 0.7 + (curl % 2) * 0.05, 0.13, 0.12, curl % 2 ? "#fffaf0" : "#efe8e0");
  a.oval(0.6, 0.72, 0.13, 0.12, "#54484c");
  a.box(0.62, 0.74, 0.67, 0.79, "#ffffff");
});
const deer = (antlers: boolean) =>
  beast(1.7, 1.1, "#b87a4c", "#855238", (a) => {
    a.shape("#b87a4c", [0.24, 0.55], [0.4, 0.5], [0.5, 0.82], [0.38, 0.84]);
    a.oval(0.5, 0.84, 0.1, 0.06, "#c88a58");
    a.box(-0.43, 0.6, -0.36, 0.7, "#fff4e6");
    if (antlers) for (const lean of [-0.12, 0.08]) {
      a.line(0.44, 0.88, 0.44 + lean, 1, "#e0cda8", 0.03);
      a.line(0.44 + lean * 0.5, 0.94, 0.5 + lean, 0.95, "#e0cda8", 0.02);
    }
  });
const zebra = beast(1.5, 1.35, "#fbf7f0", "#cfc8c4", (a) => {
  for (let stripe = 0; stripe < 8; stripe++) a.box(-0.42 + stripe * 0.12, 0.42 + (stripe % 2) * 0.04, -0.37 + stripe * 0.12, 0.74, "#33303c");
  a.shape("#fbf7f0", [0.3, 0.6], [0.48, 0.56], [0.62, 0.86], [0.46, 0.92]);
  a.box(0.4, 0.66, 0.52, 0.7, "#33303c");
  a.box(0.44, 0.76, 0.58, 0.8, "#33303c");
  a.oval(0.64, 0.84, 0.11, 0.07, "#fbf7f0");
  a.oval(0.72, 0.81, 0.05, 0.04, "#33303c");
});
const giraffe = thing(5.2, 0.62, (a) => {
  for (const x of [-0.17, -0.1, 0.1, 0.16]) a.box(x - 0.017, 0, x + 0.017, 0.4, x < -0.12 || x > 0.12 ? "#f0c878" : "#c89a54");
  a.oval(0, 0.43, 0.2, 0.09, "#f0c878");
  a.shape("#f0c878", [0.08, 0.44], [0.2, 0.42], [0.25, 0.9], [0.19, 0.92]);
  a.oval(0.25, 0.93, 0.07, 0.035, "#f0c878");
  a.box(0.2, 0.95, 0.215, 1, "#8a5a34");
  for (let spot = 0; spot < 17; spot++) {
    const neck = spot > 9;
    const [x, y] = neck ? [0.15 + (spot - 10) * 0.012, 0.5 + (spot - 10) * 0.055] : [-0.16 + (spot % 5) * 0.075, 0.39 + Math.floor(spot / 5) * 0.07];
    a.oval(x, y, 0.022, 0.018, "#a8683c");
  }
});
const elephant = thing(3.2, 1.5, (a) => {
  for (const x of [-0.36, -0.2, 0.12, 0.28]) a.box(x - 0.08, 0, x + 0.08, 0.42, x === -0.2 || x === 0.12 ? "#6f7080" : "#9496a4");
  a.oval(-0.04, 0.62, 0.48, 0.32, "#7d7f8e");
  a.oval(-0.06, 0.66, 0.46, 0.29, "#9c9eac");
  a.oval(0.46, 0.7, 0.2, 0.2, "#a4a6b4");
  a.oval(0.36, 0.68, 0.15, 0.2, "#7d7f8e");
  a.line(0.6, 0.62, 0.66, 0.24, "#9496a4", 0.09);
  a.line(0.52, 0.52, 0.66, 0.46, "#fffaf0", 0.04);
  a.box(0.5, 0.74, 0.53, 0.77, "#33303c");
});

// ── What was built there ─────────────────────────────────────────────────

const WALLS = ["#f2e3c6", "#e8c9a0", "#dcd8cf", "#e7b49a", "#c9d6cf"];
const ROOFS = [["#c65a3f", "#9d4231"], ["#8a5a44", "#69422f"], ["#5b6c86", "#455268"]] as const;
const PANE = "#5a6f8e";
const GLOW = "#ffd977";

const panes = (a: Art, left: number, low: number, right: number, high: number, across: number, up: number, lit = 0.6, colour = PANE): void => {
  const [w, h] = [(right - left) / across, (high - low) / up];
  for (let row = 0; row < up; row++) for (let column = 0; column < across; column++) {
    const [x, y] = [left + column * w, low + row * h];
    a.box(x + w * 0.2, y + h * 0.2, x + w * 0.8, y + h * 0.8, colour);
    if (a.any(100 + row * 11 + column) < lit) a.lamp(x + w / 2, y + h / 2, GLOW, w * 0.32);
  }
};

const cottage = (snow = false, thatch = false) =>
  thing(6.5, 1.45, (a) => {
    const wall = a.one(0, WALLS);
    const [roof, under] = thatch ? (["#d8b060", "#a07c40"] as const) : a.one(1, ROOFS);
    a.box(-0.52, 0, 0.52, 0.5, wall);
    a.box(0.3, 0, 0.52, 0.5, "#b8a898");
    a.box(0.24, 0.6, 0.36, 0.98, under);
    a.shape(snow ? "#f4f8ff" : roof, [-0.64, 0.46], [0.64, 0.46], [0.34, 0.92], [-0.34, 0.92]);
    a.shape(snow ? "#cfdcf0" : under, [0.3, 0.46], [0.64, 0.46], [0.34, 0.92], [0.16, 0.92]);
    a.box(-0.1, 0, 0.08, 0.34, a.one(2, ["#4a7a6a", "#a8503c", "#4a5a8a"]));
    panes(a, -0.46, 0.14, -0.14, 0.42, 2, 1);
    panes(a, 0.12, 0.14, 0.44, 0.42, 2, 1);
  });

const barn = thing(9, 1.2, (a) => {
  a.shape("#c0463a", [-0.5, 0], [0.5, 0], [0.5, 0.5], [0.34, 0.78], [0, 0.96], [-0.34, 0.78], [-0.5, 0.5]);
  a.shape("#8f2f30", [0.3, 0], [0.5, 0], [0.5, 0.5], [0.34, 0.78], [0.3, 0.8]);
  for (const [x0, y0, x1, y1] of [[-0.54, 0.48, -0.36, 0.79], [-0.36, 0.79, 0, 0.98], [0, 0.98, 0.36, 0.79], [0.36, 0.79, 0.54, 0.48]] as const) a.line(x0, y0, x1, y1, "#5c5a68", 0.05);
  a.box(-0.2, 0, 0.2, 0.36, "#fff4e4");
  a.box(-0.17, 0, 0.17, 0.33, "#a83a34");
  a.line(-0.17, 0, 0.17, 0.33, "#fff4e4", 0.02);
  a.line(-0.17, 0.33, 0.17, 0, "#fff4e4", 0.02);
  a.box(-0.09, 0.55, 0.09, 0.7, "#4a2c34");
  a.lamp(0, 0.42, GLOW, 0.03);
});
const silo = thing(11, 0.36, (a) => {
  a.box(-0.13, 0, 0.13, 0.84, "#cfd6de");
  a.box(0.04, 0, 0.13, 0.84, "#8f9cac");
  a.oval(0, 0.85, 0.13, 0.11, "#e8edf2");
  for (let ring = 0; ring < 9; ring++) a.box(-0.13, 0.06 + ring * 0.09, 0.13, 0.065 + ring * 0.09, "#a8b4c0");
});
const windmill = thing(13, 0.95, (a) => {
  a.shape("#e6dcc8", [-0.17, 0], [0.17, 0], [0.1, 0.58], [-0.1, 0.58]);
  a.shape("#b8a690", [0.05, 0], [0.17, 0], [0.1, 0.58], [0.04, 0.58]);
  a.shape("#5a6a5a", [-0.12, 0.57], [0.12, 0.57], [0.05, 0.7], [-0.05, 0.7]);
  a.box(-0.2, 0.22, 0.2, 0.25, "#a88a64");
  a.box(-0.04, 0, 0.04, 0.12, "#4a7a5a");
  panes(a, -0.05, 0.32, 0.05, 0.44, 1, 1, 1);
  const turn = a.any(5) * 1.5;
  for (let blade = 0; blade < 4; blade++) {
    const angle = turn + (blade * Math.PI) / 2;
    const [x, y] = [Math.cos(angle), Math.sin(angle)];
    a.line(0, 0.61, x * 0.38, 0.61 + y * 0.38, "#7a5a44", 0.02);
    a.shape("#fbf4e6", [x * 0.08, 0.61 + y * 0.08], [x * 0.38, 0.61 + y * 0.38], [x * 0.38 - y * 0.08, 0.61 + y * 0.38 + x * 0.08], [x * 0.08 - y * 0.08, 0.61 + y * 0.08 + x * 0.08]);
  }
});
const lighthouse = thing(18, 0.3, (a) => {
  for (let band = 0; band < 5; band++) {
    const [low, high] = [band * 0.155, (band + 1) * 0.155];
    const [near, far] = [0.1 - low * 0.05, 0.1 - high * 0.05];
    a.shape(band % 2 ? "#e8503c" : "#fff8ec", [-near, low], [near, low], [far, high], [-far, high]);
    a.shape(band % 2 ? "#a83430" : "#cfc4bc", [near * 0.35, low], [near, low], [far, high], [far * 0.35, high]);
  }
  a.box(-0.09, 0.77, 0.09, 0.79, "#4a5064");
  a.box(-0.05, 0.79, 0.05, 0.89, "#ffe9a0");
  a.shape("#c0392f", [-0.07, 0.89], [0.07, 0.89], [0, 0.98]);
  a.lamp(0, 0.84, "#fff0b0", 0.07);
});
const church = thing(16, 0.9, (a) => {
  a.box(-0.05, 0, 0.42, 0.3, "#f0e6d4");
  a.shape("#8a5a44", [-0.08, 0.29], [0.46, 0.29], [0.4, 0.46], [-0.04, 0.46]);
  a.box(-0.26, 0, -0.04, 0.56, "#fbf2e2");
  a.box(-0.1, 0, -0.04, 0.56, "#cfc0b0");
  a.shape("#6a7a8a", [-0.29, 0.55], [-0.01, 0.55], [-0.15, 0.92]);
  a.line(-0.15, 0.92, -0.15, 1, "#e6c860", 0.01);
  a.oval(-0.15, 0.46, 0.05, 0.05, "#54607a");
  a.box(-0.2, 0, -0.1, 0.14, "#6a4a3a");
  panes(a, 0, 0.08, 0.4, 0.26, 4, 1, 0.9);
});
const pagoda = thing(17, 0.66, (a) => {
  for (let floor = 0; floor < 5; floor++) {
    const [y, half] = [floor * 0.17, 0.2 - floor * 0.024];
    a.box(-half, y, half, y + 0.12, "#f0e0cc");
    a.box(-half, y, -half + 0.02, y + 0.12, "#b0463a");
    a.box(half - 0.02, y, half, y + 0.12, "#8a342f");
    a.shape("#4a5468", [-half - 0.1, y + 0.1], [half + 0.1, y + 0.1], [half - 0.02, y + 0.17], [-half + 0.02, y + 0.17]);
    a.box(-half - 0.1, y + 0.1, half + 0.1, y + 0.11, "#c8564a");
    panes(a, -half * 0.7, y + 0.01, half * 0.7, y + 0.09, 3, 1, 0.8);
  }
  a.line(0, 0.85, 0, 1, "#e6c860", 0.012);
});
const torii = thing(8, 1.2, (a) => {
  for (const x of [-0.42, 0.42]) {
    a.box(x - 0.045, 0, x + 0.045, 0.86, "#d8483a");
    a.box(x + 0.01, 0, x + 0.045, 0.86, "#a02f30");
    a.box(x - 0.06, 0, x + 0.06, 0.08, "#33303c");
  }
  a.box(-0.52, 0.64, 0.52, 0.71, "#d8483a");
  a.shape("#33303c", [-0.62, 0.92], [0.62, 0.92], [0.66, 1], [-0.66, 1]);
  a.box(-0.58, 0.85, 0.58, 0.93, "#d8483a");
  a.box(-0.06, 0.7, 0.06, 0.86, "#e6c860");
});
const chalet = thing(8, 1.4, (a) => {
  a.box(-0.5, 0, 0.5, 0.24, "#e8e0d4");
  a.box(-0.52, 0.22, 0.52, 0.6, "#8f5a3a");
  for (let plank = 0; plank < 5; plank++) a.box(-0.52, 0.27 + plank * 0.07, 0.52, 0.28 + plank * 0.07, "#6e402c");
  a.shape("#8f5a3a", [-0.5, 0.58], [0.5, 0.58], [0, 0.94]);
  a.line(-0.66, 0.5, 0, 0.97, "#f4f8ff", 0.08);
  a.line(0.66, 0.5, 0, 0.97, "#cfdcf0", 0.08);
  a.box(-0.56, 0.2, 0.56, 0.24, "#5a3426");
  for (let bloom = 0; bloom < 10; bloom++) a.oval(-0.5 + bloom * 0.11, 0.26, 0.03, 0.03, bloom % 2 ? "#e8483c" : "#ff9ab0");
  panes(a, -0.42, 0.3, 0.42, 0.52, 4, 1, 0.8);
  panes(a, -0.42, 0.04, 0.42, 0.18, 3, 1, 0.4);
});
const igloo = thing(3, 1.7, (a) => {
  a.oval(0, 0.05, 0.7, 0.9, "#eaf3ff");
  a.oval(0.2, 0.05, 0.48, 0.78, "#c4d6ee");
  a.oval(-0.05, 0.08, 0.62, 0.76, "#f8fcff");
  for (let row = 1; row < 4; row++) a.box(-0.62 + row * 0.08, row * 0.22, 0.62 - row * 0.08, row * 0.22 + 0.015, "#b8cce6");
  a.oval(-0.12, 0, 0.2, 0.42, "#c4d6ee");
  a.oval(-0.12, 0, 0.14, 0.34, "#3a4a6a");
  a.lamp(-0.12, 0.15, "#ffb84d", 0.12);
});
const snowman = thing(2, 0.8, (a) => {
  for (const [y, r] of [[0.2, 0.24], [0.52, 0.18], [0.76, 0.13]] as const) {
    a.oval(0.02, y, r, r * 0.95, "#c4d6ee");
    a.oval(-0.02, y + 0.01, r * 0.92, r * 0.88, "#ffffff");
  }
  a.box(-0.13, 0.84, 0.13, 0.87, "#33303c");
  a.box(-0.08, 0.86, 0.08, 1, "#33303c");
  a.line(0, 0.76, -0.14, 0.74, "#ff8a3c", 0.04);
  a.box(-0.16, 0.62, 0.16, 0.67, "#e8483c");
  a.line(-0.16, 0.52, -0.36, 0.66, BARK, 0.03);
  a.line(0.16, 0.52, 0.36, 0.7, BARK, 0.03);
});
const tent = thing(2.4, 1.6, (a) => {
  const [one, two] = a.one(0, [["#f0a83c", "#b8702c"], ["#4fa0c4", "#2f6a8c"], ["#e8604a", "#a83c38"]] as const);
  a.shape(one, [-0.7, 0], [0.3, 0], [-0.1, 0.95]);
  a.shape(two, [0.3, 0], [0.72, 0], [-0.1, 0.95]);
  a.shape("#4a3440", [-0.34, 0], [0.02, 0], [-0.12, 0.7]);
  a.lamp(-0.14, 0.24, "#ffcf6a", 0.16);
});
const diner = thing(7, 2.4, (a) => {
  a.box(-1.1, 0, 1.1, 0.42, "#dfe6ec");
  a.box(-1.1, 0.12, 1.1, 0.17, "#e8483c");
  a.box(-1.1, 0.02, 1.1, 0.05, "#8a97ad");
  panes(a, -1, 0.18, 1, 0.38, 9, 1, 1);
  a.box(-1.18, 0.41, 1.18, 0.5, "#c0392f");
  a.box(-1.18, 0.44, 1.18, 0.46, "#fff0cf");
  a.box(0.66, 0.42, 0.74, 0.96, "#8a97ad");
  a.shape("#2f8f9c", [0.3, 0.64], [1.04, 0.64], [1.12, 0.8], [1.04, 0.96], [0.3, 0.96], [0.22, 0.8]);
  for (let bulb = 0; bulb < 9; bulb++) a.lamp(0.3 + bulb * 0.092, bulb % 2 ? 0.67 : 0.93, bulb % 2 ? "#ff7ab0" : "#ffe27a", 0.03);
  a.oval(0.55, 0.8, 0.11, 0.09, "#f0b050");
  a.oval(0.55, 0.84, 0.1, 0.05, "#d8783c");
  a.box(0.74, 0.74, 0.92, 0.87, "#fff4e6");
  a.lamp(0.6, 0.8, "#8af0ff", 0.12);
});
const pump = thing(6, 2, (a) => {
  a.box(-0.9, 0.72, 0.9, 0.86, "#fff4e4");
  a.box(-0.9, 0.72, 0.9, 0.77, "#e8604a");
  for (const x of [-0.7, 0.62]) a.box(x, 0, x + 0.07, 0.74, "#aab4c4");
  for (const x of [-0.24, 0.12]) {
    a.box(x, 0, x + 0.16, 0.36, "#d8483a");
    a.box(x + 0.02, 0.22, x + 0.14, 0.32, "#eaf2ff");
    a.oval(x + 0.08, 0.42, 0.07, 0.06, "#fff4e4");
    a.lamp(x + 0.08, 0.42, "#fff0c0", 0.06);
  }
  for (let bulb = 0; bulb < 6; bulb++) a.lamp(-0.75 + bulb * 0.3, 0.71, "#fff6d8", 0.03);
});
const waterTower = thing(15, 0.6, (a) => {
  for (const [x0, x1] of [[-0.24, -0.15], [0.24, 0.15], [-0.06, -0.05], [0.07, 0.06]] as const) a.line(x0, 0, x1, 0.6, "#6a7484", 0.02);
  a.line(-0.22, 0.16, 0.18, 0.44, "#6a7484", 0.01);
  a.line(0.22, 0.16, -0.18, 0.44, "#6a7484", 0.01);
  a.box(-0.21, 0.58, 0.21, 0.84, "#c4ccd6");
  a.box(0.08, 0.58, 0.21, 0.84, "#8c98a8");
  a.shape("#a8503c", [-0.24, 0.84], [0.24, 0.84], [0, 0.99]);
  a.box(-0.21, 0.68, 0.21, 0.73, a.one(0, ["#e8604a", "#4a90b8", "#f0a83c"]));
  a.lamp(0, 0.99, "#ff5b5b", 0.02);
});
const bale = thing(1.5, 1.2, (a) => {
  a.oval(0, 0.48, 0.52, 0.48, "#b88a3c");
  a.oval(-0.04, 0.5, 0.46, 0.43, "#e8c468");
  for (const r of [0.32, 0.2, 0.08]) a.oval(-0.04, 0.5, r, r * 0.94, r === 0.2 ? "#e8c468" : "#c89c48");
});
const pumpkins = thing(0.9, 2.4, (a) => {
  for (const [x, r] of [[-0.75, 0.38], [0.05, 0.48], [0.8, 0.34]] as const) {
    a.oval(x, r * 0.8, r, r * 0.8, "#d86a24");
    a.oval(x - r * 0.35, r * 0.85, r * 0.45, r * 0.7, "#f59a3c");
    a.oval(x + r * 0.2, r * 0.85, r * 0.2, r * 0.72, "#f08a30");
    a.box(x - 0.04, r * 1.5, x + 0.04, r * 1.5 + 0.16, "#5a7a3c");
  }
});
const scarecrow = thing(2.6, 0.9, (a) => {
  a.box(-0.02, 0, 0.02, 0.8, BARK);
  a.box(-0.42, 0.58, 0.42, 0.62, BARK);
  a.box(-0.2, 0.34, 0.2, 0.66, "#c8503c");
  a.box(-0.38, 0.54, 0.38, 0.66, "#c8503c");
  a.box(-0.08, 0.4, 0, 0.5, "#4a78bf");
  a.oval(0, 0.76, 0.12, 0.11, "#e8c890");
  a.shape("#a88040", [-0.24, 0.82], [0.24, 0.82], [0.1, 0.87], [0.05, 1], [-0.07, 1], [-0.1, 0.87]);
});
const lamp = thing(7, 0.5, (a) => {
  a.box(-0.014, 0, 0.014, 0.95, "#5a6478");
  a.box(-0.03, 0, 0.03, 0.06, "#454e60");
  a.line(0, 0.95, -0.19, 0.99, "#5a6478", 0.015);
  a.box(-0.24, 0.955, -0.14, 0.985, "#c4ccd8");
  a.lamp(-0.19, 0.95, "#ffd890", 0.05);
});
const lantern = thing(2.4, 0.5, (a) => {
  a.box(-0.12, 0, 0.12, 0.1, "#8a8a94");
  a.box(-0.05, 0.1, 0.05, 0.52, "#a4a4b0");
  a.box(-0.13, 0.52, 0.13, 0.76, "#b8b8c4");
  a.box(-0.07, 0.56, 0.07, 0.72, "#ffe0a0");
  a.shape("#7a7a88", [-0.22, 0.75], [0.22, 0.75], [0, 1]);
  a.lamp(0, 0.64, "#ffc86a", 0.09);
});
const pole = thing(8, 0.34, (a) => {
  a.box(-0.014, 0, 0.014, 1, "#6a4e3c");
  a.box(-0.13, 0.86, 0.13, 0.885, "#6a4e3c");
  a.box(-0.1, 0.76, 0.1, 0.78, "#6a4e3c");
  for (const x of [-0.12, -0.06, 0.05, 0.11]) a.box(x, 0.885, x + 0.015, 0.91, "#cfe5ea");
});
const post = thing(0.95, 0.24, (a) => {
  a.box(-0.09, 0, 0.09, 1, "#fbfaf6");
  a.box(0.03, 0, 0.09, 1, "#c4c4cc");
  a.box(-0.09, 0.66, 0.09, 0.84, "#33303c");
  a.lamp(0, 0.75, "#ff9a4a", 0.08);
});
const hut = thing(3.4, 0.9, (a) => {
  const [one, two] = a.one(0, [["#e8604a", "#fff4e6"], ["#4fa0c4", "#fff4e6"], ["#f0c040", "#fff4e6"], ["#5ab08c", "#fff4e6"]] as const);
  for (let plank = 0; plank < 8; plank++) a.box(-0.36 + plank * 0.09, 0, -0.27 + plank * 0.09, 0.62, plank % 2 ? two : one);
  a.shape(one, [-0.44, 0.6], [0.44, 0.6], [0, 0.98]);
  a.box(-0.12, 0, 0.12, 0.42, "#fffaf0");
  a.box(-0.09, 0, 0.09, 0.39, one);
});
const parasol = thing(2.4, 1.1, (a) => {
  a.line(0, 0, 0.03, 0.9, "#e6dcc8", 0.03);
  const [one, two] = a.one(0, [["#e8604a", "#fff4e6"], ["#4a90c4", "#ffe07a"], ["#f07aa0", "#fff4e6"]] as const);
  for (let part = 0; part < 6; part++) a.shape(part % 2 ? two : one, [-0.5 + part * 0.167, 0.7], [-0.333 + part * 0.167, 0.7], [0.03, 1]);
  a.box(0.14, 0, 0.5, 0.07, a.one(1, ["#4fc4e0", "#ffb84d", "#a58af5"]));
});
const boat = thing(9, 0.8, (a) => {
  a.shape("#fbfaf6", [-0.3, 0.1], [0.34, 0.1], [0.24, 0], [-0.22, 0]);
  a.box(-0.28, 0.06, 0.3, 0.08, a.one(0, ["#e8604a", "#4a78bf", "#5ab08c"]));
  a.box(-0.01, 0.1, 0.005, 1, "#8a6a4c");
  a.shape("#ffffff", [0.02, 0.14], [0.32, 0.16], [0.02, 0.96]);
  a.shape(a.one(1, ["#ffd98a", "#ff9a8a", "#cfe6ff"]), [-0.03, 0.16], [-0.25, 0.18], [-0.03, 0.8]);
});
const mill = thing(9, 0.5, (a) => {
  for (const [x0, x1] of [[-0.14, -0.02], [0.14, 0.02]] as const) a.line(x0, 0, x1, 0.8, "#7a8494", 0.015);
  for (let rung = 0; rung < 6; rung++) a.line(-0.13 + rung * 0.02, 0.08 + rung * 0.12, 0.13 - rung * 0.02, 0.08 + rung * 0.12, "#7a8494", 0.008);
  for (let blade = 0; blade < 12; blade++) {
    const angle = (blade / 12) * Math.PI * 2;
    a.line(Math.cos(angle) * 0.03, 0.83 + Math.sin(angle) * 0.03, Math.cos(angle) * 0.15, 0.83 + Math.sin(angle) * 0.15, blade % 2 ? "#e6ecf2" : "#a4b0be", 0.03);
  }
  a.shape("#d8483a", [0.1, 0.81], [0.24, 0.77], [0.24, 0.9], [0.1, 0.85]);
});

// ── What one has to slow down for ────────────────────────────────────────

const donut = thing(12, 0.95, (a) => {
  a.box(-0.3, 0, 0.3, 0.16, "#fff0dc");
  panes(a, -0.28, 0.02, 0.28, 0.13, 5, 1, 1);
  a.oval(0.02, 0.57, 0.42, 0.42, "#b87038");
  a.oval(0, 0.58, 0.41, 0.41, "#e8a860");
  a.oval(0, 0.61, 0.37, 0.36, "#ff8ab8");
  a.oval(-0.06, 0.66, 0.26, 0.24, "#ffb0d0");
  a.oval(0, 0.59, 0.36, 0.33, "#ff8ab8");
  a.oval(0, 0.57, 0.14, 0.14, "#b87038");
  for (let crumb = 0; crumb < 26; crumb++) {
    const [angle, far] = [a.any(crumb) * 6.28, 0.18 + a.any(crumb + 30) * 0.14];
    a.box(Math.cos(angle) * far, 0.59 + Math.sin(angle) * far, Math.cos(angle) * far + 0.03, 0.605 + Math.sin(angle) * far, ["#ffffff", "#ffe27a", "#8af0ff", "#a5ff9a"][crumb % 4]!);
  }
  for (let bulb = 0; bulb < 7; bulb++) a.lamp(-0.27 + bulb * 0.09, 0.165, "#ffe27a", 0.02);
});
const dinosaur = thing(14, 1.3, (a) => {
  const [light, body, shade] = ["#a8dc7a", "#6cb45c", "#3f8050"];
  a.shape(shade, [0.05, 0.3], [0.62, 0.05], [0.64, 0.09], [0.1, 0.52]);
  a.box(0.02, 0, 0.14, 0.34, shade);
  a.box(-0.16, 0, -0.03, 0.34, body);
  a.box(-0.22, 0, -0.03, 0.04, body);
  a.oval(-0.02, 0.4, 0.23, 0.24, body);
  a.oval(-0.09, 0.38, 0.13, 0.2, light);
  a.shape(body, [-0.2, 0.46], [0.08, 0.56], [-0.16, 0.86], [-0.32, 0.82]);
  a.oval(-0.32, 0.86, 0.19, 0.09, body);
  a.shape(shade, [-0.5, 0.82], [-0.22, 0.82], [-0.24, 0.74], [-0.44, 0.76]);
  for (let tooth = 0; tooth < 6; tooth++) a.box(-0.47 + tooth * 0.04, 0.79, -0.455 + tooth * 0.04, 0.82, "#ffffff");
  a.oval(-0.27, 0.9, 0.035, 0.035, "#ffffff");
  a.oval(-0.28, 0.9, 0.015, 0.018, "#191226");
  a.line(-0.2, 0.5, -0.32, 0.44, body, 0.03);
  for (let spike = 0; spike < 7; spike++) a.shape("#f0a83c", [-0.06 + spike * 0.05, 0.84 - spike * 0.055], [0.02 + spike * 0.05, 0.74 - spike * 0.055], [0.06 + spike * 0.05, 0.87 - spike * 0.055]);
});
const colossus = thing(16, 0.8, (a) => {
  // Somebody's monument to a glove.
  const [light, body, shade] = ["#ffe9a8", "#e6bc58", "#a87c34"];
  a.box(-0.3, 0, 0.3, 0.08, "#c4bcb4");
  a.box(-0.24, 0.08, 0.24, 0.15, "#a89e98");
  a.box(-0.17, 0.15, 0.17, 0.28, "#fff4e0");
  a.box(-0.17, 0.19, 0.17, 0.215, shade);
  a.box(-0.19, 0.27, 0.19, 0.6, body);
  a.box(0.08, 0.27, 0.19, 0.6, shade);
  for (let finger = 0; finger < 4; finger++) {
    const [x, high] = [-0.19 + finger * 0.097, [0.84, 0.92, 0.89, 0.78][finger]!];
    a.box(x, 0.55, x + 0.085, high, finger === 3 ? shade : body);
    a.oval(x + 0.042, high, 0.042, 0.04, finger === 3 ? body : light);
    a.box(x, 0.6, x + 0.02, high, light);
  }
  a.line(-0.17, 0.36, -0.3, 0.56, body, 0.09);
  a.oval(-0.3, 0.57, 0.045, 0.045, light);
  a.box(-0.09, 0.44, -0.055, 0.49, "#191226");
  a.box(0.035, 0.44, 0.07, 0.49, "#191226");
  a.box(-0.045, 0.37, 0.025, 0.385, "#191226");
  a.lamp(0, 0.45, "#fff0b0", 0.02);
});
const wheel = thing(26, 1, (a) => {
  a.line(-0.26, 0, 0, 0.52, "#8a97ad", 0.02);
  a.line(0.26, 0, 0, 0.52, "#6a7488", 0.02);
  for (let spoke = 0; spoke < 12; spoke++) {
    const angle = (spoke / 12) * Math.PI * 2 + a.any(0);
    const next = angle + Math.PI / 6;
    const [x, y] = [Math.cos(angle) * 0.42, 0.53 + Math.sin(angle) * 0.42];
    a.line(0, 0.53, x, y, "#b8c2d4", 0.004);
    a.line(x, y, Math.cos(next) * 0.42, 0.53 + Math.sin(next) * 0.42, "#e6ecf6", 0.012);
    a.box(x - 0.025, y - 0.06, x + 0.025, y - 0.012, ["#e8604a", "#ffd34d", "#4fc4e0", "#a58af5"][spoke % 4]!);
    a.lamp(x, y, ["#ff7a8a", "#ffe27a", "#8af0ff", "#c4a5ff"][spoke % 4]!, 0.018);
  }
});
const cone = thing(9, 0.55, (a) => {
  a.shape("#e8b060", [-0.17, 0.5], [0.17, 0.5], [0, 0]);
  a.shape("#c08840", [0.03, 0.5], [0.17, 0.5], [0, 0]);
  for (let line = 0; line < 5; line++) a.line(-0.15 + line * 0.07, 0.5, -0.02 + line * 0.02, 0.1, "#a87034", 0.008);
  a.oval(0, 0.56, 0.2, 0.09, "#ffc4d8");
  a.oval(0, 0.66, 0.17, 0.09, "#fff4ea");
  a.oval(0, 0.77, 0.12, 0.08, "#ffc4d8");
  a.oval(-0.03, 0.86, 0.07, 0.06, "#fff4ea");
  a.oval(0.02, 0.94, 0.045, 0.045, "#e8303c");
});
const rocket = thing(15, 0.4, (a) => {
  a.shape("#d8483a", [-0.17, 0], [-0.06, 0.06], [-0.06, 0.34]);
  a.shape("#a02f30", [0.17, 0], [0.06, 0.06], [0.06, 0.34]);
  a.oval(0, 0.5, 0.1, 0.44, "#eef2f8");
  a.oval(0.045, 0.5, 0.055, 0.42, "#b4bece");
  a.shape("#d8483a", [-0.075, 0.8], [0.075, 0.8], [0, 1]);
  a.oval(0, 0.6, 0.045, 0.045, "#4a90c4");
  a.box(-0.09, 0.3, 0.09, 0.33, "#d8483a");
  a.lamp(0, 0.6, "#8af0ff", 0.04);
});

// ── The giant's garden ───────────────────────────────────────────────────

const mushroom = thing(9, 0.95, (a) => {
  const [light, cap, shade] = a.one(0, [["#ff8a6a", "#d8483a", "#a02f30"], ["#bc92ec", "#8a5ac0", "#5f3a90"], ["#ffd47a", "#e8a03c", "#b06f28"], ["#8ae0e4", "#3f9ab0", "#2a6a84"]] as const);
  a.shape("#f4e8d4", [-0.13, 0], [0.13, 0], [0.08, 0.62], [-0.08, 0.62]);
  a.shape("#c9b8a4", [0.04, 0], [0.13, 0], [0.08, 0.62], [0.03, 0.62]);
  a.oval(0, 0.58, 0.4, 0.06, "#d8c4ae");
  for (let row = 0; row < 14; row++) {
    const [y, half] = [0.6 + row * 0.028, 0.44 * Math.sqrt(1 - (row / 14) ** 2)];
    a.box(-half, y, half, y + 0.032, cap);
    a.box(half * 0.45, y, half, y + 0.032, shade);
    a.box(-half * 0.8, y, -half * 0.5, y + 0.032, light);
  }
  for (const [x, y, r] of [[-0.24, 0.7, 0.05], [0, 0.82, 0.06], [0.2, 0.7, 0.045], [-0.06, 0.65, 0.035], [0.13, 0.88, 0.03]] as const) a.oval(x, y, r, r * 0.8, "#fff6e4");
  a.box(-0.05, 0, 0.05, 0.15, "#7a4a34");
  a.oval(0, 0.15, 0.05, 0.045, "#7a4a34");
  a.oval(-0.01, 0.36, 0.035, 0.035, PANE);
  a.lamp(-0.01, 0.36, GLOW, 0.035);
  for (let dot = 0; dot < 5; dot++) a.lamp(-0.3 + dot * 0.15, 0.57, light, 0.015);
});
const flower = thing(13, 0.62, (a) => {
  a.line(0, 0, 0.02, 0.74, "#4f9a4c", 0.035);
  a.shape("#6cbc5c", [0, 0.2], [-0.24, 0.38], [-0.05, 0.36]);
  a.shape("#4f9a4c", [0.01, 0.32], [0.24, 0.5], [0.05, 0.47]);
  const [petal, light] = a.one(0, [["#fff6f0", "#ffffff"], ["#ff8ab0", "#ffb8d0"], ["#ffcf4a", "#ffe690"], ["#8aa4ff", "#b8c8ff"]] as const);
  for (let one = 0; one < 11; one++) {
    const angle = (one / 11) * Math.PI * 2;
    a.oval(0.02 + Math.cos(angle) * 0.17, 0.79 + Math.sin(angle) * 0.15, 0.075, 0.065, one % 2 ? petal : light);
  }
  a.oval(0.02, 0.79, 0.1, 0.09, "#d8902c");
  a.oval(0, 0.81, 0.075, 0.06, "#ffc84a");
});
const blades = thing(6, 0.9, (a) => {
  for (let blade = 0; blade < 8; blade++) {
    const [x, high, lean] = [(blade / 7 - 0.5) * 0.7, 0.55 + a.any(blade) * 0.42, (a.any(blade + 9) - 0.5) * 0.4];
    a.shape(blade % 3 ? "#5cae50" : "#8cd06a", [x - 0.045, 0], [x + 0.045, 0], [x + lean * 0.4 + 0.02, high * 0.6], [x + lean, high]);
  }
});
const gnome = thing(10, 0.5, (a) => {
  a.box(-0.13, 0, -0.01, 0.12, "#5a3a34");
  a.box(0.01, 0, 0.13, 0.12, "#4a2e2c");
  a.oval(0, 0.27, 0.19, 0.2, "#3f78b8");
  a.box(-0.19, 0.24, 0.19, 0.28, "#6b4226");
  a.box(-0.03, 0.23, 0.03, 0.29, "#ffd34d");
  a.oval(0, 0.52, 0.12, 0.1, "#ffcfa8");
  a.oval(0, 0.44, 0.13, 0.13, "#ffffff");
  a.oval(0, 0.52, 0.035, 0.03, "#ff9a8a");
  a.box(-0.06, 0.55, -0.035, 0.575, "#191226");
  a.box(0.035, 0.55, 0.06, 0.575, "#191226");
  a.shape("#d8382f", [-0.16, 0.58], [0.16, 0.58], [0.05, 1]);
  a.shape("#a02a2c", [0.06, 0.58], [0.16, 0.58], [0.05, 1]);
});
const snail = thing(4.5, 1.7, (a) => {
  a.shape("#d8b48a", [-0.7, 0], [0.75, 0], [0.8, 0.5], [0.6, 0.5], [0.4, 0.2], [-0.5, 0.12]);
  a.line(0.68, 0.45, 0.62, 0.78, "#d8b48a", 0.05);
  a.line(0.74, 0.45, 0.82, 0.76, "#d8b48a", 0.05);
  a.oval(0.62, 0.79, 0.05, 0.05, "#191226");
  a.oval(0.82, 0.77, 0.05, 0.05, "#191226");
  for (const [r, colour] of [[0.45, "#8a4a5c"], [0.39, "#e08a6c"], [0.29, "#8a4a5c"], [0.24, "#f0b08a"], [0.14, "#8a4a5c"], [0.09, "#ffd0a8"]] as const) a.oval(-0.08 + (0.45 - r) * 0.2, 0.52 - (0.45 - r) * 0.12, r, r, colour);
});
const ladybird = thing(3, 1.3, (a) => {
  for (const x of [-0.34, 0, 0.34]) a.line(x, 0.2, x - 0.06, 0, "#191226", 0.05);
  a.oval(0.45, 0.32, 0.17, 0.2, "#191226");
  a.oval(-0.04, 0.32, 0.5, 0.52, "#a8242c");
  a.oval(-0.08, 0.36, 0.45, 0.46, "#e83c38");
  for (const [x, y] of [[-0.3, 0.42], [-0.05, 0.62], [0.18, 0.4], [-0.1, 0.28]] as const) a.oval(x, y, 0.08, 0.08, "#191226");
  a.oval(0.5, 0.42, 0.04, 0.045, "#ffffff");
});
const can = thing(9, 1.3, (a) => {
  a.shape("#4fa8a0", [-0.35, 0], [0.24, 0], [0.18, 0.62], [-0.3, 0.62]);
  a.shape("#2f7674", [0.04, 0], [0.24, 0], [0.18, 0.62], [0.02, 0.62]);
  a.line(0.2, 0.2, 0.6, 0.66, "#4fa8a0", 0.08);
  a.oval(0.61, 0.68, 0.1, 0.07, "#8ad4cc");
  a.line(-0.3, 0.56, -0.52, 0.42, "#2f7674", 0.05);
  a.line(-0.52, 0.42, -0.36, 0.12, "#2f7674", 0.05);
  a.line(-0.25, 0.6, -0.04, 0.92, "#2f7674", 0.05);
  a.line(-0.04, 0.92, 0.15, 0.6, "#2f7674", 0.05);
  for (let drop = 0; drop < 5; drop++) a.box(0.6 + a.any(drop) * 0.08, 0.1 + drop * 0.1, 0.61 + a.any(drop) * 0.08, 0.15 + drop * 0.1, "#a5e4ff");
});

// ── Down at the bottom of the sea ────────────────────────────────────────

const coral = thing(4, 1, (a) => {
  const [light, body] = a.one(0, [["#ff9ab0", "#e85a80"], ["#ffc06a", "#e8803c"], ["#c4a5ff", "#8a5ae0"], ["#8af0d0", "#3fb0a0"]] as const);
  for (let arm = 0; arm < 7; arm++) {
    const [x, y] = [(arm - 3) * 0.12, 0.45 + a.any(arm) * 0.4];
    a.line(0, 0, x * 0.6, y * 0.6, body, 0.09);
    a.line(x * 0.6, y * 0.6, x * 1.2, y, body, 0.07);
    a.oval(x * 1.2, y, 0.06, 0.06, light);
  }
});
const kelp = thing(9, 0.4, (a) => {
  for (let one = 0; one < 4; one++) for (let part = 0; part < 12; part++) {
    const [x, y] = [-0.12 + one * 0.08 + Math.sin(part * 0.8 + one + a.seed) * 0.03, part / 12 * (0.7 + a.any(one) * 0.28)];
    a.box(x - 0.012, y, x + 0.012, y + 0.09, "#2f8a6a");
    a.oval(x + (part % 2 ? 0.035 : -0.035), y + 0.04, 0.03, 0.015, part % 3 ? "#5abc84" : "#3f9a74");
  }
});
const wreck = thing(11, 1.6, (a) => {
  a.shape("#5a4a54", [-0.7, 0], [0.6, 0], [0.78, 0.42], [-0.62, 0.3]);
  a.shape("#7a6a6c", [-0.66, 0.16], [0.7, 0.24], [0.78, 0.42], [-0.62, 0.3]);
  for (const x of [-0.4, -0.15, 0.1, 0.35]) a.oval(x, 0.2 + x * 0.05, 0.04, 0.04, "#2a2a44");
  a.line(-0.2, 0.3, -0.32, 0.98, "#6a5a5c", 0.03);
  a.line(0.3, 0.34, 0.22, 0.86, "#6a5a5c", 0.03);
  a.shape("#a49a94", [-0.3, 0.86], [0, 0.72], [-0.02, 0.5], [-0.26, 0.6]);
  a.lamp(-0.15, 0.2, "#8affd0", 0.03);
});

export const THINGS = {
  tree: tree(GREENS), autumn: tree(AUTUMN), cherry: tree(CHERRY, 7), pine: pine(false), snowPine: pine(true), palm, cypress, cactus, redwood, birch, acacia, fern,
  bush: bush(GREENS), hedge: bush(GREENS, ["#ffffff", "#ff9ac4", "#ffd34d"]), lavender: bush([["#c8a8f4", "#9478d0", "#5a7a54"]]), sunflowers: reeds("#5f9a48", "#ffc42e", 2.2, true), wheat: reeds("#c89c48", "#f0cc70", 1.3), corn: reeds("#6aa450", "#d8c050", 2.6), grass: reeds("#b8a860", "#d8c884", 1.2), cotton: reeds("#8aa884", "#ffffff", 1.2, false), tulips,
  boulder: rock("#c4c0c8", "#94909e", "#62606e"), redRock: rock("#f0a870", "#c8704a", "#8a4438"), sandRock: rock("#f4dcae", "#d0a878", "#96704e"), snowRock: rock("#ffffff", "#c4d4ea", "#8498b8"),
  cow, sheep, deer: deer(false), stag: deer(true), zebra, giraffe, elephant,
  cottage: cottage(), farmhouse: cottage(false, true), cabin: cottage(true), barn, silo, windmill, lighthouse, church, pagoda, torii, chalet, igloo, snowman, tent, diner, pump, waterTower, bale, pumpkins, scarecrow, lamp, lantern, pole, post, hut, parasol, boat, mill,
  donut, dinosaur, colossus, wheel, cone, rocket,
  mushroom, flower, blades, gnome, snail, ladybird, can,
  coral, kelp, wreck,
} as const satisfies Readonly<Record<string, Thing>>;
export type ThingId = keyof typeof THINGS;

// ── Whom one meets ───────────────────────────────────────────────────────

const CARS = [["#e8604a", "#a83c38"], ["#4a90c4", "#2f6088"], ["#f0c040", "#b88828"], ["#5ab08c", "#387860"], ["#f4ece0", "#b8aca4"], ["#a07ac8", "#6a4a90"], ["#f08ab0", "#b85a80"]] as const;

function wheels(a: Art, half: number): void {
  for (const x of [-half, half - 0.16]) a.box(x, 0, x + 0.16, 0.24, "#252230");
}
/** From in front, with its lights on, or from behind. */
const saloon = (front: boolean) =>
  thing(1.5, 1.3, (a) => {
    const [body, shade] = a.one(0, CARS);
    wheels(a, 0.56);
    a.box(-0.6, 0.16, 0.6, 0.56, body);
    a.box(-0.6, 0.16, 0.6, 0.26, shade);
    a.shape(body, [-0.54, 0.54], [0.54, 0.54], [0.4, 0.98], [-0.4, 0.98]);
    a.shape("#a9c6dc", [-0.44, 0.58], [0.44, 0.58], [0.34, 0.9], [-0.34, 0.9]);
    a.shape("#dceaf6", [-0.36, 0.6], [-0.18, 0.6], [-0.1, 0.88], [-0.28, 0.88]);
    a.box(-0.62, 0.2, 0.62, 0.25, "#dfe5ee");
    if (front) {
      a.box(-0.24, 0.3, 0.24, 0.42, "#4a4a58");
      for (const x of [-0.46, 0.46]) {
        a.oval(x, 0.4, 0.09, 0.09, "#fff8e0");
        a.lamp(x, 0.4, "#fff6d8", 0.09);
      }
      a.oval(-0.16, 0.68, 0.09, 0.1, "#3a3444");
      a.oval(0.16, 0.68, 0.09, 0.1, "#3a3444");
    } else {
      a.box(-0.14, 0.28, 0.14, 0.38, "#fff4e0");
      for (const x of [-0.48, 0.48]) {
        a.box(x - 0.08, 0.36, x + 0.08, 0.46, "#c8242c");
        a.lamp(x, 0.41, "#ff3c3c", 0.06);
      }
      if (a.any(3) > 0.5) {
        a.box(-0.42, 0.97, 0.42, 1, "#6a4e3c");
        a.box(-0.3, 0.98, 0.02, 1.0, "#c8864c");
      }
    }
  });
/** Somebody on a journey, with all they have. */
const camper = (front: boolean) =>
  thing(2.4, 0.92, (a) => {
    const [body, shade] = a.one(0, CARS);
    wheels(a, 0.4);
    a.box(-0.43, 0.09, 0.43, 0.48, body);
    a.box(-0.43, 0.09, 0.43, 0.15, shade);
    a.box(-0.43, 0.46, 0.43, 0.82, "#fff6e8");
    a.oval(0, 0.81, 0.43, 0.07, "#fff6e8");
    a.box(-0.35, 0.5, 0.35, 0.74, "#a9c6dc");
    a.shape("#dceaf6", [-0.3, 0.5], [-0.14, 0.5], [-0.04, 0.74], [-0.2, 0.74]);
    a.box(-0.45, 0.13, 0.45, 0.17, "#dfe5ee");
    if (front) {
      a.box(-0.01, 0.5, 0.01, 0.74, "#fff6e8");
      a.oval(0, 0.34, 0.1, 0.1, "#fff6e8");
      a.oval(0, 0.34, 0.07, 0.07, body);
      for (const x of [-0.32, 0.32]) {
        a.oval(x, 0.28, 0.06, 0.06, "#fff8e0");
        a.lamp(x, 0.28, "#fff6d8", 0.06);
      }
    } else {
      // Two boards on the roof, and a bicycle on the back.
      a.oval(-0.16, 0.93, 0.13, 0.03, "#ffb84d");
      a.oval(0.16, 0.94, 0.13, 0.03, "#4fc4e0");
      a.oval(-0.17, 0.3, 0.1, 0.1, "#33303c");
      a.oval(-0.17, 0.3, 0.075, 0.075, body);
      a.oval(0.17, 0.3, 0.1, 0.1, "#33303c");
      a.oval(0.17, 0.3, 0.075, 0.075, body);
      a.line(-0.17, 0.3, 0.04, 0.42, "#ffe27a", 0.02);
      a.line(0.04, 0.42, 0.17, 0.3, "#ffe27a", 0.02);
      for (const x of [-0.36, 0.36]) {
        a.box(x - 0.03, 0.2, x + 0.03, 0.29, "#c8242c");
        a.lamp(x, 0.245, "#ff3c3c", 0.03);
      }
    }
  });
const lorry = (front: boolean) =>
  thing(3.7, 0.74, (a) => {
    const [body, shade] = a.one(0, CARS);
    wheels(a, 0.32);
    if (front) {
      a.box(-0.34, 0.2, 0.34, 0.98, "#e6e2dc");
      a.box(-0.32, 0.07, 0.32, 0.66, body);
      a.box(-0.32, 0.07, 0.32, 0.14, shade);
      a.box(-0.28, 0.4, 0.28, 0.6, "#a9c6dc");
      a.shape("#dceaf6", [-0.22, 0.4], [-0.1, 0.4], [-0.02, 0.6], [-0.14, 0.6]);
      a.box(-0.17, 0.18, 0.17, 0.32, "#4a4a58");
      for (const x of [-0.25, 0.25]) {
        a.oval(x, 0.2, 0.04, 0.04, "#fff8e0");
        a.lamp(x, 0.2, "#fff6d8", 0.04);
      }
      for (const x of [-0.2, 0, 0.2]) a.lamp(x, 0.68, "#ffb84d", 0.02);
    } else {
      a.box(-0.34, 0.12, 0.34, 0.98, "#f0ebe2");
      a.box(-0.34, 0.12, 0.34, 0.2, "#4a4a58");
      a.box(-0.01, 0.2, 0.01, 0.98, "#b8b0a8");
      // What it carries is painted on it.
      const what = Math.floor(a.any(4) * 4);
      if (what === 0) {
        a.oval(0, 0.6, 0.2, 0.2, "#ffb84d");
        a.oval(-0.03, 0.62, 0.15, 0.15, "#ffd98a");
        a.line(0.02, 0.8, 0.1, 0.88, "#5a9c4c", 0.03);
      } else if (what === 1) {
        a.shape("#4a90c4", [-0.24, 0.6], [0.1, 0.76], [0.14, 0.6], [0.1, 0.44]);
        a.shape("#4a90c4", [0.1, 0.6], [0.26, 0.74], [0.26, 0.46]);
        a.oval(-0.1, 0.63, 0.02, 0.02, "#ffffff");
      } else if (what === 2) for (let box = 0; box < 3; box++) a.box(-0.2 + box * 0.14, 0.4 + box * 0.1, -0.08 + box * 0.14, 0.52 + box * 0.1, ["#e8604a", "#5ab08c", "#a58af5"][box]!);
      else {
        a.oval(0, 0.56, 0.18, 0.16, body);
        for (let finger = 0; finger < 4; finger++) a.box(-0.17 + finger * 0.09, 0.6, -0.1 + finger * 0.09, 0.8, body);
        a.box(-0.08, 0.56, -0.05, 0.6, "#191226");
        a.box(0.05, 0.56, 0.08, 0.6, "#191226");
      }
      for (const x of [-0.29, 0.29]) {
        a.box(x - 0.03, 0.14, x + 0.03, 0.18, "#c8242c");
        a.lamp(x, 0.16, "#ff3c3c", 0.025);
      }
    }
  });
const tractor = thing(3, 1, (a) => {
  a.box(-0.42, 0, -0.24, 0.3, "#252230");
  a.box(0.24, 0, 0.42, 0.3, "#252230");
  a.box(-0.46, 0.16, 0.46, 0.24, "#7a5a3c");
  a.oval(0, 0.5, 0.46, 0.3, "#c89c48");
  a.oval(-0.04, 0.55, 0.4, 0.26, "#ecc868");
  for (let straw = 0; straw < 26; straw++) a.line((a.any(straw) - 0.5) * 0.8, 0.3 + a.any(straw + 30) * 0.4, (a.any(straw) - 0.5) * 0.8 + 0.06, 0.34 + a.any(straw + 30) * 0.4, straw % 2 ? "#fbe49a" : "#a87c38", 0.012);
  a.oval(0.1, 0.84, 0.07, 0.08, "#ffcfa8");
  a.shape("#e6c070", [-0.04, 0.88], [0.24, 0.88], [0.15, 0.98], [0.05, 0.98]);
  for (const x of [-0.4, 0.4]) a.lamp(x, 0.2, "#ff3c3c", 0.03);
});

export const VEHICLES = {
  comes: [saloon(true), camper(true), lorry(true), saloon(true)],
  goes: [saloon(false), camper(false), lorry(false), tractor],
} as const;

// ── Seeing it ────────────────────────────────────────────────────────────

export interface Seen {
  readonly wash?: Paint;
  readonly share?: number;
  /** What is below this row is behind a hill. */
  readonly clip?: number;
  /** The same, but for each column its own. */
  readonly before?: Int16Array;
  /** How much of it there is, 0 to 1: the rest is dots one sees through. */
  readonly much?: number;
  readonly flip?: boolean;
}
/** Another picture made this wide and high, its foot in the middle at x, y. */
export function stretch(field: Field, from: Field, x: number, y: number, wide: number, high: number, { wash = 0, share = 0, clip = field.height, flip = false, before, much = 1 }: Seen = {}): void {
  const [left, top] = [Math.round(x - wide / 2), Math.round(y - high)];
  const [x0, x1] = [Math.max(0, left), Math.min(field.width, Math.round(left + wide))];
  const [y0, y1] = [Math.max(0, top), Math.min(field.height, Math.round(y), Math.ceil(clip))];
  if (x1 <= x0 || y1 <= y0) return;
  const [across, down] = [from.width / wide, from.height / high];
  // Colours come in runs: each is mixed once.
  let [was, is] = [0, 0];
  for (let row = y0; row < y1; row++) {
    const out = Math.min(from.height - 1, Math.floor((row - top + 0.5) * down)) * from.width;
    const into = row * field.width;
    let at = (x0 - left + 0.5) * across;
    for (let column = x0; column < x1; column++, at += across) {
      const colour = from.cells[out + (flip ? from.width - 1 - Math.min(from.width - 1, at | 0) : Math.min(from.width - 1, at | 0))]!;
      if (!colour || (before && row >= before[column]!) || (much < 1 && dither(column, row) > much)) continue;
      if (colour !== was) {
        was = colour;
        is = share > 0 ? mix(colour, wash, share) : colour;
      }
      field.cells[into + column] = is;
    }
  }
}

interface Sprite {
  readonly field: Field;
  readonly lamps: ReadonlyArray<Lamp>;
  used: number;
}
/** The sizes it is drawn for, in cells: four between one and twice that. */
const sizeOf = (h: number): number => Math.ceil(2 ** (Math.ceil(Math.log2(h) * 4) / 4));
/** The largest it is drawn: what comes closer than that is made larger. */
const LARGEST = 440;
/** So many cells of them are kept. */
const ROOM = 5_000_000;

/** Those that were drawn lately. */
export class Drawn {
  private readonly made = new Map<Thing, Map<number, Sprite>>();
  private cells = 0;
  private now = 0;

  private of(thing: Thing, h: number, seed: number): Sprite {
    let sizes = this.made.get(thing);
    if (!sizes) this.made.set(thing, (sizes = new Map()));
    const size = sizeOf(h);
    const key = size * 8 + (seed & 7);
    let sprite = sizes.get(key);
    if (!sprite) {
      const width = Math.ceil(size * thing.wide) + 2;
      let art: Art | undefined;
      const field = picture(width, size, (into) => thing.draw((art = new Art(into, width / 2, size, seed & 7))));
      sizes.set(key, (sprite = { field, lamps: art!.lamps, used: this.now }));
      this.cells += width * size;
      if (this.cells > ROOM) this.tidy();
    }
    sprite.used = this.now;
    return sprite;
  }
  /** Forgets those nobody has seen for a while. */
  private tidy(): void {
    for (const sizes of this.made.values()) for (const [key, { used, field }] of sizes) if (used < this.now - 40) {
      sizes.delete(key);
      this.cells -= field.cells.length;
    }
  }
  /** Another picture is painted. */
  tick(): void {
    this.now++;
  }

  /** Puts one on the ground at x, y, so tall in cells. */
  plant(field: Field, thing: Thing, x: number, y: number, h: number, seed: number, seen: Seen & { readonly night?: number }): void {
    const { clip = field.height, night = 0, flip = false, before } = seen;
    if (h < 1.5) return;
    const half = (h * thing.wide) / 2 + 1;
    if (x + half < 0 || x - half > field.width || y - h > clip) return;
    const { field: from, lamps } = this.of(thing, Math.min(h, LARGEST), seed);
    stretch(field, from, x, y, (from.width * h) / from.height, h, seen);
    if (night < 0.25) return;
    for (const lamp of lamps) {
      const [lx, ly, r] = [x + (flip ? -lamp.x : lamp.x) * h, y - lamp.y * h, lamp.r * h];
      if (ly >= clip || (before && ly >= before[clamp(Math.round(lx), 0, field.width - 1)]!)) continue;
      if (r < 1) field.tint(Math.round(lx), Math.round(ly), lamp.colour, night);
      else field.oval(lx, ly, r, r, mix(field.at(Math.round(lx), Math.round(ly)) || lamp.colour, lamp.colour, night));
      if (r > 0.35 && r < 40) field.glow(lx, ly, r * 3 + 3, lamp.colour, 0.45 * night);
    }
  }
}
