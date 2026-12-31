import { modelCatalogue, type ModelInfo, type ProviderModels } from "../models/catalogue.js";
import { formatCost, type SessionUsage } from "../models/cost.js";
import { thinkingLevels } from "../models/index.js";
import { PLANS } from "../models/plans.js";
import { CHATGPT, isProgram, providers } from "../models/providers.js";
import { Thinking, readUserConfig } from "../project/config.js";
import { configView, updateUserConfig, type ConfigView, type ProviderView } from "../project/user-config.js";
import { CHATGPT_HELP_TEXT, signInCommand, signOutCommand } from "./chatgpt.js";
import { ROLES_HELP, abilityCommand, printAbilities, printTiers, tierCommand } from "./model-roles.js";
import { bold, dim, green, print, red } from "./terminal.js";

export const CONFIG_HELP = `  mitt config               your config: the model, thinking, and which keys are set
  mitt config model <provider/model>
                               the model new sessions use
  mitt config thinking <auto|off|low|medium|high>
                               how much it thinks, where the model takes it
  mitt config language <code|default>
                               what Mitt speaks and writes to you in, such as it or pt-BR; by default this computer's
${ROLES_HELP}
${CHATGPT_HELP_TEXT}
  mitt config key <provider>
                               set a provider's key: typed hidden, or piped on stdin
  mitt config endpoint <provider> <url|default>
                               a provider's endpoint, such as MiMo's Token Plan gateway
  mitt config remove <provider>
                               forget a provider's key and endpoint
  mitt config auto [profile <cautious|balanced|relaxed>] [confidence <0.5–1>]
                      [max-risk <0–1|none>] [ask <kind>…|none] [reset]
                               what auto mode brings to you; "default" puts a setting back to the profile's
  mitt models [provider] [--refresh]
                               the models your providers offer: window, output, price`;

/** Tokens for people: 1M, 262k, 8,192. */
export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(tokens % 1_000_000 ? 1 : 0))}M`;
  if (tokens >= 10_000) return `${Math.round(tokens / 1_000)}k`;
  return tokens.toLocaleString("en-US");
}

/** One model's line: its window, output limit, price per million tokens and whether it thinks. */
export function modelLine(info: ModelInfo, current?: string): string {
  const marker = info.id === current ? green("●") : " ";
  const facts = [
    info.contextWindow ? `${formatTokens(info.contextWindow)} window` : undefined,
    info.maxOutput ? `${formatTokens(info.maxOutput)} out` : undefined,
    info.pricing ? `$${info.pricing.input}/$${info.pricing.output} per M${info.pricingSource === "openrouter" ? " (list)" : ""}` : undefined,
    info.thinking ? `thinks: ${thinkingLevels(info.provider, info).join(", ")}` : undefined,
    info.images ? "images" : undefined,
  ].filter(Boolean);
  return `${marker} ${info.model.padEnd(30)} ${dim(facts.join(" · "))}`;
}

export function printModels(lists: ReadonlyArray<ProviderModels>, current?: string): void {
  if (!lists.length) print(dim("No provider has a key yet: mitt config key <provider>.\n"));
  for (const list of lists) {
    const when = list.fetchedAt ? dim(` · listed ${new Date(list.fetchedAt).toLocaleString()}`) : "";
    print(`\n${bold(list.name)} ${dim(`(${list.provider})`)}${when}\n`);
    if (list.problem) print(red(`  ${list.problem}\n`));
    for (const model of list.models) print(`${modelLine(model, current)}\n`);
  }
  print(dim(`\nPrices marked (list) are OpenRouter's list prices; a plan such as MiMo's Token Plan bills differently.\n`));
}

/** What a session has spent, in a line. */
export function usageLine(usage: SessionUsage): string {
  const cost = usage.cost !== undefined ? formatCost(usage.cost) : undefined;
  const listed = usage.lines.some((line) => line.pricingSource === "openrouter") ? " at list price" : "";
  const unpriced = usage.unpriced.length ? `; no price for ${usage.unpriced.join(", ")}` : "";
  return `${formatTokens(usage.tokens)} tokens${cost ? ` · ${cost}${listed}` : ""}${unpriced}`;
}

function signInText({ state, help }: NonNullable<ProviderView["signIn"]>, accounts: ProviderView["accounts"] = []): string {
  if (state !== "ready") return dim(help ?? state);
  const active = accounts.find((account) => account.active);
  return green(`signed in${active ? ` as ${active.name}` : ""}`);
}

function printView(view: ConfigView): void {
  print(`${bold("Config")} ${dim(view.file)}\n`);
  print(`  model     ${view.model ?? dim("(not set)")}${view.chosen && view.chosen !== view.model ? dim(` → sessions use ${view.chosen}`) : ""}\n`);
  if (view.problem) print(red(`            ${view.problem}\n`));
  print(`  thinking  ${view.thinking}\n`);
  print(`  language  ${view.language.name}${view.language.set ? "" : dim(" (this computer's)")}\n`);
  print(`  kit       ${view.kit ?? dim("coding")}${dim(" (mitt kits)")}\n`);
  print(`  ${bold("Providers")}\n`);
  for (const provider of view.providers) {
    const key = provider.signIn ? signInText(provider.signIn, provider.accounts) : provider.keyField === null ? dim("no key needed") : provider.keySet ? green("key set") : dim("no key");
    const endpoint = provider.baseURL ? ` · ${provider.baseURL}` : "";
    print(`    ${provider.id.padEnd(11)} ${key}${dim(endpoint)}\n`);
  }
  printTiers(view);
  printAbilities(view);
  const { settings } = view.auto;
  print(`  ${bold("Auto mode")}  ${settings.profile}, ${Math.round(settings.confidence * 100)}% sure${settings.maxRisk < 1 ? `, risk up to ${Math.round(settings.maxRisk * 100)}%` : ""}${Object.keys(settings.ask).length ? `, always asks: ${Object.keys(settings.ask).join(", ")}` : ""} ${dim("(mitt config auto)")}\n`);
}

/** Auto mode's settings, and where each comes from. */
function printAuto(view: ConfigView): void {
  const { set, settings, profiles, kinds } = view.auto;
  const from = (field: keyof typeof set) => (set[field] === undefined ? dim(` (${settings.profile})`) : "");
  print(`${bold("Auto mode")}
`);
  print(`  profile     ${settings.profile}${set.profile === undefined ? dim(" (default)") : ""}  ${dim(profiles[settings.profile].summary)}
`);
  print(`  confidence  ${Math.round(settings.confidence * 100)}%${from("confidence")}  ${dim("how sure the reviewer must be before a call runs without you")}
`);
  print(`  max risk    ${settings.maxRisk >= 1 ? "no limit" : `${Math.round(settings.maxRisk * 100)}%`}${from("maxRisk")}  ${dim("the most risk a call may carry and still run without you")}
`);
  const asked = Object.keys(settings.ask);
  print(`  always ask  ${asked.length ? asked.join(", ") : dim("nothing beyond Mitt's floors")}${from("ask")}
`);
  print(dim(`  kinds: ${Object.keys(kinds).join(", ")}, or one in your own words ("database migrations")
`));
}

/** `mitt config auto …`: settings in pairs, applied together. */
async function autoCommand(args: ReadonlyArray<string>): Promise<number> {
  if (args.length === 0) {
    printAuto(await configView());
    return 0;
  }
  if (args[0] === "reset") {
    printAuto(await updateUserConfig({ auto: { profile: null, confidence: null, maxRisk: null, ask: null } }));
    return 0;
  }
  const change: Record<string, unknown> = {};
  const number = (value: string | undefined, field: string) => {
    const parsed = Number(value);
    if (value === undefined || !Number.isFinite(parsed)) throw new Error(`mitt config auto ${field} takes a number, or "default".`);
    // 80 and 0.8 both mean 80%.
    return parsed > 1 ? parsed / 100 : parsed;
  };
  for (let i = 0; i < args.length; i++) {
    const field = args[i];
    const value = args[i + 1];
    if (field === "profile") {
      if (value !== "default" && value !== "cautious" && value !== "balanced" && value !== "relaxed") throw new Error("mitt config auto profile <cautious|balanced|relaxed|default>");
      change.profile = value === "default" ? null : value;
      i++;
    } else if (field === "confidence") {
      change.confidence = value === "default" ? null : number(value, field);
      i++;
    } else if (field === "max-risk") {
      change.maxRisk = value === "default" ? null : value === "none" ? 1 : number(value, field);
      i++;
    } else if (field === "ask") {
      // The rest of the line is the list: one kind per word, or quoted for your own words.
      const kinds = args.slice(i + 1);
      if (kinds.length === 0) throw new Error('mitt config auto ask <kind>… | none | default; kinds in your own words go in quotes.');
      change.ask = kinds[0] === "default" ? null : kinds[0] === "none" ? [] : kinds;
      break;
    } else {
      throw new Error(`Unknown auto setting "${field}".\n${CONFIG_HELP}`);
    }
  }
  printAuto(await updateUserConfig({ auto: change }));
  return 0;
}

/** A secret typed at the terminal without showing it, or read from stdin when piped. */
async function readSecret(prompt: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of input) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8").trim();
  }
  print(prompt);
  input.setRawMode(true);
  input.resume();
  input.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let value = "";
    const done = (error?: Error) => {
      input.setRawMode(false);
      input.pause();
      input.off("data", onData);
      print("\n");
      if (error) reject(error);
      else resolve(value.trim());
    };
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n") return done();
        if (char === "\u0003") return done(new Error("cancelled"));
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else if (char >= " ") value += char;
      }
    };
    input.on("data", onData);
  });
}

/** Those with models that chat. */
const provider = (id: string | undefined): string => {
  if (!id || !providers[id]) throw new Error(`Name a provider: ${Object.keys(providers).join(", ")}.`);
  return id;
};

/** Any, the ones of pictures and sound among them. */
async function anyProvider(id: string | undefined): Promise<ProviderView> {
  const { providers: all } = await configView();
  const found = all.find((one) => one.id === id);
  if (!found) throw new Error(`Name a provider: ${all.map((one) => one.id).join(", ")}.`);
  return found;
}

/** Whether these words are of the one provider that somebody signs in to from here. */
function requireChatGpt(action: string, id: string | undefined): void {
  if (id && isProgram(id)) throw new Error(`You sign in to ${providers[id]!.name}, and out of it, with its own program: run \`${PLANS[id].login}\` in a terminal.`);
  if (id !== CHATGPT) throw new Error(`mitt config ${action} chatgpt [account]`);
}

/** `mitt config …`: changes ~/.config/mitt/config.json directly; no daemon needed. */
export async function configCommand(args: ReadonlyArray<string>): Promise<number> {
  const [action, first, second] = args;
  switch (action) {
    case undefined:
      printView(await configView());
      return 0;
    case "model": {
      if (!first) throw new Error("mitt config model <provider/model>; mitt models lists them.");
      const view = await updateUserConfig({ model: first });
      print(`new sessions use ${view.chosen ?? first}\n`);
      if (view.problem) print(red(`${view.problem}\n`));
      return 0;
    }
    case "language": {
      if (!first) throw new Error("mitt config language <code|default>, such as it or pt-BR.");
      const { language } = await updateUserConfig({ language: first === "default" ? null : first });
      print(`Mitt speaks ${language.name}${language.set ? "" : ", as this computer does"}\n`);
      return 0;
    }
    case "thinking": {
      const level = Thinking.safeParse(first);
      if (!level.success) throw new Error(`mitt config thinking <${Thinking.options.join("|")}>`);
      await updateUserConfig({ thinking: level.data });
      print(`thinking: ${level.data}\n`);
      return 0;
    }
    case "sign-in":
      requireChatGpt(action, first);
      return signInCommand(second);
    case "sign-out":
      requireChatGpt(action, first);
      return signOutCommand(second);
    case "key": {
      const { id, name, keyField: field } = await anyProvider(first);
      if (id === CHATGPT) throw new Error("ChatGPT takes no key: sign in with mitt config sign-in chatgpt. To use a key of yours, set up openai instead.");
      if (isProgram(id)) throw new Error(`${name} takes no key here: it is used as you are signed in to it. Run \`${PLANS[id].login}\` in a terminal to sign in.`);
      if (!field) throw new Error(`${name} needs no key.`);
      const key = await readSecret(`${name} ${field} (hidden): `);
      if (!key) throw new Error("No key given; nothing changed.");
      await updateUserConfig({ provider: { id, [field]: key } });
      print(`${name} key set\n`);
      return 0;
    }
    case "endpoint": {
      const { id, name, defaultBaseURL } = await anyProvider(first);
      if (!second) throw new Error("mitt config endpoint <provider> <url|default>");
      if (isProgram(id)) throw new Error(`${name} has no endpoint to set: it is the program on this computer.`);
      await updateUserConfig({ provider: { id, baseURL: second === "default" ? null : second } });
      print(`${name}: ${second === "default" ? `the default endpoint (${defaultBaseURL || "none"})` : second}\n`);
      return 0;
    }
    case "tier":
    case "tiers":
      return tierCommand(args.slice(1));
    case "ability":
    case "abilities":
      return abilityCommand(args.slice(1));
    case "auto":
      return autoCommand(args.slice(1));
    case "remove": {
      const { id, name } = await anyProvider(first);
      if (id === CHATGPT) throw new Error("ChatGPT has no key or endpoint to forget. To sign out: mitt config sign-out chatgpt.");
      await updateUserConfig({ provider: { id, remove: true } });
      print(`${name} removed from your config\n`);
      return 0;
    }
    default:
      process.stderr.write(`Unknown config command "${action}".\n${CONFIG_HELP}\n`);
      return 2;
  }
}

/** `mitt models [provider] [--refresh]`. */
export async function modelsCommand(args: ReadonlyArray<string>, refresh: boolean): Promise<number> {
  const config = await readUserConfig();
  const lists = await modelCatalogue(config, { refresh, ...(args[0] ? { provider: provider(args[0]) } : {}) });
  printModels(lists, (await configView()).chosen);
  return 0;
}
