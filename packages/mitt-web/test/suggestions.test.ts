import assert from "node:assert/strict";
import { test } from "node:test";
import { actionIn, slashSuggestions, type PageAction } from "../lib/suggestions";
import type { SlashCommand } from "../lib/types";

const action = (name: string, quiet?: true): PageAction => ({ name, about: "", icon: "box", run: () => undefined, ...(quiet ? { quiet } : {}) });
const command = (name: string, kind: SlashCommand["kind"] = "command"): SlashCommand => ({ name, kind, description: "" });

const ACTIONS = [action("new"), action("plan"), action("kit"), action("model"), action("theme", true)];
const COMMANDS = [command("tidy"), command("docs:model"), command("make-a-kit", "skill"), command("planning", "skill")];
const names = (query: string, commands = COMMANDS) => slashSuggestions(query, commands, ACTIONS).map(({ name }) => name);

test("what was typed whole comes before a longer name that has it inside", () => {
  assert.deepEqual(names("kit"), ["kit", "make-a-kit"]);
  assert.deepEqual(names("plan"), ["plan", "planning"]);
  assert.deepEqual(names("model"), ["model", "docs:model"]);
});

test("where names fit alike, the person's own come before the page's", () => {
  assert.deepEqual(names(""), ["docs:model", "tidy", "make-a-kit", "planning", "new", "plan", "kit", "model"]);
  assert.deepEqual(names("m"), ["make-a-kit", "model", "docs:model"]);
  assert.deepEqual(names("plan", [command("plan")]), ["plan"], "a command of the same name takes its place");
});

test("nothing is offered for what no name has, nor what is only in the palette", () => {
  assert.deepEqual([names("zebra"), names("theme")], [[], []]);
});

test("a message that is only a name does what the page has by it", () => {
  assert.equal(actionIn(" /kit ", ACTIONS)?.name, "kit");
  assert.equal(actionIn("/theme", ACTIONS)?.name, "theme", "also what is only in the palette");
  assert.deepEqual([actionIn("/kit now", ACTIONS), actionIn("kit", ACTIONS), actionIn("/zebra", ACTIONS)], [undefined, undefined, undefined]);
});
