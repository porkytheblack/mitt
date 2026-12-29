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
    return fetch(url, { ...init, redirect, signal: init?.signal ?? AbortSignal.timeout(timeoutMs) });
  };
}
