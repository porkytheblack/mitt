import { isDeepStrictEqual } from "node:util";

/*
 * JSON Schema, for the values a thread is asked for: whoever asks describes
 * the shape, and what comes back is held to it before it is kept. What is
 * wrong is said in words an agent can act on, with where it is.
 *
 * Everything that says what a value may be is checked (drafts 7 to 2020-12).
 * `format` and the like only describe, as the specification has it. The few
 * keywords this doesn't know how to check are refused as the value is asked
 * for, rather than passed over.
 */

export type JsonObject = Readonly<Record<string, unknown>>;
/** A schema: an object of keywords, or `true` (anything) or `false` (nothing). */
export type JsonSchema = JsonObject | boolean;

const TYPES = ["string", "number", "integer", "boolean", "object", "array", "null"] as const;
type Type = (typeof TYPES)[number];

/** Keywords that would change what passes, which this doesn't check. */
const UNKNOWN = ["unevaluatedProperties", "unevaluatedItems", "$dynamicRef", "$recursiveRef"];
/** Keywords that hold one schema, a list of them, or one for each name. */
const ONE = ["additionalProperties", "propertyNames", "additionalItems", "contains", "not", "if", "then", "else"];
const LIST = ["prefixItems", "allOf", "anyOf", "oneOf"];
const BY_NAME = ["properties", "patternProperties", "dependentSchemas", "$defs", "definitions"];
const COUNTS = ["minProperties", "maxProperties", "minItems", "maxItems", "minContains", "maxContains", "minLength", "maxLength"];
const NUMBERS = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"];

/** How deep one schema may lead into others for one value, before it is one that goes around in circles. */
const MAX_DEPTH = 200;
/** How many problems are told at once: enough to put right in one go. */
const MAX_PROBLEMS = 10;

const isObject = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
const isSchema = (value: unknown): value is JsonSchema => typeof value === "boolean" || isObject(value);
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const quoted = (value: unknown): string => {
  const text = JSON.stringify(value) ?? "nothing";
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
};

// ── Is it a schema ───────────────────────────────────────────────────────────

/** Why this can't be used as a schema, or undefined when it can. */
export function schemaProblem(schema: unknown): string | undefined {
  try {
    checkSchema(schema, schema, "the schema");
    // One that leads back to itself shows on some value, whatever that value is.
    for (const value of [null, true, 0, "", [], {}]) problemsOf(value, schema as JsonSchema);
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
}

function checkSchema(schema: unknown, root: unknown, at: string): void {
  if (!isSchema(schema)) throw new Error(`${at} must be an object of keywords`);
  if (typeof schema === "boolean") return;
  const wrong = (keyword: string, what: string) => new Error(`${at}: "${keyword}" ${what}`);
  for (const keyword of UNKNOWN) if (Object.hasOwn(schema, keyword)) throw wrong(keyword, "can't be checked here: say it another way");

  const { type, required, pattern, items, $ref } = schema;
  if (type !== undefined && !(Array.isArray(type) ? type : [type]).every((one) => TYPES.includes(one as Type))) throw wrong("type", `must be one of ${TYPES.join(", ")}`);
  if (required !== undefined && !isStrings(required)) throw wrong("required", "must be a list of names");
  if (schema.enum !== undefined && !Array.isArray(schema.enum)) throw wrong("enum", "must be a list of values");
  if (pattern !== undefined) regexp(pattern, (what) => wrong("pattern", what));
  for (const name of Object.keys((isObject(schema.patternProperties) && schema.patternProperties) || {})) regexp(name, (what) => wrong("patternProperties", what));
  for (const keyword of COUNTS) {
    const count = schema[keyword];
    if (count !== undefined && !(typeof count === "number" && Number.isInteger(count) && count >= 0)) throw wrong(keyword, "must be a whole number");
  }
  for (const keyword of NUMBERS) if (schema[keyword] !== undefined && typeof schema[keyword] !== "number") throw wrong(keyword, "must be a number");
  if (typeof schema.multipleOf === "number" && schema.multipleOf <= 0) throw wrong("multipleOf", "must be above 0");
  if ($ref !== undefined) follow($ref, root, (what) => wrong("$ref", what));

  for (const keyword of ONE) if (schema[keyword] !== undefined) checkSchema(schema[keyword], root, `${at}, ${keyword}`);
  for (const keyword of LIST) if (schema[keyword] !== undefined) checkList(schema[keyword], keyword);
  for (const keyword of BY_NAME) if (schema[keyword] !== undefined) checkByName(schema[keyword], keyword);
  if (items !== undefined) {
    if (Array.isArray(items)) checkList(items, "items");
    else checkSchema(items, root, `${at}, items`);
  }
  if (schema.dependentRequired !== undefined && !(isObject(schema.dependentRequired) && Object.values(schema.dependentRequired).every(isStrings))) {
    throw wrong("dependentRequired", "must give a list of names for each name");
  }
  if (schema.dependencies !== undefined) {
    if (!isObject(schema.dependencies)) throw wrong("dependencies", "must be an object");
    for (const [name, needs] of Object.entries(schema.dependencies)) if (!isStrings(needs)) checkSchema(needs, root, `${at}, dependencies.${name}`);
  }

  function checkList(list: unknown, keyword: string): void {
    if (!Array.isArray(list) || list.length === 0) throw wrong(keyword, "must be a list of schemas");
    list.forEach((item, index) => checkSchema(item, root, `${at}, ${keyword}[${index}]`));
  }
  function checkByName(schemas: unknown, keyword: string): void {
    if (!isObject(schemas)) throw wrong(keyword, "must be an object of schemas");
    for (const [name, one] of Object.entries(schemas)) checkSchema(one, root, `${at}, ${keyword}.${name}`);
  }
}

function regexp(source: unknown, wrong: (what: string) => Error): RegExp {
  if (typeof source !== "string") throw wrong("must be a regular expression");
  // Unicode's stricter reading first: it refuses escapes many patterns have without need.
  for (const flags of ["u", ""]) {
    try {
      return new RegExp(source, flags);
    } catch {
      // Not in this reading.
    }
  }
  throw wrong(`isn't a regular expression: ${source}`);
}

/** The schema a `$ref` stands for: another part of the same one, `#/$defs/part`. */
function follow(ref: unknown, root: unknown, wrong: (what: string) => Error): JsonSchema {
  if (typeof ref !== "string" || !/^#(\/|$)/.test(ref)) throw wrong(`can only name a part of the same schema, such as "#/$defs/part"`);
  let found: unknown = root;
  for (const step of ref.split("/").slice(1)) {
    const key = decodeURIComponent(step).replace(/~1/g, "/").replace(/~0/g, "~");
    found = (isObject(found) || Array.isArray(found)) && Object.hasOwn(found, key) ? (found as Record<string, unknown>)[key] : undefined;
  }
  if (!isSchema(found)) throw wrong(`names ${ref}, which isn't there`);
  return found;
}

// ── Does a value meet it ─────────────────────────────────────────────────────

/** What is wrong with a value, each problem with where it is, the first few. None when the value meets the schema. */
export function problemsOf(value: unknown, schema: JsonSchema): string[] {
  const problems = [...new Set(check(value, schema, { root: schema, at: "", depth: 0 }))];
  const shown = problems.slice(0, MAX_PROBLEMS);
  return problems.length > shown.length ? [...shown, `and ${problems.length - shown.length} more`] : shown;
}

interface Place {
  readonly root: JsonSchema;
  /** Where the value is in the whole: `parts[2].name`, or nothing for the whole itself. */
  readonly at: string;
  readonly depth: number;
}

function check(value: unknown, schema: JsonSchema, place: Place): string[] {
  const { at, root, depth } = place;
  const where = at || "the value";
  if (schema === true) return [];
  if (schema === false) return [`${where} isn't allowed`];
  if (depth > MAX_DEPTH) throw new Error("The schema refers to itself without end.");

  const deeper = { root, at, depth: depth + 1 };
  const same = (other: unknown) => check(value, other as JsonSchema, deeper);
  const problems: string[] = [];
  const { type } = schema;
  if (type !== undefined) {
    const types = (Array.isArray(type) ? type : [type]) as Type[];
    // Of the wrong kind, nothing else said about it helps.
    if (!types.some((one) => isOf(value, one))) return [`${where} must be ${types.map(named).join(" or ")}, not ${isObject(value) || Array.isArray(value) ? named(kindOf(value)) : quoted(value)}`];
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((one) => isDeepStrictEqual(one, value))) problems.push(`${where} must be one of ${schema.enum.map(quoted).join(", ")}, not ${quoted(value)}`);
  if (Object.hasOwn(schema, "const") && !isDeepStrictEqual(schema.const, value)) problems.push(`${where} must be ${quoted(schema.const)}, not ${quoted(value)}`);

  if (typeof value === "string") problems.push(...checkText(value, schema, where));
  if (typeof value === "number") problems.push(...checkNumber(value, schema, where));
  if (Array.isArray(value)) problems.push(...checkArray(value, schema, place));
  else if (isObject(value)) problems.push(...checkObject(value, schema, place));

  if (schema.$ref !== undefined) problems.push(...same(follow(schema.$ref, root, (what) => new Error(`"$ref" ${what}`))));
  for (const one of (schema.allOf as JsonSchema[] | undefined) ?? []) problems.push(...same(one));
  problems.push(...checkAny((schema.anyOf as JsonSchema[] | undefined)?.map(same), where));
  const oneOf = (schema.oneOf as JsonSchema[] | undefined)?.map(same);
  const fitting = oneOf?.filter((found) => found.length === 0).length ?? 0;
  if (fitting > 1) problems.push(`${where} must fit one of its ${oneOf!.length} forms, and it fits ${fitting}`);
  else problems.push(...checkAny(oneOf, where));
  if (schema.not !== undefined && same(schema.not).length === 0) problems.push(`${where} must not be what "not" describes`);
  if (schema.if !== undefined) {
    const next = same(schema.if).length === 0 ? schema.then : schema.else;
    if (next !== undefined) problems.push(...same(next));
  }
  return problems;
}

/** Of several forms one has to fit. When none does, the nearest says what is missing. */
function checkAny(forms: ReadonlyArray<string[]> | undefined, where: string): string[] {
  if (!forms || forms.some((problems) => problems.length === 0)) return [];
  const nearest = [...forms].sort((a, b) => a.length - b.length)[0]!;
  return forms.length === 1 ? nearest : [`${where} fits none of its ${forms.length} forms; for the nearest, ${nearest.join("; ")}`];
}

function checkText(value: string, schema: JsonObject, where: string): string[] {
  const { minLength, maxLength, pattern } = schema as { minLength?: number; maxLength?: number; pattern?: string };
  const length = [...value].length;
  return [
    ...(minLength !== undefined && length < minLength ? [minLength === 1 ? `${where} must not be empty` : `${where} must have at least ${minLength} characters`] : []),
    ...(maxLength !== undefined && length > maxLength ? [`${where} must have at most ${maxLength} characters, not ${length}`] : []),
    ...(pattern !== undefined && !regexp(pattern, (what) => new Error(what)).test(value) ? [`${where} must match ${pattern}`] : []),
  ];
}

function checkNumber(value: number, schema: JsonObject, where: string): string[] {
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf } = schema as Record<string, number | undefined>;
  const parts = multipleOf === undefined ? 0 : value / multipleOf;
  return [
    ...(minimum !== undefined && value < minimum ? [`${where} must be at least ${minimum}, not ${value}`] : []),
    ...(maximum !== undefined && value > maximum ? [`${where} must be at most ${maximum}, not ${value}`] : []),
    ...(exclusiveMinimum !== undefined && value <= exclusiveMinimum ? [`${where} must be above ${exclusiveMinimum}, not ${value}`] : []),
    ...(exclusiveMaximum !== undefined && value >= exclusiveMaximum ? [`${where} must be below ${exclusiveMaximum}, not ${value}`] : []),
    // 0.3 is three times 0.1, whatever its binary digits say.
    ...(Math.abs(parts - Math.round(parts)) > 1e-9 ? [`${where} must be a multiple of ${multipleOf}`] : []),
  ];
}

function checkArray(value: ReadonlyArray<unknown>, schema: JsonObject, { root, at, depth }: Place): string[] {
  const where = at || "the value";
  const { minItems, maxItems, minContains = 1, maxContains } = schema as Record<string, number | undefined>;
  const item = (one: unknown, index: number, by: unknown) => check(one, by as JsonSchema, { root, at: `${at}[${index}]`, depth: depth + 1 });
  // A list of schemas goes by position: `prefixItems`, or `items` as it was before 2020.
  const placed = (schema.prefixItems ?? (Array.isArray(schema.items) ? schema.items : undefined)) as JsonSchema[] | undefined;
  const rest = Array.isArray(schema.items) ? schema.additionalItems : schema.items;
  const problems = [
    ...(minItems !== undefined && value.length < minItems ? [`${where} must have at least ${minItems} ${minItems === 1 ? "item" : "items"}, not ${value.length}`] : []),
    ...(maxItems !== undefined && value.length > maxItems ? [`${where} must have at most ${maxItems} ${maxItems === 1 ? "item" : "items"}, not ${value.length}`] : []),
    ...(schema.uniqueItems === true && new Set(value.map(inOrder)).size < value.length ? [`${where} must not hold the same item twice`] : []),
    ...value.flatMap((one, index) => {
      const by = placed && index < placed.length ? placed[index] : rest;
      return by === undefined ? [] : item(one, index, by);
    }),
  ];
  if (schema.contains !== undefined) {
    const found = value.filter((one, index) => item(one, index, schema.contains).length === 0).length;
    if (found < minContains || (maxContains !== undefined && found > maxContains)) problems.push(`${where} must hold ${maxContains === undefined ? "at least " : ""}${minContains} of what "contains" describes, not ${found}`);
  }
  return problems;
}

function checkObject(value: JsonObject, schema: JsonObject, { root, at, depth }: Place): string[] {
  const where = at || "the value";
  const inside = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? (at ? `${at}.${name}` : name) : `${at}[${JSON.stringify(name)}]`);
  const field = (name: string, by: unknown) => check(value[name], by as JsonSchema, { root, at: inside(name), depth: depth + 1 });
  const properties = (schema.properties ?? {}) as JsonObject;
  const patterns = Object.entries((schema.patternProperties ?? {}) as JsonObject).map(([source, by]) => [regexp(source, (what) => new Error(what)), by] as const);
  const { minProperties, maxProperties } = schema as Record<string, number | undefined>;
  const names = Object.keys(value);
  const missing = (needed: unknown) => ((needed as string[] | undefined) ?? []).filter((name) => !Object.hasOwn(value, name)).map((name) => `${inside(name)} is missing`);

  const problems = [
    ...missing(schema.required),
    ...(minProperties !== undefined && names.length < minProperties ? [`${where} must have at least ${minProperties} fields, not ${names.length}`] : []),
    ...(maxProperties !== undefined && names.length > maxProperties ? [`${where} must have at most ${maxProperties} fields, not ${names.length}`] : []),
  ];
  for (const name of names) {
    const own = Object.hasOwn(properties, name);
    const matching = patterns.filter(([pattern]) => pattern.test(name));
    if (own) problems.push(...field(name, properties[name]));
    for (const [, by] of matching) problems.push(...field(name, by));
    if (!own && matching.length === 0 && schema.additionalProperties !== undefined) {
      const known = Object.keys(properties);
      if (schema.additionalProperties === false) problems.push(`${inside(name)} isn't one of its fields${known.length ? ` (${known.slice(0, 20).join(", ")})` : ""}`);
      else problems.push(...field(name, schema.additionalProperties));
    }
    if (schema.propertyNames !== undefined) problems.push(...check(name, schema.propertyNames as JsonSchema, { root, at: `the name ${JSON.stringify(name)}`, depth: depth + 1 }));
  }
  const depending = { ...(schema.dependentRequired as JsonObject | undefined), ...(schema.dependentSchemas as JsonObject | undefined), ...(schema.dependencies as JsonObject | undefined) };
  for (const [name, needs] of Object.entries(depending)) {
    if (!Object.hasOwn(value, name)) continue;
    problems.push(...(isStrings(needs) ? missing(needs) : check(value, needs as JsonSchema, { root, at, depth: depth + 1 })));
  }
  return problems;
}

/** A value as text that is the same for equal values, whatever order their fields are in. */
const inOrder = (value: unknown): string =>
  JSON.stringify(value, (_key, one: unknown) => (isObject(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1))) : one));

// ── Words ────────────────────────────────────────────────────────────────────

function kindOf(value: unknown): Type {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value as Type;
}

function isOf(value: unknown, type: Type): boolean {
  return type === "integer" ? Number.isInteger(value) : kindOf(value) === type;
}

function named(type: Type): string {
  if (type === "null") return "null";
  if (type === "integer") return "a whole number";
  if (type === "boolean") return "true or false";
  if (type === "array") return "a list";
  return type === "object" ? "an object" : type === "string" ? "text" : `a ${type}`;
}
