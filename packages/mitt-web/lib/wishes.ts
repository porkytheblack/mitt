import { WHATS, type Expectation, type Look, type What } from "./results";

// What to hand back, as the person writes it down: kinds of file by their
// endings ("glb, stl"), data by its fields ("title, price: number"), and what
// isn't a file by what is there: a live site, a repository. And as the daemon
// takes it: patterns for names, and a JSON Schema.

export interface Wish {
  readonly key: string;
  /** What was picked: its tile. */
  readonly look: Look;
  readonly name: string;
  readonly about: string;
  /** A file's endings, or data's fields (or a whole JSON Schema). */
  readonly detail: string;
  /** For what is somewhere: what must be there. */
  readonly what?: What | undefined;
  /** What it was asked for as before, for what the form doesn't show. */
  readonly was?: Expectation;
}

export interface Pick {
  readonly look: Look;
  readonly name: string;
  readonly endings: ReadonlyArray<string>;
  readonly what?: What;
}

/** The kinds of thing to ask for, by what they are called. */
export const PICKS: ReadonlyArray<Pick> = [
  { look: "model", name: "model", endings: ["glb", "stl", "obj"] },
  { look: "image", name: "picture", endings: ["png", "jpg", "webp", "svg"] },
  { look: "writing", name: "document", endings: ["md", "pdf", "docx"] },
  { look: "table", name: "table", endings: ["csv", "xlsx"] },
  { look: "data", name: "data", endings: [] },
  { look: "file", name: "file", endings: [] },
  { look: "site", name: "site", endings: [], what: "site" },
  { look: "repository", name: "repository", endings: [], what: "repository" },
  { look: "pull", name: "pull request", endings: [], what: "pull-request" },
];

/** Looks of what isn't a file but is somewhere. */
const SOMEWHERE: ReadonlySet<Look> = new Set(["site", "repository", "pull", "somewhere"]);
export const isSomewhere = ({ look }: { readonly look: Look }): boolean => SOMEWHERE.has(look);

const words = (list: string): string[] => list.split(",").map((word) => word.trim()).filter(Boolean);

/** A pick as a new wish, under a name no other one has. */
export function wishFor({ look, name, endings, what }: Pick, others: ReadonlyArray<Wish>): Wish {
  const taken = new Set(others.map((wish) => wish.name));
  let free = name;
  for (let count = 2; taken.has(free); count++) free = `${name} ${count}`;
  return { key: crypto.randomUUID(), look, name: free, about: "", detail: endings.join(", "), what };
}

// ── Kinds of file ────────────────────────────────────────────────────────────

/** `glb` and `.glb` are any file that ends so; anything longer is a name or a pattern already. */
const patternOf = (word: string): string => (/^\.?\w+$/.test(word) ? `*.${word.replace(/^\./, "")}` : word);
const endingOf = (pattern: string): string => /^\*\.(\w+)$/.exec(pattern)?.[1] ?? pattern;

// ── Fields ───────────────────────────────────────────────────────────────────

const TYPES: Readonly<Record<string, string>> = {
  text: "string", string: "string", number: "number", integer: "integer", boolean: "boolean", "yes or no": "boolean", list: "array", array: "array", object: "object",
};
const TYPE_NAMES: Readonly<Record<string, string>> = { string: "text", number: "number", integer: "integer", boolean: "yes or no", array: "list", object: "object" };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Throws, in words for the person, when it can't be read. */
function schemaOf(detail: string): Record<string, unknown> | undefined {
  const text = detail.trim();
  if (!text) return undefined;
  if (text.startsWith("{")) {
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch (error) {
      throw new Error(`isn't a JSON Schema yet: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const fields = words(text).map((word) => {
    const [name = "", type] = word.split(":").map((part) => part.trim());
    if (type && !TYPES[type]) throw new Error(`has a field that is “${type}”. A field is ${Object.values(TYPE_NAMES).join(", ")}.`);
    return [name, type ? { type: TYPES[type] } : {}] as const;
  });
  return { type: "object", properties: Object.fromEntries(fields), required: fields.map(([name]) => name) };
}

/** The fields a schema of ours was written as; another's comes back as the JSON it is. */
function detailOf(schema: Readonly<Record<string, unknown>>): string {
  const { type, properties, required, ...rest } = schema;
  const names = isRecord(properties) ? Object.keys(properties) : [];
  const simple = (value: unknown) => isRecord(value) && Object.keys(value).every((key) => key === "type") && (value.type === undefined || TYPE_NAMES[String(value.type)] !== undefined);
  const ours = type === "object" && names.length > 0 && Object.keys(rest).length === 0 && Array.isArray(required) && required.length === names.length && isRecord(properties) && Object.values(properties).every(simple);
  if (!ours) return JSON.stringify(schema);
  return names
    .map((name) => {
      const of = (properties[name] as { type?: string }).type;
      return of ? `${name}: ${TYPE_NAMES[of]}` : name;
    })
    .join(", ");
}

// ── Back and forth ───────────────────────────────────────────────────────────

export function wishOf(was: Expectation): Wish {
  if (was.kind === "place") {
    const look = was.what ? WHATS[was.what]?.look : undefined;
    return { key: was.name, look: look && SOMEWHERE.has(look) ? look : "somewhere", name: was.name, about: was.description ?? "", detail: "", what: was.what, was };
  }
  const endings = (was.match ?? []).map(endingOf);
  const look = was.kind === "json" ? "data" : (PICKS.find((pick) => pick.endings.some((ending) => endings.includes(ending)))?.look ?? "file");
  return { key: was.name, look, name: was.name, about: was.description ?? "", detail: was.kind === "json" ? (was.schema ? detailOf(was.schema) : "") : endings.join(", "), was };
}

/** What the daemon is asked for. Throws, in words for the person, when a wish can't be read. */
export function expectationsOf(wishes: ReadonlyArray<Wish>): Expectation[] {
  const names = new Set<string>();
  return wishes.map(({ look, name: written, about, detail, what, was }) => {
    const name = written.trim();
    if (!name) throw new Error("Give each of them a name.");
    if (names.has(name)) throw new Error(`Two of them are called “${name}”.`);
    names.add(name);
    const kept = { ...(was?.required === undefined ? {} : { required: was.required }), ...(was?.atLeast === undefined ? {} : { atLeast: was.atLeast }) };
    const base = { name, ...kept, ...(about.trim() ? { description: about.trim() } : {}) };
    if (SOMEWHERE.has(look)) return { ...base, kind: "place", ...(what ? { what } : {}) };
    if (look !== "data") {
      const match = words(detail).map(patternOf);
      return { ...base, kind: "file", ...(match.length ? { match } : {}) };
    }
    try {
      const schema = schemaOf(detail);
      return { ...base, kind: "json", ...(schema ? { schema } : {}) };
    } catch (error) {
      throw new Error(`“${name}” ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}
