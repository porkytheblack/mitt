import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";

/*
 * What OpenAI is asked to have somebody sign in with ChatGPT, as an app that
 * runs on their own computer and has no secret of its own:
 * https://developers.openai.com/siwc/token-sharing-open-source/sign-in
 *
 * The addresses are written here and nowhere else, so no setting can have a
 * token sent to another one.
 */

const ISSUER = "https://auth.openai.com";
const AUTHORIZE = `${ISSUER}/api/accounts/authorize`;
const TOKEN = `${ISSUER}/api/accounts/oauth/token`;
const ABOUT = `${ISSUER}/.well-known/openid-configuration`;
/** Where the models are asked, which is also what the tokens are for. */
export const API = "https://api.openai.com/v1";
/** Where the person sees what they used, and says how much of their plan each app may use. */
export const USAGE_PAGE = "https://chatgpt.com/settings/usage";

/** Who asks when Mitt isn't known there yet. OpenAI then gives it an id of its own, for this computer and this person's workspace. */
export const NOBODY_YET = "dynamic_agent_client";
/** Leave to use the person's plan. They can sign in and say no to it. */
export const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;

const ASK_MS = 20_000;
/** How far this computer's clock may be off. */
const CLOCK_SECONDS = 60;

/** What OpenAI answers when it won't do what it was asked, by its own code. */
export class OpenAiRefusal extends Error {
  constructor(readonly code: string, words: string | undefined, readonly status: number, reason?: string) {
    super(words || (reason ? `${code}, ${reason}` : code));
  }
}

/** The codes that say a refresh token is of no use any more: the person has to sign in again. */
const RUN_OUT: ReadonlySet<string> = new Set(["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"]);
export const hasRunOut = (error: unknown): boolean => error instanceof OpenAiRefusal && RUN_OUT.has(error.code);

const Tokens = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().optional(),
  expires_in: z.number().positive().default(3600),
  scope: z.string().optional(),
});
export type Tokens = z.infer<typeof Tokens>;

/** The two things that tie an answer to the sign-in it is for: the PKCE verifier, and a nonce that is in the ID token. */
export interface Secrets {
  readonly verifier: string;
  readonly nonce: string;
}

const random = (): string => randomBytes(32).toString("base64url");
export const newSecrets = (): Secrets => ({ verifier: random(), nonce: random() });

export interface SignInPage {
  readonly clientId: string;
  /** What this app is called, which the person sees and can change as it becomes known there. */
  readonly appName: string;
  /** Which computer this is, by a name that says nothing about it. */
  readonly host: string;
  readonly redirectUrl: string;
  readonly state: string;
  readonly secrets: Secrets;
  /** Whom to sign in, where somebody signs in again. */
  readonly email?: string | undefined;
  /** Asks about the plan again, after the person said no to it. */
  readonly askAgain?: boolean;
}

/** The page where the person signs in. */
export function signInPage({ clientId, appName, host, redirectUrl, state, secrets, email, askAgain }: SignInPage): string {
  const page = new URL(AUTHORIZE);
  page.search = new URLSearchParams({
    client_id: clientId,
    ...(clientId === NOBODY_YET ? { agent_name_hint: appName } : {}),
    ext_agent_host_id: host,
    response_type: "code",
    redirect_uri: redirectUrl,
    scope: SCOPES,
    resource: API,
    state,
    nonce: secrets.nonce,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(secrets.verifier).digest("base64url"),
    ...(email ? { login_hint: email } : {}),
    ...(askAgain ? { prompt: "consent" } : {}),
  }).toString();
  return page.href;
}

export const issuer = ISSUER;

/** What is posted has secrets in it, which are for this address and no other. */
const post = (url: string, fields: Record<string, string>): Promise<Response> =>
  fetch(url, { method: "POST", body: new URLSearchParams(fields), headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(ASK_MS) });

async function askForTokens(fields: Record<string, string>): Promise<Tokens> {
  const answer = await post(TOKEN, { ...fields, resource: API });
  const said: unknown = await answer.json().catch(() => undefined);
  if (!answer.ok) {
    const { error, error_description: words, error_reason: reason } = (said ?? {}) as { error?: unknown; error_description?: unknown; error_reason?: unknown };
    // Some of its answers have the code in an object, as those of its API do.
    const { code, message } = (typeof error === "object" && error !== null ? error : { code: error, message: words }) as { code?: unknown; message?: unknown };
    throw new OpenAiRefusal(typeof code === "string" ? code : `status ${answer.status}`, typeof message === "string" ? message : undefined, answer.status, typeof reason === "string" ? reason : undefined);
  }
  const tokens = Tokens.safeParse(said);
  if (!tokens.success) throw new Error("OpenAI sent no tokens that Mitt can read.");
  return tokens.data;
}

/** Changes the code that the browser came back with for tokens. */
export const exchangeCode = (clientId: string, code: string, { verifier }: Secrets, redirectUrl: string): Promise<Tokens> =>
  askForTokens({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUrl });

/** Whether it was the code that was refused: another sign-in gets another. */
export const refusedCode = (error: unknown): error is OpenAiRefusal => error instanceof OpenAiRefusal && error.code === "invalid_grant";

/** New tokens for old ones. The refresh token is good for one use: with the answer there is another. */
export const renewTokens = (clientId: string, refreshToken: string): Promise<Tokens> =>
  askForTokens({ grant_type: "refresh_token", client_id: clientId, refresh_token: refreshToken });

/** Ends a sign-in at OpenAI too. Throws when that isn't sure to have worked. */
export async function endSignIn(clientId: string, refreshToken: string): Promise<void> {
  const about = (await (await fetch(ABOUT, { signal: AbortSignal.timeout(ASK_MS) })).json()) as { revocation_endpoint?: unknown };
  const endpoint = String(about.revocation_endpoint);
  if (!URL.canParse(endpoint) || new URL(endpoint).origin !== ISSUER) throw new Error("OpenAI doesn't say where a sign-in is ended.");
  const answer = await post(endpoint, { token: refreshToken, token_type_hint: "refresh_token", client_id: clientId });
  if (!answer.ok) throw new Error(`OpenAI answered ${answer.status}.`);
}

/** Whoever signed in, as OpenAI vouches for it. */
export interface Person {
  readonly subject: string;
  readonly email?: string;
}

const keys = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`));

/** Reads who signed in from an ID token, which has to be OpenAI's, for this app, and of this very sign-in. */
export async function personIn(idToken: string | undefined, clientId: string, { nonce }: Secrets): Promise<Person> {
  if (!idToken) throw new Error("OpenAI didn't say who signed in.");
  const { payload } = await jwtVerify(idToken, keys, { issuer: ISSUER, audience: clientId, algorithms: ["RS256"], requiredClaims: ["sub", "exp"], clockTolerance: CLOCK_SECONDS });
  if (payload.nonce !== nonce) throw new Error("OpenAI's answer is of another sign-in.");
  return { subject: payload.sub!, ...(typeof payload.email === "string" ? { email: payload.email } : {}) };
}
