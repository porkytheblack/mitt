import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

/** What the stand-in answers a request with. */
export interface Step {
  readonly text?: string;
  /** Said on the way, before the rest. */
  readonly aside?: string;
  readonly calls?: ReadonlyArray<{ readonly name: string; readonly input: unknown }>;
  /** An answer that is none: its status, and what is in it. */
  readonly refuses?: { readonly status: number; readonly body: unknown; readonly headers?: Record<string, string> };
  /** An answer that begins, and then ends with this event, or with none at all. */
  readonly ends?: object | "nothing";
}

/** One item of a request. */
export interface AskedItem {
  readonly type: string;
  readonly role?: string;
  readonly call_id?: string;
  readonly name?: string;
  readonly output?: string;
  readonly encrypted_content?: string;
  readonly content?: ReadonlyArray<{ readonly type: string; readonly text?: string; readonly image_url?: string }>;
}
export interface Asked {
  readonly model: string;
  readonly instructions?: string;
  readonly input: ReadonlyArray<AskedItem>;
  readonly tools?: ReadonlyArray<{ readonly type: string; readonly name: string; readonly tools: ReadonlyArray<{ readonly name: string; readonly strict: boolean }> }>;
  readonly reasoning?: { readonly effort: string };
  readonly prompt_cache_key?: string;
}

/** What the route for plans refuses: https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations */
const REFUSED = ["background", "conversation", "max_output_tokens", "max_tool_calls", "metadata", "moderation", "multi_agent", "prompt", "prompt_cache_retention", "safety_identifier", "temperature", "top_logprobs", "top_p", "truncation", "user", "previous_response_id"];

const PLAN = "chatgpt.tokens.use.direct";
const ISSUER = "https://auth.openai.com";
const RESOURCE = "https://api.openai.com/v1";

interface Grant {
  readonly who: string;
  readonly client: string;
  readonly scope: string;
}

/** Whom the person continues as on OpenAI's page, and what they allow. */
export interface Continues {
  readonly plan?: boolean;
  /** They don't want any of it. */
  readonly refuse?: boolean;
  /** OpenAI vouches for the sign-in with something that is wrong. */
  readonly idToken?: { readonly nonce?: string; readonly audience?: string; readonly issuer?: string; readonly key?: "another" };
}

/** The same for every stand-in of a process: whoever checks what one signed keeps the keys, as OpenAI's are kept. */
const [ours, another] = await Promise.all([generateKeyPair("RS256"), generateKeyPair("RS256")]);
const jwk = { ...(await exportJWK(ours.publicKey)), kid: "ours", alg: "RS256", use: "sig" };

/**
 * A stand-in for OpenAI on this computer, sign-in and models. It is as strict
 * as the documents say OpenAI is. Ask it by way of openai-here.mjs.
 */
export async function openAiService(answer: (asked: Asked, turn: number) => Step | Promise<Step> = () => ({ text: "Hello." })) {
  const codes = new Map<string, Grant & { readonly challenge: string; readonly redirect: string; readonly nonce: string; readonly idToken: Continues["idToken"] }>();
  const access = new Map<string, Grant>();
  const refresh = new Map<string, Grant>();
  const spent = new Set<string>();
  const hosts = new Set<string>();
  const seen = { asked: [] as Asked[], /** Whose plan each was asked on. */ by: [] as string[], pages: [] as URLSearchParams[], renewals: 0, revoked: [] as string[], lists: 0 };
  let models: ReadonlyArray<{ slug: string; display_name: string; visibility: string }> = [
    { slug: "gpt-6.2-sol", display_name: "GPT-6.2 Sol", visibility: "list" },
    { slug: "gpt-6.2-internal", display_name: "Not to be seen", visibility: "hide" },
    { slug: "gpt-6.1-luna", display_name: "GPT-6.1 Luna", visibility: "list" },
  ];
  /** What the token endpoint, or ending a sign-in, does in place of its work. */
  let trouble: { readonly tokens?: number; readonly revoke?: number; /** How many codes are refused though they are right. */ codes?: number } = {};
  let clients = 0;
  /** Whose plan each thought came on: nobody else's can go on from it. */
  const thoughts = new Map<string, string>();

  const tokensFor = async (grant: Grant, nonce?: string, wrong: Continues["idToken"] = {}) => {
    const [token, renewal] = [`access-${grant.who}-${randomUUID()}`, `refresh-${grant.who}-${randomUUID()}`];
    access.set(token, grant);
    refresh.set(renewal, grant);
    const id_token = await new SignJWT({ email: `${grant.who}@example.com`, ...(nonce ? { nonce: wrong.nonce ?? nonce } : {}) })
      .setProtectedHeader({ alg: "RS256", kid: "ours" })
      .setSubject(`user-${grant.who}`)
      .setIssuer(wrong.issuer ?? ISSUER)
      .setAudience(wrong.audience ?? grant.client)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(wrong.key === "another" ? another.privateKey : ours.privateKey);
    return { access_token: token, refresh_token: renewal, id_token, token_type: "Bearer", expires_in: 3600, scope: grant.scope, earliest_refresh_at: Math.floor(Date.now() / 1000) + 1800 };
  };

  const routes: Record<string, (request: IncomingMessage, response: ServerResponse) => Promise<void> | void> = {
    "GET auth.openai.com/.well-known/jwks.json": (_request, response) => json(response, 200, { keys: [jwk] }),
    "GET auth.openai.com/.well-known/openid-configuration": (_request, response) => json(response, 200, { issuer: ISSUER, revocation_endpoint: `${ISSUER}/api/accounts/oauth/revoke` }),
    "POST auth.openai.com/api/accounts/oauth/token": async (request, response) => {
      const form = new URLSearchParams(await textOf(request));
      const refuse = (error: string) => json(response, 400, { error, error_description: "the stand-in says no" });
      if (trouble.tokens) return json(response, trouble.tokens, { error: "temporarily_unavailable" });
      if (form.has("client_secret") || form.get("resource") !== RESOURCE) return refuse("invalid_request");
      if (form.get("grant_type") === "refresh_token") {
        seen.renewals++;
        const token = form.get("refresh_token")!;
        if (spent.has(token)) return refuse("refresh_token_reused");
        const grant = refresh.get(token);
        if (!grant || form.has("scope")) return refuse("invalid_grant");
        if (grant.client !== form.get("client_id")) return refuse("invalid_client");
        refresh.delete(token);
        spent.add(token);
        return json(response, 200, await tokensFor(grant));
      }
      const code = codes.get(form.get("code") ?? "");
      codes.delete(form.get("code") ?? "");
      const proven = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (!code || code.challenge !== proven || code.redirect !== form.get("redirect_uri") || code.client !== form.get("client_id")) return refuse("invalid_grant");
      if (trouble.codes) {
        trouble.codes--;
        return json(response, 400, { error: "invalid_grant" });
      }
      json(response, 200, await tokensFor(code, code.nonce, code.idToken));
    },
    "POST auth.openai.com/api/accounts/oauth/revoke": async (request, response) => {
      if (trouble.revoke) return json(response, trouble.revoke, {});
      const form = new URLSearchParams(await textOf(request));
      const token = form.get("token")!;
      if (refresh.get(token)?.client !== form.get("client_id")) return json(response, 400, { error: "invalid_request" });
      refresh.delete(token);
      seen.revoked.push(token);
      response.writeHead(200).end();
    },
    "GET api.openai.com/v1/models": (request, response) => {
      if (!grantOf(request)) return json(response, 401, { detail: "Unauthorized" });
      seen.lists++;
      json(response, 200, { models });
    },
    "POST api.openai.com/v1/responses": async (request, response) => {
      const grant = grantOf(request);
      if (!grant) return json(response, 401, { detail: "Unauthorized" });
      if (!grant.scope.includes(PLAN)) return json(response, 403, { error: { code: "chatpass_v2_scope_not_authorized", message: "Not authorized." } });
      const body = JSON.parse(await textOf(request)) as Asked & Record<string, unknown>;
      const wrong = whatIsWrong(body);
      if (wrong) return json(response, 400, { error: { code: "subscription_sharing_unsupported_capability", message: "Unsupported.", param: wrong } });
      if (body.input.some(({ encrypted_content: thought }) => thought !== undefined && thoughts.get(thought) !== grant.who)) return json(response, 400, { error: { code: "invalid_encrypted_content", message: "The encrypted content could not be verified." } });
      seen.asked.push(body);
      seen.by.push(grant.who);
      thoughts.set(`thought-${seen.asked.length}`, grant.who);
      await play(response, await answer(body, seen.asked.length), seen.asked.length);
    },
  };
  const grantOf = ({ headers }: IncomingMessage) => access.get(headers.authorization?.replace(/^Bearer /, "") ?? "");

  const server = createServer((request, response) => {
    const path = `${request.method} ${request.url!.slice(1).split("?")[0]}`;
    const route = routes[path] ?? (() => json(response, 404, { detail: `no ${path}` }));
    void (async () => route(request, response))().catch((error) => json(response, 500, { detail: String(error) }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  /** What a person does on the page a sign-in leads to: answers where the browser is sent then. */
  const addressAfter = (page: string, who: string, { plan = true, refuse = false, idToken }: Continues = {}): string => {
    const url = new URL(page);
    const { searchParams: asks } = url;
    seen.pages.push(asks);
    const need = (what: string, ok: unknown) => {
      if (!ok) throw new Error(`OpenAI's page wouldn't take ${what} of ${page}`);
    };
    need("the address", `${url.origin}${url.pathname}` === `${ISSUER}/api/accounts/authorize`);
    need("response_type", asks.get("response_type") === "code");
    need("code_challenge_method", asks.get("code_challenge_method") === "S256" && asks.get("code_challenge"));
    need("resource", asks.get("resource") === RESOURCE);
    need("ext_agent_host_id", /^urn:uuid:[0-9a-f-]{36}$/.test(asks.get("ext_agent_host_id") ?? ""));
    need("state and nonce", (asks.get("state")?.length ?? 0) >= 32 && (asks.get("nonce")?.length ?? 0) >= 32);
    need("scope", asks.get("scope") === `openid profile email offline_access resource.invoke ${PLAN}`);
    need("redirect_uri", /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/.test(asks.get("redirect_uri") ?? ""));
    const asked = asks.get("client_id")!;
    const isNew = asked === "dynamic_agent_client";
    need("client_id", isNew ? asks.get("agent_name_hint") : /^oaiapp_/.test(asked) && !asks.has("agent_name_hint"));
    hosts.add(asks.get("ext_agent_host_id")!);
    const back = new URL(asks.get("redirect_uri")!);
    back.searchParams.set("state", asks.get("state")!);
    back.searchParams.set("iss", ISSUER);
    if (refuse) {
      back.searchParams.set("error", "access_denied");
      return back.href;
    }
    const client = isNew ? `oaiapp_${++clients}` : asked;
    const code = randomUUID();
    const scope = asks.get("scope")!.split(" ").filter((one) => plan || one !== PLAN).join(" ");
    codes.set(code, { who, client, scope, challenge: asks.get("code_challenge")!, redirect: asks.get("redirect_uri")!, nonce: asks.get("nonce")!, idToken });
    back.searchParams.set("code", code);
    if (isNew) back.searchParams.set("client_id", client);
    return back.href;
  };

  return {
    origin,
    seen,
    hosts,
    addressAfter,
    /** The same, with the browser on this computer: what the page says that it ends at. */
    async signIn(page: string, who: string, does?: Continues): Promise<string> {
      return (await fetch(addressAfter(page, who, does))).text();
    },
    /** What was thought before can't be read any more, by anybody. */
    forgetThoughts: () => thoughts.clear(),
    /** The access tokens there are run out before their time; `all`: the person ended the sign-ins too. */
    expire(all = false) {
      access.clear();
      if (all) refresh.clear();
    },
    have(trouble_: typeof trouble) {
      trouble = trouble_;
    },
    offer(models_: typeof models) {
      models = models_;
    },
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}

/** The field that OpenAI refuses a request for. */
function whatIsWrong(body: Asked & Record<string, unknown>): string | undefined {
  const refused = REFUSED.find((field) => field in body);
  if (refused) return refused;
  if (body.store !== false) return "store";
  if (body.stream !== true) return "stream";
  if (!Array.isArray(body.input)) return "input";
  if (body.input.some(({ role }) => role === "system")) return "input.role";
  if (body.tools?.some(({ type }) => type !== "namespace")) return "tools";
  const ids = (kind: string) => body.input.filter(({ type }) => type === kind).map(({ call_id }) => call_id!);
  const [calls, results] = [ids("function_call"), ids("function_call_output")];
  if (new Set(calls).size !== calls.length || new Set(results).size !== results.length) return "input.call_id";
  if (calls.some((id) => id.length > 64) || calls.length !== results.length || calls.some((id) => !results.includes(id))) return "input.call_id";
  return undefined;
}

async function play(response: ServerResponse, step: Step, turn: number): Promise<void> {
  const { refuses, ends } = step;
  if (refuses) {
    for (const [name, value] of Object.entries(refuses.headers ?? {})) response.setHeader(name, value);
    return json(response, refuses.status, refuses.body);
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  const say = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const output: object[] = [];
  const done = (item: object) => {
    output.push(item);
    say("response.output_item.done", { output_index: output.length - 1, item });
  };
  say("response.created", { response: { id: `resp_${turn}`, status: "in_progress" } });
  done({ type: "reasoning", id: `rs_${turn}`, summary: [], encrypted_content: `thought-${turn}` });
  for (const [phase, text] of [["commentary", step.aside], ["final_answer", step.text]] as const) {
    if (text === undefined) continue;
    const id = `msg_${turn}_${phase}`;
    // In two pieces, one of which ends within a letter of several bytes.
    const half = Math.ceil(text.length / 2);
    for (const delta of [text.slice(0, half), text.slice(half)]) say("response.output_text.delta", { item_id: id, delta });
    if (ends) break;
    done({ type: "message", id, role: "assistant", status: "completed", phase, content: [{ type: "output_text", text, annotations: [] }] });
  }
  if (ends) {
    if (ends !== "nothing") response.write(`data: ${JSON.stringify(ends)}\n\n`);
    response.end();
    return;
  }
  for (const [index, { name, input }] of (step.calls ?? []).entries()) done({ type: "function_call", id: `fc_${turn}_${index}`, status: "completed", call_id: `call_${turn}_${index}`, namespace: "mitt", name, arguments: JSON.stringify(input) });
  // As over this route, the last event doesn't repeat what came.
  say("response.completed", { response: { id: `resp_${turn}`, status: "completed", output: [], usage: { input_tokens: 110, input_tokens_details: { cached_tokens: 100 }, output_tokens: 7, total_tokens: 117 } } });
  response.end();
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json", "x-request-id": "req_1" }).end(JSON.stringify(body));
}

async function textOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
