import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { MittConfig } from "./config.js";

/*
 * The language Mitt writes and speaks to the person in, unless they use
 * another one: the one they set, else this computer's.
 */

/** Those that whatever carries a call can hear, by their codes. */
const PLAIN = "af am ar as az be bg bn bs ca ceb cs cy da de el en es et fa fi fil fr ga gl gu ha he hi hr hu hy id is it ja ka kk km kn ko ku ky lo lt lv mi mk ml mn mr ms mt my ne nl no pa pl ps pt ro ru sd sk sl so sr sv sw ta te tg th tr uk ur uz vi wo zh zu".split(" ");
/** Where it matters which one of a kind. */
const KINDS = ["en-US", "en-GB", "en-AU", "en-IN", "en-NG", "en-SG", "pt-BR", "pt-PT", "zh-Hans", "zh-Hant"];

export const LANGUAGES: ReadonlyArray<string> = [...PLAIN, ...KINDS].sort();
const KNOWN: ReadonlySet<string> = new Set(LANGUAGES);
/** The two Norwegians are written as one. */
const SAME: Readonly<Record<string, string>> = { nb: "no", nn: "no" };

/** `it` of `it-IT`. */
export const plainOf = (tag: string): string => tag.split("-")[0]!;

/** The language Mitt knows that a tag such as `it-IT`, `pt_BR.UTF-8` or `zh-CN` stands for. Undefined when there is none. */
export function knownLanguage(tag: string): string | undefined {
  let locale: Intl.Locale;
  try {
    locale = new Intl.Locale(tag.trim().replace(/[.@].*$/, "").replaceAll("_", "-"));
  } catch {
    return undefined;
  }
  const plain = SAME[locale.language] ?? locale.language;
  // Chinese goes by how it is written, which its country tells.
  const kind = plain === "zh" ? (locale.script || locale.region ? locale.maximize().script : undefined) : locale.region;
  return [`${plain}-${kind}`, plain].find((name) => KNOWN.has(name));
}

const NAMES = new Intl.DisplayNames(["en"], { type: "language" });
/** "Italian", "Brazilian Portuguese". */
export const nameOfLanguage = (tag: string): string => NAMES.of(tag) ?? tag;

export const LanguageTag = z.string().trim().refine((tag) => knownLanguage(tag) !== undefined, { error: ({ input }) => `Mitt doesn't know the language "${String(input)}". Name one by its code, such as it or pt-BR.` });

const run = promisify(execFile);

/** What the Mac's settings list under preferred languages. A program started by another has no other way to know. */
async function ofTheMac(): Promise<string[]> {
  if (process.platform !== "darwin") return [];
  const { stdout } = await run("/usr/bin/defaults", ["read", "-g", "AppleLanguages"], { timeout: 2_000 }).catch(() => ({ stdout: "" }));
  return stdout.match(/[A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*/g) ?? [];
}

const ofTheTerminal = ({ LC_ALL, LC_MESSAGES, LANG }: NodeJS.ProcessEnv): string[] => [LC_ALL, LC_MESSAGES, LANG].filter((tag) => tag !== undefined && !/^(C|POSIX)\b/.test(tag)) as string[];

/** The languages of this computer, the first one first. There is always one. */
export async function languagesHere(): Promise<string[]> {
  const tags = [...(await ofTheMac())];
  if (!tags.length) tags.push(...ofTheTerminal(process.env), Intl.DateTimeFormat().resolvedOptions().locale);
  const known = tags.map(knownLanguage).filter((tag) => tag !== undefined);
  return known.length ? [...new Set(known)] : ["en"];
}

export interface Language {
  /** One of `LANGUAGES`. */
  readonly tag: string;
  readonly name: string;
  /** Others this computer has, which its person is likely to speak too. */
  readonly others: ReadonlyArray<string>;
}

/** What Mitt goes by: the language the person set, else this computer's. */
export async function languageOf({ language }: Pick<MittConfig, "language">, here: () => Promise<string[]> = languagesHere): Promise<Language> {
  const its = await here();
  const tag = (language && knownLanguage(language)) || its[0]!;
  return { tag, name: nameOfLanguage(tag), others: its.filter((other) => plainOf(other) !== plainOf(tag)) };
}

export interface LanguageView extends Language {
  /** The one the person set. Without it, it is this computer's. */
  readonly set?: string;
  /** This computer's first one. */
  readonly here: string;
  /** Those that can be set. */
  readonly known: ReadonlyArray<string>;
}

export async function languageView(config: Pick<MittConfig, "language">): Promise<LanguageView> {
  const here = await languagesHere();
  const set = config.language && knownLanguage(config.language);
  return { ...(await languageOf(config, async () => here)), ...(set ? { set } : {}), here: here[0]!, known: LANGUAGES };
}
