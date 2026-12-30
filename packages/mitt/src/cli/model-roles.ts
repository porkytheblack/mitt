import { choicesFor, providersFor, type AbilityChoices } from "../models/media/lists.js";
import { readUserConfig, type Thinking } from "../project/config.js";
import { ABILITY_IDS, USUAL_TIERS, isMaking, type AbilityChanges, type AbilityId } from "../project/model-roles.js";
import { configView, updateUserConfig, type ConfigView } from "../project/user-config.js";
import { bold, dim, print, red } from "./terminal.js";

/** `mitt config tier …` and `mitt config ability …`: the models besides the main one. */

export const ROLES_HELP = `  mitt config tier <name> <provider/model> [thinking <level>] [about <what it is for>]
                               a model your agent may hand work to, by its price:
                               ${Object.keys(USUAL_TIERS).join(", ")}, or a name of your own; "none" takes it away
  mitt config ability <${ABILITY_IDS.join("|")}> [provider/model] [voice <voice>] [ask <yes|no>]
                               a model for what the main one can't do; without one,
                               those there are to choose from; "none" takes it away`;

export function printTiers({ tiers }: ConfigView): void {
  print(`  ${bold("Tiers")} ${dim(tiers.length ? "your agent hands work to the cheapest that will do (mitt config tier)" : "none: all work runs on the model above (mitt config tier)")}\n`);
  for (const { name, model, thinking, about, problem } of tiers) print(`    ${name.padEnd(11)} ${model}${thinking ? dim(` · thinking ${thinking}`) : ""}${about ? dim(` · ${about}`) : ""}${problem ? `\n${" ".repeat(16)}${red(problem)}` : ""}\n`);
}

export function printAbilities({ abilities }: ConfigView): void {
  print(`  ${bold("Abilities")} ${dim("for what the model above can't do itself (mitt config ability)")}\n`);
  for (const { id, what, model, voice, ask, problem } of abilities) {
    const more = [voice && `voice ${voice}`, ask && "asks you first"].filter(Boolean).join(", ");
    print(`    ${id.padEnd(14)} ${model ?? dim(`none: ${what}`)}${more ? dim(` · ${more}`) : ""}${problem ? `\n${" ".repeat(19)}${red(problem)}` : ""}\n`);
  }
}

/** What follows a model on the line: words that begin a setting, and what it is to be. */
function settingsIn(words: ReadonlyArray<string>, known: ReadonlyArray<string>, usage: string): Readonly<Record<string, string>> {
  const settings: Record<string, string> = {};
  for (let at = 0; at < words.length;) {
    const field = words[at++]!;
    if (!known.includes(field)) throw new Error(`Unknown setting ${JSON.stringify(field)}. ${usage}`);
    const until = words.findIndex((word, index) => index > at && known.includes(word));
    const value = words.slice(at, until < 0 ? undefined : until).join(" ");
    if (!value) throw new Error(`${field} takes a value. ${usage}`);
    settings[field] = value;
    at = until < 0 ? words.length : until;
  }
  return settings;
}

export async function tierCommand([name, model, ...rest]: ReadonlyArray<string>): Promise<number> {
  const usage = "mitt config tier <name> <provider/model|none> [thinking <level|default>] [about <what it is for|default>]";
  if (!name) {
    printTiers(await configView());
    return 0;
  }
  if (!model) throw new Error(usage);
  const { thinking, about } = settingsIn(rest, ["thinking", "about"], usage);
  const change = model === "none" ? null : { model, ...(thinking ? { thinking: thinking === "default" ? null : (thinking as Thinking) } : {}), ...(about ? { about: about === "default" ? null : about } : {}) };
  printTiers(await updateUserConfig({ tiers: { [name]: change } }));
  return 0;
}

const isAbility = (word: string): word is AbilityId => (ABILITY_IDS as ReadonlyArray<string>).includes(word);

export async function abilityCommand([id, model, ...rest]: ReadonlyArray<string>): Promise<number> {
  if (!id) {
    printAbilities(await configView());
    return 0;
  }
  if (!isAbility(id)) throw new Error(`Name an ability: ${ABILITY_IDS.join(", ")}.`);
  if (!model) {
    const config = await readUserConfig();
    for (const provider of providersFor(config, id)) printChoices(await choicesFor(config, id, provider));
    return 0;
  }
  const usage = `mitt config ability ${id} <provider/model|none>${id === "speech" ? " [voice <voice|default>]" : ""}${isMaking(id) ? " [ask <yes|no>]" : ""}`;
  const { voice, ask } = settingsIn(rest, [...(id === "speech" ? ["voice"] : []), ...(isMaking(id) ? ["ask"] : [])], usage);
  if (ask !== undefined && ask !== "yes" && ask !== "no") throw new Error(usage);
  const change: AbilityChanges[AbilityId] = model === "none" ? null : { model, ...(voice ? { voice: voice === "default" ? null : voice } : {}), ...(ask ? { ask: ask === "yes" } : {}) };
  printAbilities(await updateUserConfig({ abilities: { [id]: change } }));
  return 0;
}

function printChoices({ name, models, problem }: AbilityChoices): void {
  print(`\n${bold(name)}\n`);
  if (problem) print(dim(`  ${problem}\n`));
  for (const { id, about, voices } of models) print(`  ${id}${about ? dim(`  ${about}`) : ""}${voices ? dim(`\n    voices: ${voices.slice(0, 12).map((voice) => (voice.id === voice.name ? voice.id : `${voice.name} (${voice.id})`)).join(", ")}${voices.length > 12 ? ` and ${voices.length - 12} more` : ""}`) : ""}\n`);
}
