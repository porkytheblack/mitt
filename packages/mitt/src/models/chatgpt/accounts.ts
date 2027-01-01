import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { InvalidRequestError, NotFoundError, oneAtATime, replacePrivate } from "mitt-daemon";
import { Versioned } from "mitt-daemon/migrations";
import { z } from "zod";
import { parseJson } from "../../project/json.js";
import { configDir } from "../../state/profile.js";
import { PLAN_SCOPE, endSignIn, hasRunOut, renewTokens, type Person, type Tokens } from "./openai.js";

/*
 * Who is signed in with ChatGPT, in `chatgpt.json` beside the person's config:
 * a file only its owner can read, in the folder that Mitt's agents are kept
 * out of. The daemon, every run and the command line read it anew each time,
 * and change it one at a time. Tokens leave it only in requests to OpenAI.
 */

const Account = z.object({
  /** The id that OpenAI gave Mitt for this account. Two accounts can be of one person, in two workspaces. */
  clientId: z.string(),
  /** Who it is, as OpenAI knows them. */
  subject: z.string(),
  email: z.string().optional(),
  /** What they let Mitt do. */
  scopes: z.array(z.string()),
  /** Gone once it is signed out or has run out: it is known, and can sign in again. */
  tokens: z.object({ access: z.string(), refresh: z.string().optional(), /** In milliseconds since 1970. */ expiresAt: z.number() }).optional(),
});
type Account = z.infer<typeof Account>;
type Held = NonNullable<Account["tokens"]>;

const Kept = z.object({
  /** Which computer this is to OpenAI. It says nothing about it, and stays the same. */
  host: z.string(),
  /** The account whose plan is used. */
  active: z.string().optional(),
  accounts: z.array(Account),
  /** An id that OpenAI gave Mitt in a sign-in that then failed: the next one goes on with it. */
  unfinished: z.string().optional(),
  /** The person was told once that their plan is used. */
  welcomed: z.boolean().optional(),
});
type Kept = z.infer<typeof Kept>;

const Document = Versioned.of<Kept>({ name: "ChatGPT accounts", first: { version: 1, note: "the first format", schema: Kept } });

const file = (): string => join(configDir(), "chatgpt.json");

/** An account as a client may see it: never a token. */
export interface ChatGptAccount {
  readonly id: string;
  /** What the person knows it by. */
  readonly name: string;
  /** Its plan is the one that is used. */
  readonly active: boolean;
  readonly signedIn: boolean;
  /** The person let Mitt use its plan. */
  readonly usesPlan: boolean;
}

/** What the file says; undefined before the first sign-in. */
async function written(): Promise<string | undefined> {
  try {
    return await readFile(file(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

const parsed = (text: string | undefined): Kept => (text === undefined ? { host: `urn:uuid:${randomUUID()}`, accounts: [] } : Document.read(parseJson(text, file()), file()).value);
const read = async (): Promise<Kept> => parsed(await written());

/** Changes what is kept, after whoever else is at it. */
async function change<T>(work: (kept: Kept) => Promise<T> | T): Promise<T> {
  await mkdir(dirname(file()), { recursive: true, mode: 0o700 });
  return oneAtATime(`${file()}.lock`, async () => {
    const before = await written();
    const kept = parsed(before);
    const done = await work(kept);
    const after = `${JSON.stringify(Document.stamp(kept), null, 2)}\n`;
    if (after !== before) await replacePrivate(file(), after);
    return done;
  });
}

const usesPlan = ({ scopes }: Account): boolean => scopes.includes(PLAN_SCOPE);
const activeIn = ({ accounts, active }: Kept): Account | undefined => accounts.find(({ clientId }) => clientId === active);

function viewOf({ accounts, active }: Kept): ChatGptAccount[] {
  const names = accounts.map(({ email }) => email ?? "ChatGPT account");
  return accounts.map((account, at) => {
    // One address can have several: they are told apart by their order.
    const nth = names.slice(0, at + 1).filter((name) => name === names[at]).length;
    return { id: account.clientId, name: nth > 1 ? `${names[at]} (${nth})` : names[at]!, active: account.clientId === active, signedIn: account.tokens !== undefined, usesPlan: usesPlan(account) };
  });
}

/** Every account that ever signed in here, those that are signed out too. */
export const accounts = async (): Promise<ChatGptAccount[]> => viewOf(await read());

/** What a sign-in begins with. */
export interface Beginning {
  /** Which computer this is. */
  readonly host: string;
  /** What Mitt is there already; undefined for an account that is new. */
  readonly clientId?: string;
  /** Who signs in again. */
  readonly person?: Person;
  /** They said no to Mitt using their plan. */
  readonly refused?: boolean;
}

/**
 * What to begin a sign-in with, for a new account or for one that signs in
 * again. It is written down first, so that every sign-in is of the same
 * computer. The id of one that failed gets one more chance: it may be of a
 * workspace that Mitt can't be used in, and then no sign-in with it ends.
 */
export const beginning = (id: string | undefined): Promise<Beginning> =>
  change((kept) => {
    const { host, unfinished } = kept;
    delete kept.unfinished;
    if (id === undefined) return { host, ...(unfinished ? { clientId: unfinished } : {}) };
    const account = find(kept, id);
    const { clientId, subject, email } = account;
    return { host, clientId, person: { subject, ...(email ? { email } : {}) }, refused: !usesPlan(account) };
  });

const find = ({ accounts }: Kept, id: string): Account => {
  const account = accounts.find(({ clientId }) => clientId === id);
  if (!account) throw new NotFoundError("That ChatGPT account isn't known here (any more).");
  return account;
};

/** Notes the id that OpenAI gave Mitt, before anything else can go wrong; undefined once it isn't needed. */
export const noteUnfinished = (clientId: string | undefined): Promise<void> => change((kept) => void (kept.unfinished = clientId));

const tokensOf = ({ access_token: access, refresh_token: refresh, expires_in: seconds }: Tokens): Held => ({ access, ...(refresh ? { refresh } : {}), expiresAt: Date.now() + seconds * 1_000 });

/** Keeps who signed in, and uses their plan from now on. `first`: they have never been told so. */
export function signedIn(clientId: string, { subject, email }: Person, tokens: Tokens): Promise<{ readonly account: ChatGptAccount; readonly first: boolean }> {
  return change((kept) => {
    const account: Account = { clientId, subject, ...(email ? { email } : {}), scopes: tokens.scope?.split(" ") ?? [], tokens: tokensOf(tokens) };
    const at = kept.accounts.findIndex((one) => one.clientId === clientId);
    if (at < 0) kept.accounts.push(account);
    else kept.accounts[at] = account;
    kept.active = clientId;
    delete kept.unfinished;
    const first = usesPlan(account) && !kept.welcomed;
    if (first) kept.welcomed = true;
    return { account: viewOf(kept).find(({ id }) => id === clientId)!, first };
  });
}

/** Uses the plan of another account that is signed in. */
export const useAccount = (id: string): Promise<void> =>
  change((kept) => {
    if (!find(kept, id).tokens) throw new InvalidRequestError("That account has to sign in again first.");
    kept.active = id;
  });

/**
 * Signs an account out, here and at OpenAI. It stays known, so that signing in
 * again is quick, unless it is to be forgotten. Answers whether OpenAI is sure
 * to have heard. Another account that is signed in isn't used in its place:
 * whose plan it is, is the person's to say.
 */
export const signOut = (id: string, { forget = false }: { readonly forget?: boolean } = {}): Promise<{ readonly ended: boolean }> =>
  change(async (kept) => {
    const account = find(kept, id);
    const ended = await end(account);
    if (forget) {
      kept.accounts = kept.accounts.filter((one) => one !== account);
      if (kept.active === id) delete kept.active;
    }
    return { ended };
  });

/** How often OpenAI is told that a sign-in is over before Mitt gives up on that. */
const END_TRIES = 3;

async function end(account: Account): Promise<boolean> {
  const refresh = account.tokens?.refresh;
  delete account.tokens;
  if (!refresh) return true;
  for (let tries = 1; ; tries++) {
    try {
      await endSignIn(account.clientId, refresh);
      return true;
    } catch {
      if (tries === END_TRIES) return false;
      await sleep(500 * tries);
    }
  }
}

/** Whether somebody is signed in, and lets Mitt use their plan. */
export type ChatGptState = "ready" | "signed-out" | "not-allowed";

/** What the person can do about it, for each state that needs something done. */
export const CHATGPT_HELP: Readonly<Record<Exclude<ChatGptState, "ready">, string>> = {
  "signed-out": "You aren't signed in with ChatGPT. Choose Continue with ChatGPT in Mitt's settings, under Models, or run `mitt config sign-in chatgpt`.",
  "not-allowed": "You are signed in with ChatGPT, and haven't let Mitt use your plan. Choose Allow it in Mitt's settings, under Models, or run `mitt config sign-in chatgpt`.",
};

export async function chatGptState(): Promise<ChatGptState> {
  const account = activeIn(await read());
  return !account?.tokens ? "signed-out" : usesPlan(account) ? "ready" : "not-allowed";
}

/** The account whose plan is used, by its id. */
export const activeAccount = async (): Promise<string | undefined> => (await read()).active;

/** Nobody is signed in, or not for this. It says what to do. */
export class NotSignedInError extends Error {
  constructor(state: Exclude<ChatGptState, "ready">) {
    super(CHATGPT_HELP[state]);
  }
}

/** Tokens are renewed this long before they run out, so none does on its way. */
const EARLY_MS = 5 * 60_000;

function tokenIn(kept: Kept): Held {
  const account = activeIn(kept);
  if (!account?.tokens) throw new NotSignedInError("signed-out");
  if (!usesPlan(account)) throw new NotSignedInError("not-allowed");
  return account.tokens;
}

/**
 * The token to ask OpenAI with, renewed when it is about to run out, or when
 * it is the one that was `refused`. One process renews it, and the others
 * find it done.
 */
export async function accessToken(refused?: string): Promise<string> {
  const lasts = ({ access, expiresAt }: Held, ms: number) => access !== refused && expiresAt - Date.now() > ms;
  const now = tokenIn(await read());
  if (lasts(now, EARLY_MS)) return now.access;
  const token = await change(async (kept) => {
    const tokens = tokenIn(kept);
    const stillServes = lasts(tokens, 0);
    if (lasts(tokens, EARLY_MS) || (stillServes && !tokens.refresh)) return tokens.access;
    const account = activeIn(kept)!;
    if (!tokens.refresh) {
      delete account.tokens;
      return undefined;
    }
    try {
      const next = await renewTokens(account.clientId, tokens.refresh);
      account.tokens = tokensOf({ refresh_token: tokens.refresh, ...next });
      if (next.scope !== undefined) account.scopes = next.scope.split(" ");
      return account.tokens.access;
    } catch (error) {
      if (hasRunOut(error)) {
        delete account.tokens;
        return undefined;
      }
      // OpenAI can't be reached or has trouble, which says nothing of the sign-in.
      if (stillServes) return tokens.access;
      throw error;
    }
  });
  if (token === undefined) throw new NotSignedInError("signed-out");
  return token;
}

/** What must never be in what an agent reads: the tokens there are. */
export const chatGptSecrets = async (): Promise<string[]> => (await read()).accounts.flatMap(({ tokens }) => (tokens ? [tokens.access, ...(tokens.refresh ? [tokens.refresh] : [])] : []));
