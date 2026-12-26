import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fitsGlob } from "../src/plugins/outputs/glob.js";
import { problemsOf, schemaProblem, type JsonSchema } from "../src/plugins/outputs/schema.js";

const fine = (value: unknown, schema: JsonSchema) => assert.deepEqual(problemsOf(value, schema), [], JSON.stringify(schema));
const wrong = (value: unknown, schema: JsonSchema, ...problems: string[]) => assert.deepEqual(problemsOf(value, schema), problems);

describe("a value held to a schema", () => {
  test("is told what is wrong and where, all at once", () => {
    const schema = {
      type: "object",
      required: ["name", "triangles"],
      additionalProperties: false,
      properties: {
        name: { type: "string", minLength: 1 },
        triangles: { type: "integer", maximum: 50_000 },
        parts: { type: "array", minItems: 1, items: { type: "object", required: ["name"], properties: { name: { type: "string" }, material: { enum: ["wood", "metal"] } } } },
      },
    };
    fine({ name: "lamp", triangles: 1204, parts: [{ name: "base", material: "wood" }] }, schema);
    wrong(
      { name: "", triangles: 80_000, parts: [{ material: "gold" }, { name: 7 }], colour: "red" },
      schema,
      "name must not be empty",
      "triangles must be at most 50000, not 80000",
      "parts[0].name is missing",
      'parts[0].material must be one of "wood", "metal", not "gold"',
      "parts[1].name must be text, not 7",
      "colour isn't one of its fields (name, triangles, parts)",
    );
    wrong([], schema, "the value must be an object, not a list");
    wrong({ parts: [] }, schema, "name is missing", "triangles is missing", "parts must have at least 1 item, not 0");
  });

  test("kinds", () => {
    fine(null, { type: "null" });
    fine(1, { type: ["string", "number"] });
    fine(2.0, { type: "integer" });
    wrong(2.5, { type: "integer" }, "the value must be a whole number, not 2.5");
    wrong("1", { type: ["number", "null"] }, 'the value must be a number or null, not "1"');
    wrong(true, false, "the value isn't allowed");
    fine({ anything: true }, true);
  });

  test("text and numbers", () => {
    fine("🪑", { maxLength: 1 });
    wrong("lamp", { pattern: "^[A-Z]" }, "the value must match ^[A-Z]");
    wrong("abc", { maxLength: 2 }, "the value must have at most 2 characters, not 3");
    wrong(0, { exclusiveMinimum: 0 }, "the value must be above 0, not 0");
    wrong(5, { exclusiveMaximum: 5 }, "the value must be below 5, not 5");
    fine(0.3, { multipleOf: 0.1 });
    wrong(7, { multipleOf: 2 }, "the value must be a multiple of 2");
    fine({ b: 1, a: [2] }, { const: { a: [2], b: 1 } });
  });

  test("lists", () => {
    const pair = { prefixItems: [{ type: "string" }, { type: "number" }], items: false };
    fine(["a", 1], pair);
    wrong(["a", "b", "c"], pair, '[1] must be a number, not "b"', "[2] isn't allowed");
    // As it was written before 2020.
    wrong(["a", 1, 2], { items: [{ type: "string" }], additionalItems: { maximum: 1 } }, "[2] must be at most 1, not 2");
    wrong([{ a: 1, b: 2 }, { b: 2, a: 1 }], { uniqueItems: true }, "the value must not hold the same item twice");
    wrong([1, 2], { contains: { type: "string" } }, 'the value must hold at least 1 of what "contains" describes, not 0');
    fine([1, 2], { contains: { type: "string" }, minContains: 0 });
  });

  test("fields by pattern, and those that need others", () => {
    const schema = { patternProperties: { "^x-": { type: "string" } }, additionalProperties: { type: "number" }, propertyNames: { maxLength: 5 }, dependentRequired: { width: ["height"] } };
    fine({ "x-a": "a", b: 2 }, schema);
    wrong({ "x-a": 1, b: "2" }, schema, '["x-a"] must be text, not 1', 'b must be a number, not "2"');
    wrong({ width: 2 }, schema, "height is missing");
    wrong({ longer: 1 }, schema, 'the name "longer" must have at most 5 characters, not 6');
    // A field called like something every object has is only there when it is.
    wrong({}, { required: ["constructor"] }, "constructor is missing");
    wrong(JSON.parse('{ "__proto__": 1 }'), { properties: {}, additionalProperties: false }, "__proto__ isn't one of its fields");
  });

  test("one form or another", () => {
    const shape = { oneOf: [{ properties: { kind: { const: "circle" }, radius: { type: "number" } }, required: ["kind", "radius"] }, { properties: { kind: { const: "square" } }, required: ["kind", "side"] }] };
    fine({ kind: "circle", radius: 2 }, shape);
    wrong({ kind: "circle" }, shape, "the value fits none of its 2 forms; for the nearest, radius is missing");
    wrong(5, { oneOf: [{ type: "number" }, { minimum: 1 }] }, "the value must fit one of its 2 forms, and it fits 2");
    wrong("a", { allOf: [{ minLength: 2 }, { pattern: "b" }] }, "the value must have at least 2 characters", "the value must match b");
    wrong(3, { not: { type: "number" } }, 'the value must not be what "not" describes');
    const conditional = { if: { properties: { unit: { const: "cm" } } }, then: { properties: { size: { maximum: 100 } } }, else: { properties: { size: { maximum: 1 } } } };
    fine({ unit: "cm", size: 90 }, conditional);
    wrong({ unit: "m", size: 90 }, conditional, "size must be at most 1, not 90");
  });

  test("parts that are named once and used where they are needed, also inside themselves", () => {
    const tree = { $ref: "#/$defs/node", $defs: { node: { type: "object", required: ["name"], properties: { name: { type: "string" }, children: { type: "array", items: { $ref: "#/$defs/node" } } } } } };
    assert.equal(schemaProblem(tree), undefined);
    fine({ name: "a", children: [{ name: "b", children: [{ name: "c" }] }] }, tree);
    wrong({ name: "a", children: [{ name: "b", children: [{}] }] }, tree, "children[0].children[0].name is missing");
  });

  test("says the first few problems and how many there are", () => {
    const problems = problemsOf(Array.from({ length: 25 }, () => "a"), { items: { type: "number" } });
    assert.equal(problems.length, 11);
    assert.equal(problems.at(-1), "and 15 more");
  });
});

test("a schema that can't be used is refused with what is wrong in it", () => {
  const refused = (schema: unknown, why: RegExp) => assert.match(schemaProblem(schema) ?? "", why);
  refused("text", /the schema must be an object of keywords/);
  refused({ type: "sting" }, /the schema: "type" must be one of string,/);
  refused({ properties: { size: { type: "object", required: "width" } } }, /the schema, properties\.size: "required" must be a list of names/);
  refused({ items: [{}, { pattern: "(" }] }, /the schema, items\[1\]: "pattern" isn't a regular expression/);
  refused({ anyOf: [] }, /"anyOf" must be a list of schemas/);
  refused({ unevaluatedProperties: false }, /"unevaluatedProperties" can't be checked here/);
  refused({ $ref: "#/$defs/gone" }, /names #\/\$defs\/gone, which isn't there/);
  refused({ $defs: { a: { $ref: "#/$defs/b" }, b: { $ref: "#/$defs/a" } }, $ref: "#/$defs/a" }, /refers to itself without end/);
  refused({ minItems: -1 }, /"minItems" must be a whole number/);
  assert.equal(schemaProblem({ $schema: "https://json-schema.org/draft/2020-12/schema", title: "Stats", format: "anything", type: "object" }), undefined);
});

test("a pattern is about the last part of a name, unless it names folders", () => {
  const fits = (name: string, ...globs: string[]) => globs.map((glob) => fitsGlob(name, glob));
  assert.deepEqual(fits("renders/front.png", "*.png", "*.PNG", "front.*", "*", "renders/*.png", "**/*.png", "**", "./renders/front.png", "*.{jpg,png}", "fron?.png"), Array(10).fill(true));
  assert.deepEqual(fits("renders/front.png", "*.jpg", "other/*.png", "*/*/*.png", "renders", "f?.png", "front.pn", "*.{jpg,gif}"), Array(7).fill(false));
  // What means something in a regular expression means itself.
  assert.deepEqual(fits("a+b(1).png", "a+b(1).png", "a+b*", "a.b(1).png"), [true, true, false]);
  assert.deepEqual(fits("a/b/c/d.txt", "a/**/d.txt", "a/*/d.txt", "**/c/*"), [true, false, true]);
  assert.deepEqual(fits("odd{name", "odd{name", "odd{*"), [true, true]);
});
