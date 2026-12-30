import { InvalidRequestError } from "mitt-daemon";
import { REDACTED, namesCredential } from "./redact.js";

/*
 * A server's command line or address can hold a key: `--api-key sk-…`,
 * `-e TOKEN=…`, `--config {"apiKey":"…"}`, `-u ada:…`, `?token=…`, a password
 * before the host, or a path no one could guess. So can a hook's command.
 * Clients are shown them with those parts masked. They may send a server back
 * that way when the person changes something else, and the masked parts stay as
 * they were.
 */

/** Says what to put where a secret stands. */
type Hide = (secret: string) => string;

const ADDRESS = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/is;

/** The flag whose value comes after it: `--api-key`, `-H`. One that switches something off (`--no-auth`) takes none. */
const FLAG = /^--?(?!no-)\w[\w-]*$/;
/** A flag with its value: `--token=…`, or right after it as curl has it, `-uada:…`. */
const FLAG_VALUE = /^(--?\w[\w-]*=|-[HuU](?=[^-=][^=:/]*:))(.+)$/s;
/** One that takes a header, or a login as curl does: also the last of several short ones, `-sSu`. */
const PAIR_FLAG = /^(?:-[a-zA-Z]*[HuU]|(?:--?)?(?:headers?|(?:proxy-)?user))$/;
/** `X-Team: …`, `ada:…`, and not an address. */
const PAIR = /^([^\s:/]+\s*:(?!\/\/)\s*)(.+)$/s;
/** `TOKEN=…`, or a header: `Authorization: …`. */
const NAMED = /^(([\w.-]+)(?:=|:\s+))(.+)$/s;
/** A field of JSON: `"apiKey": "…"`. */
const FIELD = /("([\w.-]+)"\s*:\s*")((?:\\.|[^"\\])+)/gs;
/** One word of a shell line, with what is quoted in it whole. */
const WORD = /(?:"(?:\\.|[^"\\])*"|'[^']*'|\\.|[^\s"'\\;|&()])+/gs;
const QUOTED = /^(?:"(?:\\.|[^"\\])+"|'[^']+')$/s;

/** Long, and letters and digits mixed: a key or an id rather than a word. */
const looksRandom = (text: string): boolean =>
  text.length >= 20 && /^[\w-]+(?:=|%3D){0,2}$/i.test(text) && text.replace(/\D/g, "").length >= 4 && text.replace(/[^a-z]/gi, "").length >= 4;

function hideInUrl(url: string, hide: Hide): string {
  const match = ADDRESS.exec(url);
  if (!match) return url;
  const [, scheme, authority, path, query = "", rest = ""] = match as unknown as [string, string, string, string, string?, string?];
  const at = authority.lastIndexOf("@");
  const [user, ...password] = authority.slice(0, Math.max(at, 0)).split(":");
  const login = at < 0 ? "" : password.length ? `${user}:${hide(password.join(":"))}@` : `${hide(user!)}@`;
  return [
    scheme,
    login,
    authority.slice(at + 1),
    path.split("/").map((part) => (looksRandom(part) ? hide(part) : part)).join("/"),
    query.replace(/([?&][^=&]*=)([^&]+)/g, (whole, name: string, value: string) => (namesCredential(name) || looksRandom(value) ? `${name}${hide(value)}` : whole)),
    rest,
  ].join("");
}

/** A word without the quotes around all of it. */
const unquoted = (word: string): string => (QUOTED.test(word) ? word.slice(1, -1) : word);
const wordsOf = (line: string): string[] => (line.match(WORD) ?? []).map(unquoted);

/** A secret, in the quotes it may have. */
const hideWhole = (value: string, hide: Hide): string => value.replace(unquoted(value), (secret) => hide(secret));

/*
 * A command line comes apart in steps, each of less text than the one before:
 * its words, a flag or a name and its value, the words in that value's quotes.
 * A project's files are someone else's, so no text may keep this busy.
 */

function hideInArgs(args: ReadonlyArray<string>, hide: Hide): string[] {
  return args.map((arg, index) => {
    const before = args[index - 1] ?? "";
    if (FLAG.test(before) && !arg.startsWith("-")) return hideNamed(before, arg, hide);
    const [, flag, value] = FLAG_VALUE.exec(arg) ?? [];
    return flag && value ? `${flag}${hideNamed(flag.replace("=", ""), value, hide)}` : hideInText(arg, hide);
  });
}

/** A line for a shell, each word as an argument: `export TOKEN=… && curl -H "Authorization: …"`. */
function hideInLine(line: string, hide: Hide): string {
  const words = wordsOf(line);
  const hidden = hideInArgs(words, hide);
  let at = 0;
  return line.replace(WORD, (word) => {
    const index = at++;
    return word.replace(words[index]!, () => hidden[index]!);
  });
}

/** The value of a flag, or of a field of JSON. */
function hideNamed(name: string, value: string, hide: Hide): string {
  if (namesCredential(name)) return hideWhole(value, hide);
  // No header's value is shown, whatever the header is called.
  const inside = unquoted(value);
  const [, start, secret] = (PAIR_FLAG.test(name) && PAIR.exec(inside)) || [];
  return secret ? value.replace(inside, () => `${start}${hide(secret)}`) : hideInText(value, hide);
}

function hideInText(text: string, hide: Hide): string {
  const [, start, name, value] = NAMED.exec(text) ?? [];
  if (!name || !value) return hideInValue(text, hide);
  return `${start}${namesCredential(name) ? hideWhole(value, hide) : hideInValue(value, hide)}`;
}

/** A value on its own: a key, JSON, an address, or several words as a shell reads them. */
function hideInValue(text: string, hide: Hide): string {
  if (looksRandom(text)) return hide(text);
  if (/^\s*[{[][\s{[]*"/.test(text)) return text.replace(FIELD, (_, before: string, field: string, inside: string) => `${before}${hideNamed(field, inside, hide)}`);
  const words = /[\s"']/.test(text) ? wordsOf(text) : [text];
  return words.length === 1 && words[0] === text ? hideInUrl(text, hide) : hideInLine(text, hide);
}

const mask: Hide = () => REDACTED;

export const maskedArgs = (args: ReadonlyArray<string>): string[] => hideInArgs(args, mask);
export const maskedUrl = (url: string): string => hideInUrl(url, mask);
/** A whole command line in one piece: a hook's command, or a server's when more than the program was written there. */
export const maskedLine = (line: string): string => hideInLine(line, mask);

/** Kinds of credentials that can be told by how they begin. */
const KNOWN_KEY = /\b(?:gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|sk-[\w-]{16,}|[rs]k_(?:live|test)_\w{10,}|whsec_\w{10,}|xox[abeprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|npm_\w{30,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,})|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const LOGIN_IN_ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@:]*:[^\s/@]+@/i;
const ASSIGNED = /([A-Za-z_][\w-]*)["']?\s*[=:]\s*["']?([^\s"',;]+)/g;
/** Letters and digits mixed, as a word seldom has them, and no version. */
const looksSet = (value: string): boolean => /^(?=.*\d)(?=.*[a-z])[\w+/=.~-]{8,}$/i.test(value) && !/^v?\d+(?:\.\d+)+/.test(value);

/**
 * Whether a text that somebody else is to read holds a credential, by its
 * looks: a known kind of key, an address with a password, or a value under a
 * credential's name. `name` is what the text itself goes by. An id or a
 * commit's hash is none.
 */
export function holdsSecret(text: string, name = ""): boolean {
  if (KNOWN_KEY.test(text) || LOGIN_IN_ADDRESS.test(text)) return true;
  if (namesCredential(name) && (looksSet(text.trim()) || text.split(/[\s,;]+/).some(looksRandom))) return true;
  return [...text.matchAll(ASSIGNED)].some(([, called, value]) => namesCredential(called!) && looksSet(value!));
}

/** Whether what an address says after its path opens something: a token, or a signature. */
export function opensSomething(address: string): boolean {
  const { searchParams, hash } = new URL(address);
  const named = [...searchParams, ...new URLSearchParams(hash.replace(/^#/, ""))];
  return named.some(([name, value]) => value !== "" && (namesCredential(name) || /^sig$|signature$/i.test(name)));
}

/** The secrets in how a server starts: what the masks stand for. */
export function secretsIn(where: { readonly command?: string; readonly args?: ReadonlyArray<string>; readonly url?: string }): string[] {
  const secrets: string[] = [];
  const collect: Hide = (secret) => {
    secrets.push(secret);
    return REDACTED;
  };
  hideInLine(where.command ?? "", collect);
  hideInArgs(where.args ?? [], collect);
  hideInUrl(where.url ?? "", collect);
  return secrets;
}

const unknownMask = (text: string) => new InvalidRequestError(`Mitt can't tell which value ${JSON.stringify(text)} stands for. Write it out.`);

/** Something sent back with masks in it, whole again from what it was. */
function unmasked(given: string, kept: string | undefined, masked: (text: string) => string): string {
  if (!given.includes(REDACTED)) return given;
  if (kept === undefined || masked(kept) !== given) throw unknownMask(given);
  return kept;
}

export const unmaskedUrl = (given: string, kept: string | undefined): string => unmasked(given, kept, maskedUrl);
export const unmaskedLine = (given: string, kept: string | undefined): string => unmasked(given, kept, maskedLine);

/** Arguments sent back with masks in them, whole again from the ones they were. */
export function unmaskedArgs(given: ReadonlyArray<string>, kept: ReadonlyArray<string> = []): string[] {
  const masked = maskedArgs(kept);
  return given.map((arg, index) => {
    if (!arg.includes(REDACTED)) return arg;
    const alike = kept.filter((_, at) => masked[at] === arg);
    // Several look the same masked: the one after the same flag is meant.
    const meant = alike.length > 1 ? kept.filter((_, at) => masked[at] === arg && kept[at - 1] === given[index - 1]) : alike;
    if (new Set(meant).size !== 1) throw unknownMask(arg);
    return meant[0]!;
  });
}
