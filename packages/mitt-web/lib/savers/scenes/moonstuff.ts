import { mix, paint, paints, type Field, type Paint } from "../field";
import type { Land } from "./plain";
import { guestOf, person } from "./guests";
import { ink, thing, type Thing } from "./things";

// What stands about on the Moon, place after place: what was brought there,
// what was lost there, and those who have been there all along.

const WHITE = "#f4f6fa";
const [SHELL, SHELL_LIT, SHELL_DIM, IRON, FOIL, FOIL_LIT, FOIL_DIM] = ["#dfe3ec", "#ffffff", "#a4aabc", "#5a6072", "#e0a23a", "#ffdf8a", "#a86c1e"] as const;
const DARK = "#15141f";

// ── Where somebody came down ─────────────────────────────────────────────

const lander = thing(7, 1.25, (a) => {
  for (const side of [-1, 1]) {
    a.line(side * 0.2, 0.42, side * 0.52, 0.03, FOIL, 0.022);
    a.line(side * 0.22, 0.24, side * 0.5, 0.05, FOIL_DIM, 0.014);
    a.oval(side * 0.53, 0.02, 0.07, 0.022, FOIL_LIT);
  }
  for (const side of [-0.6, 0.7]) {
    a.line(side * 0.16, 0.3, side * 0.24, 0.02, FOIL_DIM, 0.02);
    a.oval(side * 0.24, 0.015, 0.06, 0.018, FOIL_DIM);
  }
  a.shape("#3a3f4e", [-0.09, 0.24], [0.09, 0.24], [0.13, 0.1], [-0.13, 0.1]);
  a.shape(FOIL, [-0.3, 0.24], [0.3, 0.24], [0.3, 0.46], [-0.3, 0.46]);
  a.shape(FOIL_LIT, [-0.3, 0.24], [-0.14, 0.24], [-0.14, 0.46], [-0.3, 0.46]);
  a.shape(FOIL_DIM, [0.16, 0.24], [0.3, 0.24], [0.3, 0.46], [0.16, 0.46]);
  for (let fold = 0; fold < 16; fold++) a.line(-0.28 + a.any(fold) * 0.54, 0.26 + a.any(fold + 20) * 0.16, -0.24 + a.any(fold) * 0.54, 0.3 + a.any(fold + 20) * 0.14, fold % 2 ? FOIL_LIT : FOIL_DIM, 0.008);
  // The way down.
  for (let step = 0; step < 9; step++) a.line(-0.05, 0.05 + step * 0.045, 0.05, 0.05 + step * 0.045, SHELL, 0.01);
  for (const side of [-0.05, 0.05]) a.line(side, 0.03, side, 0.46, SHELL, 0.01);
  a.shape(SHELL, [-0.24, 0.46], [0.24, 0.46], [0.28, 0.6], [0.2, 0.8], [-0.2, 0.8], [-0.28, 0.6]);
  a.shape(SHELL_LIT, [-0.24, 0.46], [-0.1, 0.46], [-0.1, 0.8], [-0.2, 0.8], [-0.28, 0.6]);
  a.shape(SHELL_DIM, [0.12, 0.46], [0.24, 0.46], [0.28, 0.6], [0.2, 0.8], [0.12, 0.8]);
  a.box(-0.07, 0.47, 0.07, 0.6, "#3a3f4e");
  for (const side of [-1, 1]) {
    a.shape(DARK, [side * 0.05, 0.73], [side * 0.15, 0.73], [side * 0.13, 0.65]);
    a.lamp(side * 0.11, 0.705, "#ffe9a8", 0.014);
  }
  a.box(-0.14, 0.8, 0.14, 0.84, SHELL_DIM);
  a.line(0.1, 0.84, 0.16, 0.95, IRON, 0.01);
  a.oval(0.17, 0.96, 0.05, 0.035, SHELL);
  a.line(-0.1, 0.84, -0.12, 1, IRON, 0.008);
  a.lamp(-0.12, 0.99, "#ff5a4a", 0.012);
});
const flag = (field: string, mark: string, sort: number): Thing =>
  thing(2.6, 0.9, (a) => {
    a.box(-0.36, 0, -0.33, 1, SHELL);
    a.box(-0.36, 0.95, 0.4, 0.97, SHELL_DIM);
    // There is no wind: it hangs as it came out of its box, all in folds.
    for (let fold = 0; fold < 6; fold++) a.shape(fold % 2 ? field : mark, [-0.33 + fold * 0.12, 0.95], [-0.21 + fold * 0.12, 0.95], [-0.21 + fold * 0.12, 0.52 - (fold % 2) * 0.03], [-0.33 + fold * 0.12, 0.55 - (fold % 2) * 0.03]);
    for (let fold = 0; fold < 6; fold++) a.shape(field, [-0.31 + fold * 0.12, 0.95], [-0.21 + fold * 0.12, 0.95], [-0.21 + fold * 0.12, 0.53], [-0.31 + fold * 0.12, 0.55]);
    if (sort === 0) {
      a.oval(0.03, 0.76, 0.1, 0.1, WHITE);
      a.oval(0.06, 0.77, 0.085, 0.09, field);
    } else if (sort === 1) for (let star = 0; star < 5; star++) a.oval(-0.2 + star * 0.12, 0.7 + (star % 2) * 0.12, 0.028, 0.028, WHITE);
    else {
      a.box(-0.33, 0.7, 0.4, 0.8, WHITE);
      a.box(-0.12, 0.54, -0.02, 0.95, WHITE);
    }
  });
const crates = thing(1.5, 1.7, (a) => {
  for (const [x, low, wide, high, colour, lit] of [[-0.7, 0, 0.62, 0.5, "#4a6a9a", "#7a9aca"], [-0.02, 0, 0.7, 0.58, SHELL_DIM, SHELL_LIT], [-0.48, 0.5, 0.6, 0.44, "#c8683c", "#f09a6a"]] as const) {
    a.box(x, low, x + wide, low + high, colour);
    a.box(x, low + high - 0.05, x + wide, low + high, lit);
    a.box(x, low, x + 0.05, low + high, lit);
    a.box(x + 0.16, low + 0.14, x + wide - 0.16, low + high - 0.18, WHITE);
    a.box(x + 0.22, low + 0.22, x + wide - 0.22, low + high - 0.26, DARK);
  }
});
const antenna = thing(4.5, 0.9, (a) => {
  for (const side of [-1, 0.2, 1]) a.line(0, 0.4, side * 0.26, 0, IRON, 0.02);
  a.box(-0.02, 0.36, 0.02, 0.72, SHELL_DIM);
  a.oval(0.02, 0.8, 0.32, 0.2, SHELL_DIM);
  a.oval(0, 0.81, 0.3, 0.18, SHELL_LIT);
  a.oval(-0.02, 0.82, 0.24, 0.13, SHELL);
  a.line(-0.02, 0.82, -0.16, 0.96, IRON, 0.014);
  a.lamp(-0.16, 0.96, "#ff5a4a", 0.02);
});
export const rover = thing(2, 1.7, (a) => {
  for (const x of [-0.56, 0.56]) {
    a.oval(x, 0.2, 0.2, 0.2, IRON);
    a.oval(x, 0.2, 0.15, 0.15, "#8b93a6");
    a.oval(x, 0.2, 0.05, 0.05, DARK);
    a.shape("#f08a3c", [x - 0.24, 0.34], [x + 0.24, 0.34], [x + 0.14, 0.46], [x - 0.14, 0.46]);
  }
  a.box(-0.7, 0.32, 0.7, 0.4, SHELL);
  a.box(-0.7, 0.38, 0.7, 0.41, SHELL_LIT);
  for (const x of [-0.26, 0.2]) {
    a.box(x - 0.12, 0.4, x + 0.12, 0.46, "#4a6a9a");
    a.box(x + 0.08, 0.44, x + 0.14, 0.78, "#4a6a9a");
  }
  a.line(-0.5, 0.4, -0.5, 1, SHELL, 0.02);
  a.oval(-0.5, 0.92, 0.16, 0.07, SHELL_LIT);
  a.box(0.5, 0.4, 0.66, 0.66, FOIL);
  a.line(0.66, 0.4, 0.66, 0.96, IRON, 0.014);
  a.shape("#ff6a4a", [0.66, 0.96], [0.66, 0.84], [0.5, 0.9]);
  a.lamp(-0.68, 0.36, "#fff2c0", 0.03);
});
const probe = thing(1.9, 1.3, (a) => {
  for (const side of [-1, 0.1, 1]) {
    a.line(side * 0.12, 0.4, side * 0.46, 0.04, SHELL_DIM, 0.03);
    a.oval(side * 0.46, 0.03, 0.09, 0.03, SHELL);
  }
  a.shape(FOIL, [-0.26, 0.3], [0.26, 0.3], [0.2, 0.52], [-0.2, 0.52]);
  a.box(-0.02, 0.5, 0.02, 0.9, SHELL_DIM);
  a.shape("#3a4aa8", [-0.4, 0.86], [-0.05, 0.92], [-0.05, 0.7], [-0.4, 0.64]);
  a.shape("#5a6ad0", [0.05, 0.92], [0.4, 0.86], [0.4, 0.64], [0.05, 0.7]);
  a.oval(0, 0.56, 0.1, 0.07, DARK);
  a.lamp(0, 0.56, "#ff5a4a", 0.025);
});

// ── Where they live ──────────────────────────────────────────────────────

const dome = (inside: "garden" | "beds" | "pool"): Thing =>
  thing(6, 1.8, (a) => {
    a.oval(0, 0.1, 0.86, 0.12, SHELL_DIM);
    a.box(-0.84, 0, 0.84, 0.12, SHELL);
    a.box(-0.84, 0.1, 0.84, 0.13, SHELL_LIT);
    for (let row = 0; row < 24; row++) {
      const up = row / 24;
      const half = 0.76 * Math.sqrt(1 - up * up);
      a.box(-half, 0.13 + up * 0.83, half, 0.13 + (up + 1 / 24) * 0.83, inside === "garden" ? "#bfe8d8" : inside === "pool" ? "#9adcf0" : "#f4d8a0");
    }
    if (inside === "garden") {
      for (let tree = 0; tree < 7; tree++) {
        const x = -0.56 + tree * 0.185;
        a.box(x - 0.012, 0.13, x + 0.012, 0.34, "#7a5a3c");
        a.crown(x, 0.38 + a.any(tree) * 0.12, 0.12, 0.12, tree % 3 ? ["#a9d06a", "#5fa84c", "#3a7a40"] : ["#ffc4d8", "#f08ab0", "#c0608c"], tree * 9);
      }
    } else if (inside === "beds") {
      for (let room = 0; room < 4; room++) {
        a.box(-0.6 + room * 0.31, 0.13, -0.33 + room * 0.31, 0.44, ["#e07a5a", "#5a9ac4", "#8aa84a", "#a474b4"][room]!);
        a.box(-0.56 + room * 0.31, 0.24, -0.37 + room * 0.31, 0.38, "#fff2c0");
      }
      a.box(-0.4, 0.5, 0.4, 0.53, "#b98a54");
      for (let plant = 0; plant < 5; plant++) a.oval(-0.34 + plant * 0.17, 0.57, 0.05, 0.05, "#5fa84c");
    } else {
      a.box(-0.6, 0.13, 0.6, 0.3, "#2f8fd0");
      a.box(-0.6, 0.28, 0.6, 0.31, "#bff0ff");
      a.line(0.3, 0.3, 0.3, 0.62, SHELL, 0.02);
      a.box(0.06, 0.6, 0.32, 0.625, "#ff8a5a");
      a.oval(-0.2, 0.33, 0.12, 0.05, "#ff6a8a");
      a.oval(-0.2, 0.33, 0.06, 0.025, "#2f8fd0");
    }
    // Its ribs, and the light on it.
    for (const rib of [-0.5, -0.2, 0.2, 0.5]) for (let step = 0; step < 10; step++) {
      const [p, q] = [step / 10, (step + 1) / 10];
      a.line(rib * 1.52 * Math.sqrt(1 - p * p), 0.13 + p * 0.83, rib * 1.52 * Math.sqrt(1 - q * q), 0.13 + q * 0.83, SHELL, 0.01);
    }
    a.shape(SHELL_LIT, [-0.56, 0.5], [-0.5, 0.5], [-0.34, 0.8], [-0.38, 0.8]);
    a.box(-0.1, 0, 0.1, 0.2, IRON);
    a.box(-0.075, 0, 0.075, 0.17, "#3a3f4e");
    a.oval(0, 0.97, 0.06, 0.03, IRON);
    a.lamp(0, 1, "#ff5a4a", 0.012);
    a.lamp(0, 0.42, "#ffe2a0", 0.03);
    for (const x of [-0.7, 0.7]) a.lamp(x, 0.07, "#8af0ff", 0.012);
  });
const tank = thing(4.2, 0.8, (a) => {
  for (const x of [-0.26, 0.26]) a.box(x - 0.02, 0, x + 0.02, 0.3, IRON);
  a.box(-0.32, 0.2, 0.32, 0.9, SHELL);
  a.oval(0, 0.9, 0.32, 0.1, SHELL_LIT);
  a.oval(0, 0.2, 0.32, 0.08, SHELL_DIM);
  a.box(-0.32, 0.2, -0.16, 0.9, SHELL_LIT);
  a.box(0.18, 0.2, 0.32, 0.9, SHELL_DIM);
  a.box(-0.32, 0.5, 0.32, 0.64, "#4a90d8");
  a.oval(0, 0.57, 0.045, 0.045, WHITE);
  a.shape(WHITE, [-0.04, 0.58], [0.04, 0.58], [0, 0.66]);
});
const panels = thing(2.6, 1.9, (a) => {
  for (const x of [-0.56, 0, 0.56]) {
    a.line(x, 0, x, 0.5, IRON, 0.03);
    a.shape("#2f3c90", [x - 0.26, 0.3], [x + 0.22, 0.3], [x + 0.28, 0.96], [x - 0.2, 0.96]);
    for (let row = 1; row < 4; row++) a.line(x - 0.26 + row * 0.015, 0.3 + row * 0.165, x + 0.22 + row * 0.015, 0.3 + row * 0.165, "#7a8af0", 0.01);
    a.line(x - 0.02, 0.3, x + 0.04, 0.96, "#7a8af0", 0.01);
    a.shape("#aab8ff", [x - 0.2, 0.8], [x - 0.12, 0.8], [x - 0.06, 0.96], [x - 0.18, 0.96]);
  }
});

// ── The rabbits' village ─────────────────────────────────────────────────

const burrow = thing(2.8, 1.3, (a) => {
  a.oval(0, 0.16, 0.6, 0.18, "#8b8894");
  a.shape("#e8dcc0", [-0.46, 0.1], [0.46, 0.1], [0.4, 0.5], [-0.4, 0.5]);
  a.shape("#c8b890", [0.2, 0.1], [0.46, 0.1], [0.4, 0.5], [0.2, 0.5]);
  a.shape("#c8483c", [-0.6, 0.46], [0.6, 0.46], [0.3, 0.82], [-0.3, 0.82]);
  a.shape("#f07a6a", [-0.6, 0.46], [-0.4, 0.46], [-0.16, 0.82], [-0.3, 0.82]);
  for (const x of [-0.17, 0.17]) {
    a.oval(x, 0.94, 0.055, 0.12, "#f4eee6");
    a.oval(x, 0.92, 0.028, 0.08, "#f0a0b0");
  }
  a.oval(-0.06, 0.24, 0.11, 0.15, "#7a4a34");
  a.box(-0.17, 0.1, 0.05, 0.24, "#7a4a34");
  a.oval(0.26, 0.32, 0.08, 0.08, "#7a4a34");
  a.lamp(0.26, 0.32, "#ffdf90", 0.06);
  a.lamp(-0.01, 0.2, "#ffdf90", 0.012);
});
const lanterns = thing(3, 2.2, (a) => {
  for (const x of [-0.98, 0.98]) a.line(x, 0, x, 1, "#7a5a3c", 0.03);
  for (let bulb = 0; bulb < 7; bulb++) {
    const x = -0.84 + bulb * 0.28;
    const y = 0.94 - (1 - (x / 0.98) ** 2) * 0.2;
    if (bulb < 6) a.line(x, y, x + 0.28, 0.94 - (1 - ((x + 0.28) / 0.98) ** 2) * 0.2, "#7a5a3c", 0.012);
    a.oval(x, y - 0.1, 0.08, 0.09, bulb % 2 ? "#ff6a5a" : "#ffc45a");
    a.box(x - 0.05, y - 0.02, x + 0.05, y, "#7a5a3c");
    a.lamp(x, y - 0.1, bulb % 2 ? "#ff8a6a" : "#ffdf8a", 0.05);
  }
});
const buns = thing(1.1, 1.8, (a) => {
  a.box(-0.7, 0.3, 0.7, 0.4, "#b98a54");
  for (const x of [-0.6, 0.6]) a.box(x - 0.05, 0, x + 0.05, 0.3, "#8a6038");
  for (const [x, y] of [[-0.36, 0.5], [0, 0.5], [0.36, 0.5], [-0.18, 0.72], [0.18, 0.72], [0, 0.92]] as const) {
    a.oval(x, y, 0.19, 0.12, "#f4eee6");
    a.oval(x - 0.05, y + 0.03, 0.09, 0.05, "#ffffff");
  }
});

// ── Cheese, as was always said ───────────────────────────────────────────

const cheese = (tall: number, turned: 1 | -1): Thing =>
  thing(tall, 1.5, (a) => {
    const at = (x: number, y: number) => [x * turned, y] as const;
    a.shape("#f8c848", at(-0.66, 0), at(0.62, 0), at(0.62, 0.62), at(-0.66, 0.42));
    a.shape("#ffe48a", at(-0.66, 0.42), at(0.62, 0.62), at(0.2, 0.98));
    a.shape("#d8a030", at(0.44, 0), at(0.62, 0), at(0.62, 0.62), at(0.44, 0.6));
    for (const [x, y, r] of [[-0.4, 0.2, 0.09], [-0.1, 0.34, 0.07], [0.1, 0.14, 0.11], [0.34, 0.4, 0.06], [-0.24, 0.06, 0.04]] as const) {
      a.oval(x * turned, y, r, r, "#c88a24");
      a.oval(x * turned + 0.015, y - 0.02, r * 0.75, r * 0.72, "#a86c18");
    }
    a.oval(0.16 * turned, 0.76, 0.08, 0.035, "#d8a030");
  });
const shaft = thing(3.4, 1.4, (a) => {
  a.oval(0, 0.12, 0.66, 0.3, "#e0b040");
  a.oval(0, 0.3, 0.56, 0.4, "#f8c848");
  a.oval(-0.14, 0.4, 0.34, 0.24, "#ffe08a");
  for (const [x, y] of [[-0.42, 0.3], [0.4, 0.46], [0.3, 0.12]] as const) a.oval(x, y, 0.06, 0.05, "#b88020");
  a.oval(0.02, 0.24, 0.24, 0.3, DARK);
  a.box(-0.22, 0, 0.26, 0.24, DARK);
  for (const x of [-0.25, 0.27]) a.box(x - 0.03, 0, x + 0.03, 0.5, "#8a6038");
  a.box(-0.32, 0.48, 0.34, 0.56, "#a87848");
  a.shape("#c8b090", [-0.2, 0.58], [0.22, 0.58], [0.22, 0.8], [-0.2, 0.8]);
  a.oval(-0.06, 0.7, 0.06, 0.05, "#7a7480");
  a.oval(0.08, 0.7, 0.05, 0.05, "#7a7480");
  a.lamp(0.02, 0.42, "#ffcf6a", 0.03);
  a.line(-0.12, 0, -0.04, 0.12, "#6a5a48", 0.014);
  a.line(0.16, 0, 0.08, 0.12, "#6a5a48", 0.014);
});
const cart = thing(1.3, 1.4, (a) => {
  for (const x of [-0.32, 0.32]) {
    a.oval(x, 0.12, 0.13, 0.12, IRON);
    a.oval(x, 0.12, 0.05, 0.05, SHELL);
  }
  a.oval(-0.2, 0.62, 0.22, 0.2, "#f8c848");
  a.oval(0.18, 0.64, 0.26, 0.24, "#ffe08a");
  a.oval(0.18, 0.68, 0.06, 0.05, "#d8a030");
  a.shape("#7a5a44", [-0.44, 0.2], [0.44, 0.2], [0.58, 0.62], [-0.58, 0.62]);
  a.shape("#a87c5c", [-0.44, 0.2], [-0.24, 0.2], [-0.34, 0.62], [-0.58, 0.62]);
  a.box(-0.6, 0.58, 0.6, 0.66, "#5a4030");
});

// ── What glows ───────────────────────────────────────────────────────────

const crystals = (light: string, body: string, shade: string, tall: number): Thing =>
  thing(tall, 1.1, (a) => {
    for (const [x, lean, high, wide] of [[-0.3, -0.24, 0.6, 0.09], [0.3, 0.22, 0.66, 0.1], [-0.14, -0.08, 0.86, 0.11], [0.14, 0.1, 0.78, 0.1], [0, 0.02, 1, 0.13]] as const) {
      const top = x + lean;
      a.shape(body, [x - wide, 0], [x + wide, 0], [top + wide, high * 0.8], [top, high], [top - wide, high * 0.8]);
      a.shape(light, [x - wide, 0], [x - wide * 0.3, 0], [top - wide * 0.2, high * 0.84], [top, high], [top - wide, high * 0.8]);
      a.shape(shade, [x + wide * 0.45, 0], [x + wide, 0], [top + wide, high * 0.8], [top + wide * 0.4, high * 0.86]);
      a.lamp(x + lean * 0.5, high * 0.5, light, 0.05);
    }
  });

// ── What was there before ────────────────────────────────────────────────

const slab = thing(5, 0.5, (a) => {
  a.box(-0.2, 0, 0.16, 1, "#0c0c14");
  a.box(-0.2, 0, -0.18, 1, "#3a3c50");
  a.shape("#1c1e2c", [0.16, 0], [0.22, 0.02], [0.22, 0.98], [0.16, 1]);
  // Somebody has put a note on it.
  a.box(-0.06, 0.42, 0.06, 0.52, "#ffe070");
  a.box(-0.04, 0.48, 0.04, 0.485, DARK);
  a.box(-0.04, 0.45, 0.02, 0.455, DARK);
});
const face = thing(5.4, 0.7, (a) => {
  a.shape("#8b8894", [-0.24, 0], [0.24, 0], [0.26, 0.6], [0.2, 0.98], [-0.2, 0.98], [-0.27, 0.6]);
  a.shape("#b4b0b8", [-0.24, 0], [-0.1, 0], [-0.12, 0.98], [-0.2, 0.98], [-0.27, 0.6]);
  a.box(-0.24, 0.66, 0.24, 0.74, "#6a6876");
  for (const x of [-0.13, 0.13]) a.box(x - 0.07, 0.6, x + 0.07, 0.67, "#4a4858");
  a.shape("#a4a0aa", [-0.05, 0.72], [0.05, 0.72], [0.08, 0.38], [-0.08, 0.38]);
  a.shape("#6a6876", [0.05, 0.72], [0.08, 0.38], [0.02, 0.36]);
  a.box(-0.12, 0.24, 0.12, 0.29, "#4a4858");
  a.lamp(-0.13, 0.63, "#8af0ff", 0.022);
  a.lamp(0.13, 0.63, "#8af0ff", 0.022);
});
const arch = thing(6, 1.3, (a) => {
  for (const x of [-0.42, 0.42]) {
    a.shape("#8b8894", [x - 0.12, 0], [x + 0.12, 0], [x + 0.1, 0.76], [x - 0.1, 0.76]);
    a.shape("#b8b4bc", [x - 0.12, 0], [x - 0.04, 0], [x - 0.03, 0.76], [x - 0.1, 0.76]);
    for (let sign = 0; sign < 4; sign++) a.box(x - 0.03, 0.12 + sign * 0.15, x + 0.04, 0.17 + sign * 0.15, sign % 2 ? "#5a5866" : "#7a7886");
  }
  a.shape("#9a96a2", [-0.6, 0.76], [0.6, 0.76], [0.56, 0.94], [-0.56, 0.94]);
  a.box(-0.56, 0.9, 0.56, 0.95, "#c4c0c8");
  a.oval(0, 0.85, 0.07, 0.07, "#5a5866");
  a.lamp(0, 0.85, "#c08af8", 0.05);
});
const sleeper = thing(4.2, 2, (a) => {
  // A robot as big as a house, that sat down and dozed off.
  a.box(-0.9, 0, -0.2, 0.22, "#7a8a98");
  a.box(-0.9, 0.16, -0.2, 0.22, "#a4b4c0");
  a.box(-0.98, 0, -0.8, 0.3, "#66707e");
  a.shape("#8b9aa8", [-0.3, 0], [0.4, 0], [0.46, 0.6], [-0.26, 0.6]);
  a.shape("#b4c4d0", [-0.3, 0], [-0.12, 0], [-0.1, 0.6], [-0.26, 0.6]);
  a.box(-0.14, 0.2, 0.2, 0.44, "#66707e");
  a.oval(0.1, 0.32, 0.05, 0.05, "#e07a5a");
  a.line(0.4, 0.5, 0.62, 0.04, "#7a8a98", 0.12);
  a.box(-0.26, 0.6, 0.3, 0.94, "#a4b4c0");
  a.box(-0.26, 0.88, 0.3, 0.94, "#d0dce4");
  a.box(-0.18, 0.7, 0.02, 0.76, DARK);
  a.lamp(-0.1, 0.73, "#6a9ab0", 0.012);
  a.line(0.02, 0.94, 0.04, 1, IRON, 0.014);
  a.oval(-0.5, 0.26, 0.07, 0.04, "#5fa84c");
  a.oval(0.1, 0.96, 0.08, 0.03, "#8b8894");
});

// ── All that ever went missing ───────────────────────────────────────────

const socks = thing(1.4, 1.5, (a) => {
  for (let sock = 0; sock < 9; sock++) {
    const [x, y] = [-0.5 + a.any(sock) * 0.9, 0.08 + (1 - Math.abs(-0.5 + a.any(sock) * 0.9) * 1.4) * a.any(sock + 20) * 0.6];
    const colour = ["#e0483c", "#4a7ac8", "#f0b83c", "#5fa84c", "#c07ad0", "#f4eee6"][sock % 6]!;
    a.line(x, y + 0.2, x, y, colour, 0.13);
    a.line(x, y, x + 0.14, y - 0.02, colour, 0.12);
    a.line(x - 0.05, y + 0.14, x + 0.05, y + 0.14, WHITE, 0.03);
  }
});
const brollies = thing(2, 1.2, (a) => {
  for (const [x, colour, lit] of [[-0.3, "#3a4a7a", "#6a7ab0"], [0.28, "#c8483c", "#f08070"]] as const) {
    a.line(x, 0, x + 0.03, 0.7, "#7a5a3c", 0.03);
    a.shape(colour, [x - 0.28, 0.62], [x + 0.3, 0.62], [x + 0.18, 0.84], [x + 0.02, 0.92], [x - 0.16, 0.84]);
    a.shape(lit, [x - 0.28, 0.62], [x - 0.12, 0.62], [x + 0.02, 0.92], [x - 0.16, 0.84]);
  }
});
const piano = thing(2.6, 1.3, (a) => {
  a.box(-0.56, 0, 0.56, 0.94, "#4a2c22");
  a.box(-0.56, 0.9, 0.56, 0.98, "#7a4a34");
  a.box(-0.6, 0.36, 0.6, 0.48, "#3a2018");
  a.box(-0.54, 0.42, 0.54, 0.48, WHITE);
  for (let note = 0; note < 13; note++) a.box(-0.5 + note * 0.08, 0.445, -0.47 + note * 0.08, 0.48, DARK);
  a.box(-0.3, 0.56, 0.3, 0.8, "#f4eee6");
  for (let line = 0; line < 3; line++) a.box(-0.26, 0.62 + line * 0.06, 0.26, 0.625 + line * 0.06, IRON);
  a.oval(0.38, 1, 0.05, 0.05, "#ffdf8a");
  a.lamp(0.38, 1.02, "#ffdf8a", 0.03);
});
const washer = thing(1.9, 0.9, (a) => {
  a.box(-0.4, 0, 0.4, 1, SHELL);
  a.box(-0.4, 0, -0.32, 1, SHELL_LIT);
  a.box(0.3, 0, 0.4, 1, SHELL_DIM);
  a.box(-0.34, 0.84, 0.34, 0.94, SHELL_DIM);
  for (const x of [-0.2, -0.06]) a.oval(x, 0.89, 0.04, 0.04, IRON);
  a.oval(0, 0.44, 0.28, 0.27, IRON);
  a.oval(0, 0.44, 0.22, 0.21, "#6ab0e0");
  a.oval(0.06, 0.36, 0.1, 0.08, "#e0483c");
  a.oval(-0.08, 0.52, 0.06, 0.05, "#cdeeff");
  a.lamp(0.22, 0.89, "#6cf09a", 0.024);
});
const post = thing(1.9, 0.7, (a) => {
  a.box(-0.04, 0, 0.04, 0.5, IRON);
  a.box(-0.22, 0.48, 0.22, 0.86, "#e0483c");
  a.oval(0, 0.86, 0.22, 0.12, "#f07a6a");
  a.box(-0.13, 0.72, 0.13, 0.76, DARK);
  a.box(-0.06, 0.76, 0.1, 0.92, "#f4eee6");
  a.box(0.22, 0.6, 0.25, 0.94, "#ffcf3a");
});
const kettle = thing(7, 1.5, (a) => {
  // The one that is said to go round somewhere out there. It has landed.
  a.oval(0, 0.36, 0.44, 0.36, "#e8eef6");
  a.oval(-0.12, 0.46, 0.26, 0.2, WHITE);
  a.line(0.36, 0.3, 0.66, 0.66, "#e8eef6", 0.1);
  a.line(-0.38, 0.56, -0.62, 0.46, "#4a7ac8", 0.05);
  a.line(-0.62, 0.46, -0.42, 0.18, "#4a7ac8", 0.05);
  a.oval(0, 0.7, 0.22, 0.06, "#4a7ac8");
  a.oval(0, 0.8, 0.06, 0.06, "#4a7ac8");
  for (let bloom = 0; bloom < 4; bloom++) {
    a.oval(-0.2 + bloom * 0.14, 0.3 + (bloom % 2) * 0.12, 0.05, 0.05, "#4a7ac8");
    a.oval(-0.2 + bloom * 0.14, 0.3 + (bloom % 2) * 0.12, 0.02, 0.02, "#ffdf8a");
  }
  a.box(-0.09, 0, 0.09, 0.2, "#7a5a44");
  a.lamp(0.2, 0.24, "#ffdf90", 0.022);
});

// ── Those who listen ─────────────────────────────────────────────────────

const ear = thing(11, 1.2, (a) => {
  a.shape(SHELL_DIM, [-0.16, 0], [0.16, 0], [0.06, 0.5], [-0.06, 0.5]);
  a.shape(SHELL, [-0.16, 0], [-0.04, 0], [-0.02, 0.5], [-0.06, 0.5]);
  for (let step = 0; step < 5; step++) a.line(-0.13 + step * 0.02, step * 0.09, 0.13 - step * 0.02, step * 0.09 + 0.05, IRON, 0.008);
  a.oval(0.03, 0.66, 0.5, 0.28, SHELL_DIM);
  a.oval(0, 0.68, 0.48, 0.26, SHELL_LIT);
  a.oval(-0.03, 0.69, 0.4, 0.2, SHELL);
  a.oval(-0.05, 0.7, 0.24, 0.11, SHELL_DIM);
  for (const x of [-0.36, 0.26]) a.line(x, 0.7, -0.1, 0.98, IRON, 0.008);
  a.oval(-0.1, 0.97, 0.035, 0.03, "#e07a5a");
  a.lamp(-0.1, 0.99, "#ff5a4a", 0.01);
  a.lamp(0, 0.06, "#ffe2a0", 0.012);
});
const observatory = thing(7, 1.2, (a) => {
  a.box(-0.42, 0, 0.42, 0.44, SHELL);
  a.box(-0.42, 0, -0.26, 0.44, SHELL_LIT);
  a.box(0.24, 0, 0.42, 0.44, SHELL_DIM);
  a.oval(0, 0.46, 0.44, 0.44, "#7ab0c8");
  a.oval(-0.08, 0.5, 0.3, 0.34, "#a8d4e4");
  a.box(-0.42, 0.4, 0.42, 0.46, IRON);
  a.shape(DARK, [-0.02, 0.5], [0.12, 0.5], [0.14, 0.86], [0.04, 0.89]);
  a.line(0.06, 0.6, 0.3, 0.94, "#e8b440", 0.08);
  a.line(0.24, 0.86, 0.34, 1, "#c8683c", 0.1);
  a.box(-0.08, 0, 0.08, 0.24, "#7a4a34");
  a.lamp(-0.26, 0.24, "#ffe2a0", 0.024);
  a.lamp(0.26, 0.24, "#ffe2a0", 0.024);
});

// ── Somebody's garden ────────────────────────────────────────────────────

const cloche = (bloom: string, lit: string): Thing =>
  thing(1.8, 0.9, (a) => {
    a.box(-0.36, 0, 0.36, 0.08, "#8a6038");
    a.box(-0.36, 0.06, 0.36, 0.09, "#b98a54");
    a.line(0, 0.08, 0.02, 0.54, "#4a8a44", 0.03);
    a.shape("#5fa84c", [0.01, 0.26], [0.16, 0.38], [0.04, 0.34]);
    a.shape("#5fa84c", [0.01, 0.2], [-0.15, 0.32], [-0.02, 0.28]);
    a.oval(0.02, 0.6, 0.13, 0.12, bloom);
    a.oval(-0.02, 0.63, 0.08, 0.07, lit);
    a.oval(0.03, 0.59, 0.05, 0.04, bloom);
    // Glass over it, for the draught.
    for (const side of [-1, 1]) {
      a.line(side * 0.31, 0.08, side * 0.31, 0.56, "#bfe8f4", 0.012);
      for (let step = 0; step < 8; step++) a.line(side * 0.31 * Math.cos(step * 0.196), 0.56 + Math.sin(step * 0.196) * 0.36, side * 0.31 * Math.cos((step + 1) * 0.196), 0.56 + Math.sin((step + 1) * 0.196) * 0.36, "#bfe8f4", 0.012);
    }
    a.oval(0, 0.95, 0.04, 0.04, "#bfe8f4");
    a.line(-0.23, 0.3, -0.23, 0.62, WHITE, 0.03);
    a.lamp(0.02, 0.6, lit, 0.04);
  });
const chair = thing(1.7, 1.2, (a) => {
  a.box(-0.36, 0, 0.36, 0.42, "#3f7a68");
  a.box(-0.36, 0.36, 0.36, 0.46, "#62a48e");
  a.box(0.24, 0.4, 0.4, 1, "#3f7a68");
  a.box(-0.44, 0.3, -0.3, 0.58, "#62a48e");
  a.box(0.3, 0.3, 0.44, 0.6, "#2b5648");
  a.box(-0.24, 0.46, 0.1, 0.52, "#f4d8a0");
});
const streetlamp = thing(4.6, 0.5, (a) => {
  a.box(-0.05, 0, 0.05, 0.06, IRON);
  a.box(-0.016, 0, 0.016, 0.8, "#3a4a5a");
  a.shape("#3a4a5a", [-0.09, 0.8], [0.09, 0.8], [0.06, 0.96], [-0.06, 0.96]);
  a.shape("#fff2c0", [-0.07, 0.81], [0.07, 0.81], [0.045, 0.93], [-0.045, 0.93]);
  a.shape("#3a4a5a", [-0.09, 0.95], [0.09, 0.95], [0, 1]);
  a.lamp(0, 0.87, "#ffe9a0", 0.05);
});

// ── What is anywhere ─────────────────────────────────────────────────────

const boulder = (tall: number): Thing =>
  thing(tall, 1.5, (a) => {
    a.shape("#5c5a66", [-0.7, 0], [0.7, 0], [0.62, 0.4], [0.34, 0.86], [-0.1, 1], [-0.52, 0.7]);
    a.shape("#a8a4a4", [-0.7, 0], [-0.3, 0], [-0.16, 0.5], [-0.1, 1], [-0.52, 0.7]);
    a.shape("#cfcac6", [-0.52, 0.7], [-0.16, 0.56], [0.3, 0.84], [-0.1, 1]);
    a.shape("#83808a", [-0.3, 0], [0.24, 0], [0.3, 0.84], [-0.16, 0.56]);
    for (let dent = 0; dent < 7; dent++) a.oval(-0.5 + a.any(dent) * 0.8, 0.12 + a.any(dent + 9) * 0.5, 0.05, 0.035, dent % 2 ? "#6a6874" : "#9a969a");
  });
const lampOn = (colour: string): Thing =>
  thing(1.5, 0.4, (a) => {
    a.box(-0.03, 0, 0.03, 0.72, SHELL_DIM);
    a.box(-0.03, 0, -0.01, 0.72, SHELL_LIT);
    a.box(-0.1, 0.7, 0.1, 0.74, IRON);
    a.oval(0, 0.84, 0.11, 0.12, colour);
    a.oval(-0.03, 0.88, 0.05, 0.05, WHITE);
    a.box(-0.06, 0.95, 0.06, 0.99, IRON);
    a.lamp(0, 0.84, colour, 0.09);
  });
/** What every step puts by the way. */
export const LAMPS: ReadonlyArray<Thing> = [lampOn("#ffdf8a"), lampOn("#8af0c0"), lampOn("#8ad0ff"), lampOn("#ffa8c8")];
export const BOULDERS: ReadonlyArray<Thing> = [boulder(1.3), boulder(2.6), boulder(0.7)];

// ── Those who move ───────────────────────────────────────────────────────

/** Somebody who is about: drawn anew for every picture, at any size. */
export type Folk = "rabbit" | "pounder" | "mouse" | "crew" | "peeper" | "gardener";
export interface Alive {
  readonly t: number;
  readonly seed: number;
  /** A metre is this large. */
  readonly scale: number;
  readonly wash: Paint;
  readonly share: number;
  /** How near one is, 0 to 1. */
  readonly near: number;
}
/** With its foot there. */
export function folk(field: Field, kind: Folk, x: number, y: number, { t, seed, scale, wash, share, near }: Alive): void {
  const size = scale;
  const tone = (hex: string): Paint => (share > 0 ? mix(ink(hex), wash, share) : ink(hex));
  const oval = (dx: number, dy: number, rx: number, ry: number, hex: string) => field.oval(Math.round(x + dx * size), Math.round(y - dy * size), Math.max(0.5, rx * size), Math.max(0.5, ry * size), tone(hex));
  const line = (x0: number, y0: number, x1: number, y1: number, hex: string, thick: number) => field.line(x + x0 * size, y - y0 * size, x + x1 * size, y - y1 * size, tone(hex), Math.max(1, Math.round(thick * size)));
  const blink = Math.sin(t * 1.3 + seed) > 0.97;
  if (kind === "crew" || kind === "gardener") {
    const wave = near > 0.35 && Math.sin(t * 0.4 + seed) > -0.4;
    person(field, guestOf(seed, "astronaut"), x, y - Math.max(0, Math.sin(t * 1.7 + seed)) * size * 0.14, (size * 1.75) / 11, { t, doing: wave ? "wave" : kind === "gardener" ? "cup" : "stand", turn: seed % 2 ? 1 : -1, wash, share });
    return;
  }
  if (kind === "peeper") {
    // It lives in a hole, and is as curious as one is oneself.
    const up = 0.2 + 0.5 * Math.max(0, Math.sin(t * 0.8 + seed)) * (near > 0.8 ? 0.4 : 1);
    oval(0, 0, 0.62, 0.16, "#3a3844");
    oval(0, up * 0.6, 0.34, up * 0.62, ["#8ad06a", "#e08ac0", "#6ab8e0"][seed % 3]!);
    for (const side of [-1, 1]) {
      line(side * 0.14, up * 1.1, side * 0.2, up * 1.1 + 0.24, ["#8ad06a", "#e08ac0", "#6ab8e0"][seed % 3]!, 0.06);
      oval(side * 0.2, up * 1.1 + 0.3, 0.12, 0.12, WHITE);
      if (!blink) oval(side * 0.2 + Math.sin(t * 0.9 + seed) * 0.03, up * 1.1 + 0.29, 0.055, 0.07, DARK);
    }
    // The front of the hole is in front of it.
    oval(0, -0.1, 0.5, 0.1, "#8b8894");
    return;
  }
  const mouse = kind === "mouse";
  const pounds = kind === "pounder";
  const hop = pounds ? 0 : Math.max(0, Math.sin(t * 2.6 + seed)) * 0.34;
  const [fur, dim] = mouse ? ["#a8a0a8", "#7a7480"] : seed % 3 === 0 ? ["#d8b890", "#b08c64"] : ["#f4eee6", "#cfc4c0"];
  const strike = pounds ? Math.abs(Math.sin(t * 2.2 + seed)) : 0;
  oval(0.05, hop + 0.34, 0.3, 0.34, dim);
  oval(0, hop + 0.36, 0.27, 0.32, fur);
  oval(-0.14, hop + 0.05, 0.14, 0.07, fur);
  oval(0.16, hop + 0.05, 0.14, 0.07, dim);
  oval(0, hop + 0.82, 0.26, 0.22, fur);
  for (const side of [-1, 1]) {
    if (mouse) {
      oval(side * 0.22, hop + 1.04, 0.15, 0.15, dim);
      oval(side * 0.22, hop + 1.03, 0.09, 0.09, "#f0a8b0");
    } else {
      const flop = Math.sin(t * 2.6 + seed - 0.6) * 0.05;
      oval(side * (0.12 + flop * side), hop + 1.18, 0.07, 0.24, fur);
      oval(side * (0.12 + flop * side), hop + 1.16, 0.03, 0.16, "#f0a8b0");
    }
    if (!blink) oval(side * 0.11, hop + 0.86, 0.035, 0.05, DARK);
  }
  oval(0, hop + 0.77, 0.04, 0.03, "#f07a8a");
  if (mouse) {
    // It has a lamp on its hat, and a pick for the cheese.
    oval(0, hop + 1.02, 0.22, 0.1, "#ffcf3a");
    oval(0, hop + 1.04, 0.05, 0.05, "#fffbe0");
    if (share > 0.2) field.glow(x, y - (hop + 1.04) * size, size * 0.7, ink("#ffe9a0"), 0.5);
    const swing = Math.sin(t * 3 + seed);
    line(0.2, hop + 0.4, 0.44 + swing * 0.1, hop + 0.86 + swing * 0.16, "#8a6038", 0.05);
    line(0.3 + swing * 0.1, hop + 0.94 + swing * 0.18, 0.6 + swing * 0.08, hop + 0.8 + swing * 0.12, "#9aa3b4", 0.07);
  } else if (pounds) {
    // Rice cakes, as every autumn.
    oval(0.72, 0.16, 0.28, 0.16, "#8a6038");
    oval(0.72, 0.34, 0.32, 0.12, "#b98a54");
    oval(0.72, 0.36, 0.24, 0.08, WHITE);
    line(0.14, 0.56, 0.7, 0.6 + strike * 0.5, "#8a6038", 0.06);
    line(0.7, 0.4 + strike * 0.5, 0.7, 0.82 + strike * 0.5, "#a87848", 0.17);
  }
}

// ── Place after place ────────────────────────────────────────────────────

export interface Ground extends Land {
  readonly id: string;
  /** What stands there: the large one in turn, and the small things about it. */
  readonly large: ReadonlyArray<Thing>;
  readonly small: ReadonlyArray<Thing>;
  readonly folk: ReadonlyArray<Folk>;
}
const ramp = (...hexes: [string, string, string, string]) => paints(...hexes) as unknown as Land["ramp"];
const hills = (...hexes: [string, string]) => paints(...hexes) as unknown as Land["hills"];
const DUST = ramp("#34343e", "#77757c", "#b0adac", "#ebe6de");

export const GROUNDS: ReadonlyArray<Ground> = [
  { id: "landing", ramp: DUST, hills: hills("#d8d4cc", "#4a4a58"), high: 40, large: [lander, rover, antenna, lander], small: [flag("#3a62c8", "#2a4a9a", 0), crates, flag("#e0483c", "#b03028", 1), probe, crates], folk: ["crew", "peeper", "crew"] },
  { id: "rabbits", ramp: ramp("#3a3448", "#827888", "#bdb0b4", "#f4e8e0"), hills: hills("#e0d4d0", "#544a60"), high: 30, glow: paint("#ffcf8a"), large: [burrow, lanterns, burrow], small: [buns, lanterns, buns, burrow], folk: ["pounder", "rabbit", "rabbit", "pounder"] },
  { id: "base", ramp: ramp("#2c3240", "#6c7484", "#a8aeb8", "#e4e8ea"), hills: hills("#ccd2da", "#3e4658"), high: 46, large: [dome("garden"), tank, dome("beds"), antenna, dome("pool")], small: [panels, crates, tank, rover, panels], folk: ["crew", "gardener", "crew"] },
  { id: "cheese", ramp: ramp("#7a4a18", "#c08a2c", "#ecc050", "#fff0a8"), hills: hills("#ffe08a", "#a8701c"), high: 34, glow: paint("#ffb84a"), large: [shaft, cheese(4.4, 1), cheese(3.4, -1), shaft], small: [cart, cheese(1.4, -1), cart, cheese(1.8, 1)], folk: ["mouse", "mouse", "peeper"] },
  { id: "crystal", ramp: ramp("#241c40", "#54487c", "#8478a8", "#d4c8ec"), hills: hills("#a898d0", "#30264c"), high: 58, glow: paint("#8a6af0"), large: [crystals("#a8f4ff", "#4ab8e0", "#2a6ab0", 5), crystals("#f0b8ff", "#b06ae0", "#6a34a0", 6.4), crystals("#b8ffd8", "#4ac89a", "#24806a", 4)], small: [crystals("#a8f4ff", "#4ab8e0", "#2a6ab0", 1.4), crystals("#ffd0e8", "#f07ab8", "#a83c80", 1.8), crystals("#b8ffd8", "#4ac89a", "#24806a", 1)], folk: ["peeper", "peeper", "crew"] },
  { id: "lost", ramp: ramp("#383640", "#7e7a80", "#b8b2ae", "#efe8dc"), hills: hills("#dcd4c8", "#504c5a"), high: 26, large: [kettle, piano, kettle, washer], small: [socks, post, brollies, washer, socks, piano], folk: ["rabbit", "peeper", "mouse"] },
  { id: "before", ramp: ramp("#262c34", "#5e6a70", "#98a4a4", "#dce4dc"), hills: hills("#b8c4c0", "#343e48"), high: 62, glow: paint("#6af0d8"), large: [arch, face, sleeper, slab, face], small: [slab, probe, face], folk: ["crew", "peeper", "peeper"] },
  { id: "ears", ramp: DUST, hills: hills("#d8d4cc", "#4a4a58"), high: 36, large: [ear, observatory, ear, ear], small: [antenna, panels, crates, antenna], folk: ["crew", "rabbit"] },
  { id: "garden", ramp: ramp("#2e3a38", "#6e8078", "#a8b8a8", "#e8f0dc"), hills: hills("#d0dcc8", "#40504c"), high: 24, glow: paint("#ff9ac0"), large: [streetlamp, dome("garden"), streetlamp], small: [cloche("#e0483c", "#ff8a7a"), chair, cloche("#f0b83c", "#ffe08a"), cloche("#c07ad0", "#e8b0f0"), streetlamp], folk: ["gardener", "rabbit", "gardener"] },
];
