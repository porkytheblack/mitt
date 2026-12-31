import { clamp, hash, mix, paint, paints, wrap, type Field, type Paint } from "../field";
import { letters } from "../letters";
import { kindAt } from "../pieces";
import { SKILLS, type Skill } from "./robots";

// What is on the screens of somebody who writes programs. A trick is written
// down once, in no language at all, and said in whichever the project is in;
// so what is typed is what the robot does next.

export type Tongue = "ts" | "py" | "rs" | "lua" | "lisp" | "basic";
export const TONGUES: ReadonlyArray<Tongue> = ["ts", "py", "rs", "lisp", "lua", "basic"];
export interface Look {
  readonly back: Paint;
  readonly bar: Paint;
  readonly gutter: Paint;
  readonly text: Paint;
  readonly word: Paint;
  readonly call: Paint;
  readonly number: Paint;
  readonly string: Paint;
  readonly remark: Paint;
  readonly accent: Paint;
}
const look = (...hexes: string[]): Look => {
  const [back, bar, gutter, text, word, call, number, string, remark, accent] = paints(...hexes) as [Paint, Paint, Paint, Paint, Paint, Paint, Paint, Paint, Paint, Paint];
  return { back, bar, gutter, text, word, call, number, string, remark, accent };
};
export const THEMES: ReadonlyArray<Look> = [
  look("#1c2036", "#141828", "#454e78", "#d8def4", "#ff7ab8", "#7ad0ff", "#ffb86c", "#a8e88c", "#6470a0", "#8c7cff"),
  look("#102830", "#0a1c22", "#3a6068", "#d4e8e4", "#ffcc5c", "#5ce0c8", "#ff8a78", "#c4e878", "#548088", "#2cc0a8"),
  look("#2a1c2c", "#1c121e", "#6a4c6c", "#f4e0ec", "#ff9a5c", "#ffd86c", "#c89cff", "#8ce4b0", "#8c6c90", "#f0608c"),
  look("#fbf4e4", "#ece0c8", "#b8a888", "#4a4458", "#c03c78", "#2c78b8", "#c8641c", "#4c8c34", "#a89c84", "#e08a2c"),
  look("#0c140c", "#060c06", "#2c5c30", "#98f0a0", "#d8ffb0", "#50f070", "#f0f080", "#80e0d0", "#3c8044", "#40d060"),
];
/** How wide a letter is with what is after it, and how high a row. */
export const LETTER = 4;
export const ROW = 7;

type Piece = readonly [text: string, ink: keyof Look];
export type Line = { readonly text: string; readonly pieces: ReadonlyArray<Piece> };

const WORDS = new Set("EXPORT FUNCTION CONST LET FOR WHILE IF OF IN RETURN DEF SELF RANGE PUB FN MUT DO END THEN LOCAL DEFUN DOTIMES DOLIST WHEN SUB NEXT TO WEND NOT ASSERT EACH ENDIF".split(" "));
/** Which ink each part of it is written in. */
function read(text: string): Line {
  const pieces: Piece[] = [];
  const parts = text.match(/\/\/.*$|#.*$|;;.*$|'[^']*'|[A-Z_]+|\d+(\.\d+)?|\s+|./g) ?? [];
  parts.forEach((part, index) => {
    const ink: keyof Look = /^(\/\/|#|;;)/.test(part) ? "remark" : part.startsWith("'") && part.length > 1 ? "string" : /^\d/.test(part) ? "number" : WORDS.has(part) ? "word" : /^[A-Z_]+$/.test(part) && (parts[index + 1] === "(" || parts[index - 1] === "." || parts[index - 1] === ":" || parts[index - 1] === "(") ? "call" : "text";
    pieces.push([part, ink]);
  });
  return { text, pieces };
}

const [REMARK, OPEN]: readonly [Record<Tongue, string>, Record<Tongue, readonly [string, string]>] = [
  { ts: "// ", py: "# ", rs: "// ", lua: "// ", lisp: ";; ", basic: "// " },
  { ts: [" {", "}"], py: [":", ""], rs: [" {", "}"], lua: [" DO", "END"], lisp: ["", ")"], basic: ["", ""] },
];
/** One trick, written down in this language. */
export function written(skill: Skill, tongue: Tongue): Line[] {
  const name = skill.id.toUpperCase();
  const lines: string[] = [];
  const [open, shut] = OPEN[tongue];
  const heads: Record<Tongue, string> = { ts: `EXPORT FUNCTION ${name}() {`, py: `DEF ${name}(SELF):`, rs: `PUB FN ${name}(&MUT SELF) {`, lua: `FUNCTION ROBOT:${name}()`, lisp: `(DEFUN ${name} ()`, basic: `SUB ${name}` };
  lines.push(heads[tongue]);
  /** How the last thing that was opened is shut again. */
  let inner: string | undefined;
  const close = () => {
    if (inner) lines.push(`  ${inner}`);
    inner = undefined;
  };
  for (const row of skill.code) {
    const deep = row.startsWith(" ");
    if (!deep) close();
    const text = row.trim().toUpperCase();
    const pad = deep ? "    " : "  ";
    const [first = "", ...others] = text.split(" ");
    const rest = others.join(" ");
    if (text.startsWith("//")) lines.push(pad + REMARK[tongue] + text.slice(3));
    else if (first === "LOOP") {
      lines.push(pad + { ts: `FOR (LET I = 0; I < ${rest}; I++) {`, py: `FOR I IN RANGE(${rest}):`, rs: `FOR I IN 0..${rest} {`, lua: `FOR I = 1, ${rest} DO`, lisp: `(DOTIMES (I ${rest})`, basic: `FOR I = 1 TO ${rest}` }[tongue]);
      inner = tongue === "basic" ? "NEXT I" : shut;
    } else if (first === "FOR") {
      const [one, , many] = others;
      lines.push(pad + { ts: `FOR (CONST ${one} OF ${many}) {`, py: `FOR ${one} IN ${many}:`, rs: `FOR ${one} IN &${many} {`, lua: `FOR ${one} IN EACH(${many}) DO`, lisp: `(DOLIST (${one} ${many})`, basic: `FOR EACH ${one} IN ${many}` }[tongue]);
      inner = tongue === "basic" ? `NEXT ${one}` : shut;
    } else if (first === "IF" || first === "WHILE") {
      lines.push(pad + { ts: `${first} (${rest}) {`, py: `${first} ${rest}:`, rs: `${first} ${rest} {`, lua: `${first} ${rest}${first === "IF" ? " THEN" : open}`, lisp: `(${first === "IF" ? "WHEN" : first} (${rest.replace(/[()]/g, "")})`, basic: `${first} ${rest}${first === "IF" ? " THEN" : ""}` }[tongue]);
      inner = tongue === "basic" ? (first === "IF" ? "ENDIF" : "WEND") : shut;
    } else {
      const call = /^([A-Z.]+)\((.*)\)$/.exec(text);
      const own = call?.[1]?.includes(".") ? (tongue === "py" || tongue === "rs" ? "SELF." : "") : "";
      lines.push(pad + (tongue === "lisp" ? (call ? `(${call[1]!.replace(".", "-")}${call[2] ? ` ${call[2]}` : ""})` : `(${text})`) : tongue === "basic" ? (call ? `${call[1]!.replace(".", " ")} ${call[2]}`.trimEnd() : text) : own + text + { ts: ";", rs: ";", py: "", lua: "" }[tongue]));
    }
  }
  close();
  if (tongue === "basic") lines.push("END SUB");
  else if (shut) lines.push(shut);
  lines.push("");
  return lines.map(read);
}

/** What a robot is to learn before it goes out: six things, and never the same six. */
const LEARNS = 6;
export interface Project {
  readonly number: number;
  readonly name: string;
  readonly tongue: Tongue;
  readonly look: Look;
  readonly skills: ReadonlyArray<Skill>;
}
const NAMES = ["BOLT", "PIP", "OTTO", "GIZMO", "NUT", "WIDGET", "BEEP", "RUSTY", "COG", "DOT", "TWIG", "MOXIE", "FUSE", "BISCUIT", "PIXEL", "SPUD"];
export function projectOf(number: number, seed: number): Project {
  // The tricks are gone through as kinds are elsewhere: all of them, before one is there again.
  return {
    number,
    name: NAMES[kindAt(number, NAMES.length, seed + 21)]!,
    tongue: TONGUES[kindAt(number, TONGUES.length, seed + 22)]!,
    look: THEMES[kindAt(number, THEMES.length, seed + 23)]!,
    skills: Array.from({ length: LEARNS }, (_, index) => SKILLS[kindAt(number * LEARNS + index, SKILLS.length, seed + 24)]!),
  };
}
const ENDS: Readonly<Record<Tongue, string>> = { ts: "TS", py: "PY", rs: "RS", lua: "LUA", lisp: "LISP", basic: "BAS" };
export const fileOf = ({ name, tongue }: Project): string => `${name}.${ENDS[tongue]}`;

/** What is above everything else, before there is anything else. */
const HOPES = ["SMALL, KEEN, KNOWS NOTHING", "WILL BE DONE BY LUNCH", "THIS TIME WITH TESTS", "DO NOT FEED AFTER TEN", "EVERYTHING IS NEW TO IT", "HAS ITS OWN IDEAS ALREADY", "RIGHT HAND: SEE LEFT HAND", "VERSION ONE. AGAIN."] as const;
export function opening({ number, name, tongue }: Project, seed: number): Line[] {
  return [name, HOPES[kindAt(number, HOPES.length, seed + 27)]!, ""].map((text) => read(text && REMARK[tongue] + text));
}
/** What is typed by whoever lies down on the keys. */
const MIAOW = "JJJJJJJJKKKK;;;;;;;;LLLL";
export const miaow = (tongue: Tongue, long: number): Line => read(REMARK[tongue] + MIAOW.slice(0, long));

// ── The large screen ──────────────────────────────────────────────────────

export interface Sheet {
  readonly lines: ReadonlyArray<Line>;
  /** How many letters of the last one are there. */
  readonly typed: number;
  /** Which row has something wrong in it. */
  readonly wrong: number;
  /** Letters that were eaten, as row * 100 + column. */
  readonly eaten: ReadonlySet<number>;
  /** How far down one has come, in rows: it glides. */
  readonly scroll: number;
}
const WHITE = paint("#ffffff");
const [RED, GREEN, GOLD] = paints("#f0506a", "#5ad07c", "#ffc84a") as [Paint, Paint, Paint];

/** The first row of code is so far down, and its first letter so far in. */
export const INTO = { x: 19, y: 13 } as const;
export const rowsIn = (high: number): number => Math.floor((high - INTO.y - 8) / ROW);

export function editor(field: Field, sheet: Sheet, project: Project, t: number, blinks: boolean): void {
  const { width, height } = field;
  const { look: ink } = project;
  field.fill(ink.back);
  const rows = rowsIn(height);
  const first = Math.floor(sheet.scroll);
  const slide = Math.round((sheet.scroll - first) * ROW);
  const map = width - 17;
  for (let row = 0; row <= rows; row++) {
    const index = first + row;
    const line = sheet.lines[index];
    if (!line) break;
    const y = INTO.y + row * ROW - slide;
    const last = index === sheet.lines.length - 1;
    if (last) field.rect(0, y - 1, map, ROW, mix(ink.back, ink.text, 0.08));
    letters(field, String(index + 1).padStart(3, " "), 3, y, last ? ink.text : ink.gutter);
    let column = 0;
    const until = last ? sheet.typed : 999;
    for (const [text, kind] of line.pieces) {
      for (let one = 0; one < text.length; one++) {
        const at = column + one;
        if (at >= until || INTO.x + at * LETTER > map - 4) break;
        if (text[one] !== " " && !sheet.eaten.has(index * 100 + at)) letters(field, text[one]!, INTO.x + at * LETTER, y, ink[kind]);
      }
      column += text.length;
    }
    if (index === sheet.wrong) {
      for (let x = INTO.x + (line.text.length - line.text.trimStart().length) * LETTER; x < INTO.x + line.text.length * LETTER; x++) field.put(x, y + 5 + ((x >> 1) & 1), RED);
      field.disc(1 + 1, y + 2, 1.4, RED);
    }
    if (last && (blinks || wrap(t, 1) < 0.55)) field.rect(INTO.x + Math.min(until, line.text.length) * LETTER, y - 1, 2, ROW, ink.accent);
  }
  // All of it, very small.
  field.rect(map, 9, 17, height - 16, mix(ink.back, ink.bar, 0.6));
  const from = Math.max(0, sheet.lines.length - (height - 22) / 2);
  for (let index = Math.floor(from); index < sheet.lines.length; index++) {
    const { text, pieces } = sheet.lines[index]!;
    const y = 11 + (index - Math.floor(from)) * 2;
    const pad = text.length - text.trimStart().length;
    const long = (index === sheet.lines.length - 1 ? Math.min(sheet.typed, text.length) : text.length) - pad;
    if (long > 0) field.rect(map + 2 + pad / 3, y, Math.max(1, Math.min(13 - pad / 3, long / 3)), 1, index === sheet.wrong ? RED : mix(ink.back, ink[pieces.find(([part]) => part.trim())?.[1] ?? "text"], 0.75));
  }
  const seen = 11 + (first - Math.floor(from)) * 2;
  for (let y = Math.max(9, seen); y < Math.min(height - 8, seen + rows * 2); y++) for (let x = map; x < width; x++) field.tint(x, y, WHITE, 0.08);
  // Which files are open, and what goes for all of them.
  field.rect(0, 0, width, 9, ink.bar);
  let x = 0;
  for (const [index, name] of [fileOf(project), "README", "TODO"].entries()) {
    const wide = name.length * LETTER + 9;
    if (x + wide > width - 4) break;
    if (!index) {
      field.rect(x, 0, wide, 9, ink.back);
      field.rect(x, 0, wide, 1, ink.accent);
    }
    letters(field, name, x + 4, 2, index ? ink.gutter : ink.text);
    x += wide + 1;
  }
  field.rect(0, height - 7, width, 7, sheet.wrong >= 0 ? RED : ink.accent);
  letters(field, sheet.wrong >= 0 ? "1 BUG" : "MAIN", 3, height - 6, WHITE);
  const where = `LN ${sheet.lines.length}, COL ${1 + Math.min(sheet.typed, sheet.lines[sheet.lines.length - 1]?.text.length ?? 0)}`;
  letters(field, where, width - where.length * LETTER - 3, height - 6, WHITE);
}

// ── The small one ─────────────────────────────────────────────────────────

export type Test = "none" | "runs" | "red" | "green";
export interface Knot {
  /** On which of the lines, and whether another one comes back into it. */
  readonly lane: number;
  readonly back: boolean;
  readonly since: number;
}
export interface Asked {
  readonly number: number;
  /** How far down one has read, whether the pointer is on the button, and since when it was pressed. */
  readonly read: number;
  readonly near: boolean;
  readonly done: number;
}
const LANES = paints("#8c7cff", "#5ad0c0", "#ff8a9c", "#ffc84a") as [Paint, Paint, Paint, Paint];

export function results(field: Field, project: Project, tests: ReadonlyArray<Test>, knots: ReadonlyArray<Knot>, t: number, late: number): void {
  const { width, height } = field;
  const [back, bar, soft, text] = paints("#181a26", "#242838", "#5c6484", "#e4e8f4") as [Paint, Paint, Paint, Paint];
  field.fill(back);
  field.rect(0, 0, width, 9, bar);
  letters(field, project.name, 3, 2, text);
  const green = tests.filter((test) => test === "green").length;
  const count = `${green}/${tests.length}`;
  letters(field, count, width - count.length * LETTER - 2, 2, tests.includes("red") ? RED : green === tests.length ? GREEN : soft);
  // So much of it is done.
  field.rect(0, 9, width, 2, bar);
  field.rect(0, 9, Math.round((width * green) / tests.length), 2, tests.includes("red") ? RED : GREEN);
  const graph = 21;
  // On a low one there are only those it is about.
  const fit = Math.max(1, Math.min(tests.length, Math.floor((height - 14 - graph) / 7)));
  const pitch = Math.min(9, Math.floor((height - 14 - graph) / fit));
  const first = clamp(tests.findIndex((test) => test !== "green") - fit + 2, 0, tests.length - fit);
  tests.forEach((test, index) => {
    if (index < first || index >= first + fit) return;
    const y = 14 + (index - first) * pitch;
    if (test === "red" && wrap(t, 0.8) < 0.5) field.rect(0, y - 2, width, pitch, paint("#4a1c30"));
    if (test === "green") field.art(["....#", "...##", "#.##.", "###..", ".#..."], 4, y, { "#": GREEN });
    else if (test === "red") field.art(["#...#", ".#.#.", "..#..", ".#.#.", "#...#"], 4, y, { "#": RED });
    else if (test === "runs") for (let dot = 0; dot < 6; dot++) field.put(6 + Math.cos(dot * 1.047 + t * 7) * 2.6, y + 2 + Math.sin(dot * 1.047 + t * 7) * 2.6, dot < 3 ? GOLD : soft);
    else field.ring(6, y + 2, 1.6, soft);
    letters(field, project.skills[index]!.id.toUpperCase(), 14, y, test === "green" ? text : test === "red" ? RED : test === "runs" ? GOLD : soft);
    if (test === "green") {
      const time = `${3 + Math.floor(hash(index, project.number) * 90)}MS`;
      if (width > 84) letters(field, time, width - time.length * LETTER - 3, y, soft);
    }
  });
  // How it all came to be: every knot is something that was changed.
  const top = height - graph;
  field.rect(0, top - 1, width, graph + 1, bar);
  const step = 11;
  const many = Math.ceil(width / step) + 1;
  const shown = knots.slice(-many);
  const slide = (1 - clamp(late / 0.5)) * step;
  shown.forEach((knot, index) => {
    const x = width - 8 - (shown.length - 1 - index) * step + slide;
    const y = top + 4 + knot.lane * 6;
    const was = shown[index - 1];
    for (let lane = 0; lane < 3; lane++) if (lane === 0 || lane === knot.lane || (was && was.lane === lane)) field.rect(x - step, top + 4 + lane * 6, step, 1, mix(bar, LANES[lane]!, lane ? 0.9 : 0.8));
    if (was && was.lane !== knot.lane) field.line(x - step, top + 4 + was.lane * 6, x, y, LANES[Math.max(was.lane, knot.lane)]!);
    field.disc(x, y, knot.back ? 2.6 : 1.8, LANES[knot.lane]!);
    if (knot.back) field.disc(x, y, 1, back);
    if (index === shown.length - 1 && late < 0.9) field.ring(x, y, 3 + late * 7, mix(LANES[knot.lane]!, bar, late));
  });
}

/** Somebody else has something to add, and asks. */
export function asked(field: Field, { number, read, near, done }: Asked, t: number): void {
  const { width, height } = field;
  const [back, soft, text] = paints("#f8f8fc", "#a4a8bc", "#34384c") as [Paint, Paint, Paint];
  field.fill(back);
  const rows = 26;
  for (let row = 0; row < rows; row++) {
    const y = 12 + row * 6 - read * (rows * 6 - height + 30);
    if (y < 8 || y > height - 14) continue;
    const kind = hash(row, number);
    const [tone, ink] = kind > 0.62 ? [paint("#d4f4dc"), paint("#3c9c5c")] : kind < 0.24 ? [paint("#fcdce0"), paint("#d04c5c")] : [back, soft];
    field.rect(0, y - 1, width, 6, tone);
    letters(field, kind > 0.62 ? "+" : kind < 0.24 ? "-" : " ", 2, y, ink);
    let x = 10 + Math.floor(hash(row, number + 3) * 3) * 6;
    for (let word = 0; word < 5; word++) {
      const long = 5 + Math.floor(hash(row * 7 + word, number) * 16);
      if (x + long > width - 8) break;
      field.rect(x, y + 1, long, 2, mix(ink, tone, 0.2));
      x += long + 3;
    }
  }
  field.rect(0, 0, width, 10, paint("#e4e6f0"));
  letters(field, `ASK ${100 + (number % 890)}`, 3, 2, text);
  // A face with it, so that one knows who.
  const skin = paints("#f4c8a0", "#c88c60", "#8c5c40", "#ffdcc0")[number % 4]!;
  field.disc(width - 8, 5, 3.4, paints("#e0607a", "#5a9cf0", "#f0b040", "#6cc07c", "#a080e8")[number % 5]!);
  field.rect(width - 10, 4, 5, 4, skin);
  field.rect(width - 9, 5, 1, 1, text);
  field.rect(width - 7, 5, 1, 1, text);
  field.rect(0, height - 14, width, 14, paint("#e4e6f0"));
  const merged = done >= 0;
  const [bx, wide] = [width / 2 - 22, 44];
  const face = merged ? paint("#8c5ce0") : near ? paint("#48c070") : paint("#38a85c");
  field.rect(bx, height - 12 + (merged && done < 0.15 ? 1 : 0), wide, 10, face);
  field.rect(bx + 1, height - 12, wide - 2, 1, mix(face, WHITE, 0.4));
  letters(field, merged ? "MERGED" : "MERGE", width / 2 - (merged ? 12 : 10), height - 10, WHITE);
  if (merged) for (let bit = 0; bit < 18; bit++) field.rect(width / 2 + (hash(bit, 1) - 0.5) * 100 * Math.min(1, done * 1.6), height - 14 - Math.sin(Math.min(1, done * 0.9) * Math.PI) * (16 + hash(bit, 2) * 44), 2, 2, LANES[bit % 4]!);
  void t;
}

/** The pointer, as large as it is small. */
export const pointer = (field: Field, x: number, y: number): void => field.art(["K....", "KK...", "KWK..", "KWWK.", "KWWWK", "KWWKK", "KKWK.", "..KK."], Math.round(x), Math.round(y), { K: paint("#1c1c28"), W: WHITE });
