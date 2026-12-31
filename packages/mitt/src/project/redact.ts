import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chatGptSecrets } from "../models/chatgpt/accounts.js";
import type { MittConfig } from "./config.js";
import { isSecretName } from "./permissions.js";
import { webKeys } from "./web-config.js";

/** Masks known secret values in text a tool returns, before the model or the transcript sees it. */
export type Redactor = (text: string) => string;

export const REDACTED = "[redacted]";

/** Names that say a variable holds a credential. */
const CREDENTIAL_NAME = /KEY|SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|PRIVATE|AUTH|COOKIE|SESSION|DSN/i;
/** …unless the name says it is a place, not a value. */
const NOT_A_VALUE = /(_SOCK|_PATH|_DIR|_FILE|_HOME)$/i;
const MIN_LENGTH = 8;

/** Whether something of this name is a credential: `API_KEY`, `--auth-token`, `Authorization`. */
export function namesCredential(name: string): boolean {
  return CREDENTIAL_NAME.test(name) && !NOT_A_VALUE.test(name.replace(/-/g, "_"));
}

/** `scheme://user:password@host…`: a connection string with its password in it. */
const URL_WITH_PASSWORD = /^[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i;

function credentialValue(name: string, value: string | undefined): string | undefined {
  if (!value || value.length < MIN_LENGTH) return undefined;
  if (URL_WITH_PASSWORD.test(value)) return value;
  if (!namesCredential(name)) return undefined;
  if (/^(true|false|null|undefined)$/i.test(value)) return undefined;
  return value;
}

/** `NAME=value` lines of a dotenv file, quotes removed. */
function dotenvValues(text: string): string[] {
  const values: string[] = [];
  for (const line of text.split("\n")) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2]!.trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    const secret = credentialValue(match[1]!, value);
    if (secret) values.push(secret);
  }
  return values;
}

/** The secret values a run should never show: Mitt's credentials, the environment's, the project's .env files'. */
export async function secretValues(config: MittConfig, root: string, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  // A file of accounts that can't be read is no reason for a run not to begin.
  const values = new Set<string>(await chatGptSecrets().catch(() => []));
  for (const settings of Object.values(config.providers ?? {})) {
    for (const value of [settings.apiKey, settings.accessKeyId, settings.secretAccessKey, settings.sessionToken]) {
      if (value && value.length >= MIN_LENGTH) values.add(value);
    }
  }
  for (const { token } of [config.server ?? {}, ...Object.values(config.remotes ?? {})]) if (token) values.add(token);
  for (const { clientSecret } of Object.values(config.mcpClients ?? {})) if (clientSecret && clientSecret.length >= MIN_LENGTH) values.add(clientSecret);
  for (const key of webKeys(config.web)) if (key.length >= MIN_LENGTH) values.add(key);
  for (const [name, value] of Object.entries(env)) {
    const secret = credentialValue(name, value);
    if (secret) values.add(secret);
  }
  const names = await readdir(root).catch(() => [] as string[]);
  for (const name of names.filter(isSecretName).filter((name) => name.startsWith(".env"))) {
    const text = await readFile(join(root, name), "utf8").catch(() => "");
    for (const value of dotenvValues(text)) values.add(value);
  }
  return [...values];
}

export function makeRedactor(values: ReadonlyArray<string>): Redactor {
  const usable = [...new Set(values)].filter((value) => value.length >= MIN_LENGTH).sort((a, b) => b.length - a.length);
  if (usable.length === 0) return (text) => text;
  const pattern = new RegExp(usable.map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
  return (text) => text.replace(pattern, REDACTED);
}

/** The same for every string in a tool result. */
export function redactDeep<T>(value: T, redact: Redactor): T {
  if (typeof value === "string") return redact(value) as T;
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, redact)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactDeep(item, redact)])) as T;
  }
  return value;
}
