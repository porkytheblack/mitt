import type { McpFetch } from "glove-mcp";

const loopback = ({ hostname }: URL): boolean => /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/.test(hostname);

/**
 * Whether a service may send somebody to an address, or have a secret sent
 * there. A server names these addresses itself, so one on the web must not
 * lead to this computer, nor over a connection others can read.
 */
export function isSafe(address: string | URL, from: string | URL): boolean {
  if (!URL.canParse(String(address))) return false;
  const to = new URL(address);
  return to.protocol === "https:" ? !loopback(to) || loopback(new URL(from)) : to.protocol === "http:" && loopback(to) && loopback(new URL(from));
}

/** Requests for a sign-in at the service behind `from`. */
export function oauthFetch(from: string | URL, timeoutMs = 20_000): McpFetch {
  return async (url, init) => {
    if (!isSafe(url, from)) throw new Error(`${new URL(from).host} names an address for signing in that isn't safe to use: ${new URL(url).origin}.`);
    // What is posted has secrets in it, which are for this address and no other.
    const redirect = init?.method === "POST" ? "error" : "follow";
    const answer = await fetch(url, { ...init, redirect, signal: init?.signal ?? AbortSignal.timeout(timeoutMs) });
    return init?.method === "POST" ? asRefusal(answer) : answer;
  };
}

/** What some services say in words of their own, as the standard has it. */
const STANDARD: Readonly<Record<string, string>> = {
  bad_client_secret: "invalid_client",
  invalid_client_id: "invalid_client",
  incorrect_client_credentials: "invalid_client",
  invalid_refresh_token: "invalid_grant",
  bad_refresh_token: "invalid_grant",
  token_expired: "invalid_grant",
  token_revoked: "invalid_grant",
};

/** Some services say no with a 200, and many with nothing but a code: either way it becomes a refusal that has words. */
async function asRefusal(answer: Response): Promise<Response> {
  const said = (await answer.clone().json().catch(() => undefined)) as { error?: unknown; error_description?: unknown; access_token?: unknown } | null | undefined;
  if (typeof said?.error !== "string" || said.access_token !== undefined) return answer;
  const { error, error_description: words } = said;
  return Response.json({ error: STANDARD[error] ?? error, error_description: typeof words === "string" && words ? words : error }, { status: answer.ok ? 400 : answer.status });
}
