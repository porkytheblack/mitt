import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "./api";
import { useComputer } from "./computer";
import { forgetSignIn, keepSignIn, signInLeftAt } from "./left-sign-in";
import type { ServerView } from "./setup";
import type { ConfigView } from "./types";

/** An app of the person's own at a service that lets no other in. */
export interface OwnClient {
  readonly clientId: string;
  readonly clientSecret?: string;
}

/** What the daemon says to a sign-in: the service's page, or that it wants an app of the person's own first. */
export type SignInAnswer =
  | { readonly id: string; readonly url: string; readonly byOwnApp?: true }
  | {
      readonly needsClient: true;
      readonly redirectUrl: string;
      readonly problem: string;
      /** Where to make one, for the services Mitt knows. */
      readonly own?: { readonly page: string; readonly steps: ReadonlyArray<string> };
    };

/** An account that is there, by what the person calls it. */
export interface NamedAccount {
  readonly id: string;
  readonly name: string;
}

export type SignInState =
  | { readonly state: "waiting" }
  /** `first`: they use their ChatGPT plan here from now on, and have never been told so. */
  | { readonly state: "done"; readonly account: NamedAccount; readonly first?: boolean }
  | { readonly state: "failed"; readonly problem: string };

type OwnAppWanted = Omit<Extract<SignInAnswer, { readonly needsClient: true }>, "needsClient">;

/** Where a sign-in is. */
export type SignInStep =
  | { readonly at: "asking" }
  | ({ readonly at: "own-app" } & OwnAppWanted)
  /** `opened`: they have been to the service's page, or are there. */
  | { readonly at: "page"; readonly id: string; readonly url: string; readonly byOwnApp: boolean; readonly opened: boolean }
  /** They are done there, and Mitt sees what the server has for them. */
  | { readonly at: "connecting" }
  | { readonly at: "failed"; readonly problem: string; readonly byOwnApp: boolean }
  /** Several are signed in: the person says which is which. */
  | { readonly at: "names" }
  /** It is their plan that is used from now on, which they hear of once. */
  | { readonly at: "welcome" }
  | { readonly at: "done" };

/** Whom a sign-in is for. */
interface Who {
  readonly server: Pick<ServerView, "id" | "name">;
  /** The account that signs in again. */
  readonly account?: NamedAccount | undefined;
}

/** How the daemon signs in to one kind of thing. */
interface Ways {
  readonly start: (who: Who, asked: { readonly client?: OwnClient | null; readonly returnTo?: string }) => Promise<SignInAnswer>;
  readonly state: (id: string, waitMs: number) => Promise<SignInState>;
  readonly finish: (id: string, address: string) => Promise<unknown>;
  readonly cancel: (id: string) => Promise<unknown>;
  /** Reads anew what they signed in to, and says what there is left to show. */
  readonly signedIn: (who: Who, done: Extract<SignInState, { readonly state: "done" }>) => Promise<"names" | "welcome" | "done">;
}

export interface SigningIn {
  /** The server's id. */
  readonly server: string;
  readonly name: string;
  readonly account?: NamedAccount;
  readonly step: SignInStep;
  /** The person was away on the service's page, and this page has been opened anew since. */
  readonly back?: true;
}

/** It goes on by itself, whether or not its tray is open. */
export const goesOn = (step: SignInStep | undefined): boolean => step?.at === "page" || step?.at === "connecting";

/** Less than the daemon waits, so an answer always comes. */
const WAIT_MS = 20_000;

/** What went wrong, in words. */
const wordsOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

/**
 * One sign-in at a time, which goes on while its tray is closed. The service's
 * page takes this one's place in the tab and leads back here, so what was left
 * is taken up again as the page opens: `place` names the part of the page it
 * belongs to.
 */
function useSigningIn(place: string, ways: Ways) {
  const [now, setNow] = useState<SigningIn>();
  /** Counts what was begun: whatever an earlier one still hears is for nobody. */
  const turn = useRef(0);
  const open = useRef<string>(undefined);
  const by = useRef(ways);
  by.current = ways;
  // Mitt on another computer: the service can't lead back from there, so its page opens beside this one.
  const beside = useComputer() !== undefined;

  const leave = useCallback(() => {
    turn.current++;
    if (open.current) void by.current.cancel(open.current).catch(() => undefined);
    open.current = undefined;
  }, []);
  useEffect(() => () => void turn.current++, []);

  /** Shows how one goes, for as long as it is the latest. */
  const showing = useCallback(({ server, account }: Who, back?: true) => {
    const mine = turn.current;
    const isLatest = () => turn.current === mine;
    const at = (step: SignInStep) => {
      // One that is done has nothing more to show, so nothing is opened for it.
      const isBack = back && step.at !== "done";
      if (isLatest()) setNow({ server: server.id, name: server.name, ...(account ? { account } : {}), step, ...(isBack ? { back } : {}) });
    };
    return { isLatest, at };
  }, []);

  /** Hears how one ends that is open at the service, and connects the server. */
  const follow = useCallback(async (who: Who, { id, byOwnApp }: { readonly id: string; readonly byOwnApp: boolean }, first: SignInState, { isLatest, at }: ReturnType<typeof showing>) => {
    let state = first;
    while (state.state === "waiting" && isLatest()) state = await by.current.state(id, WAIT_MS);
    if (!isLatest()) return;
    open.current = undefined;
    if (state.state === "failed") return at({ at: "failed", problem: state.problem, byOwnApp });
    if (state.state === "waiting") return;
    at({ at: "connecting" });
    at({ at: await by.current.signedIn(who, state) });
  }, []);

  const begin = useCallback(
    async (server: Pick<ServerView, "id" | "name">, account?: NamedAccount, client?: OwnClient | null) => {
      leave();
      const who = { server, account };
      const shown = showing(who);
      let byOwnApp = Boolean(client);
      shown.at({ at: "asking" });
      try {
        const answer = await by.current.start(who, { ...(client === undefined ? {} : { client }), ...(beside ? {} : { returnTo: location.href }) });
        if ("needsClient" in answer) {
          const { redirectUrl, problem, own } = answer;
          return shown.at({ at: "own-app", redirectUrl, problem, ...(own ? { own } : {}) });
        }
        const { id, url } = answer;
        byOwnApp = Boolean(answer.byOwnApp);
        if (!shown.isLatest()) return void by.current.cancel(id).catch(() => undefined);
        open.current = id;
        shown.at({ at: "page", id, url, byOwnApp, opened: false });
        await follow(who, { id, byOwnApp }, { state: "waiting" }, shown);
      } catch (cause) {
        if (shown.isLatest()) open.current = undefined;
        shown.at({ at: "failed", problem: wordsOf(cause), byOwnApp });
      }
    },
    [leave, showing, follow, beside],
  );

  /** The person goes to the service's page. In this same tab, nobody is here to hear the rest until they are back. */
  const go = useCallback(
    (sameTab: boolean) => {
      if (now?.step.at !== "page") return;
      const { server: id, name, account, step } = now;
      setNow({ ...now, step: { ...step, opened: true } });
      if (!sameTab) return;
      turn.current++;
      keepSignIn({ place, server: { id, name }, ...(account ? { account } : {}), id: step.id, url: step.url, byOwnApp: step.byOwnApp });
    },
    [now, place],
  );

  /** Takes up the one they left this part of the page for. */
  const takeUp = useCallback(async () => {
    const left = signInLeftAt(place);
    if (!left) return;
    turn.current++;
    const { id, url, byOwnApp } = left;
    const shown = showing(left, true);
    try {
      const state = await by.current.state(id, 0);
      if (!shown.isLatest()) return;
      forgetSignIn(left);
      open.current = id;
      // Nothing came of it yet: they turned back, or their browser couldn't open the last page.
      if (state.state === "waiting") shown.at({ at: "page", id, url, byOwnApp, opened: true });
      await follow(left, left, state, shown);
    } catch (cause) {
      if (!shown.isLatest()) return;
      open.current = undefined;
      forgetSignIn(left);
      // One the daemon knows nothing of was given up long ago, and there is nothing to say about it.
      if (!(cause instanceof ApiError && cause.status === 404)) shown.at({ at: "failed", problem: wordsOf(cause), byOwnApp });
    }
  }, [place, showing, follow]);
  useEffect(() => {
    void takeUp();
    // Going back in the browser can bring the page as it was, without opening it anew.
    const shown = ({ persisted }: PageTransitionEvent) => void (persisted && takeUp());
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, [takeUp]);

  /** Only the names, of accounts that are there. */
  const name = useCallback(
    ({ id, name }: Pick<ServerView, "id" | "name">) => {
      leave();
      setNow({ server: id, name, step: { at: "names" } });
    },
    [leave],
  );
  const stop = useCallback(() => {
    leave();
    setNow(undefined);
  }, [leave]);
  /** Goes on from the address their browser ended at, where that couldn't be opened. */
  const finish = useCallback((id: string, address: string) => by.current.finish(id, address), []);

  return useMemo(() => ({ now, beside, begin, go, name, stop, finish }), [now, beside, begin, go, name, stop, finish]);
}

export type SignIn = ReturnType<typeof useSigningIn>;

/** Signing in to an MCP server. `onSignedIn` reads the server anew and answers with it. */
export const useSignIn = (place: string, projectId: string | null, onSignedIn: (name: string) => Promise<ServerView>): SignIn =>
  useSigningIn(place, {
    start: ({ server, account }, asked) => api.signIn(projectId, server.name, { ...(account ? { account: account.id } : {}), ...asked }),
    state: api.signInState,
    finish: api.finishSignIn,
    cancel: api.cancelSignIn,
    signedIn: async ({ server, account }) => {
      const { accounts = [] } = await onSignedIn(server.name);
      return !account && accounts.length > 1 ? "names" : "done";
    },
  });

/** What a sign-in with ChatGPT is for. */
export const CHATGPT = { id: "chatgpt", name: "ChatGPT" } as const;

/** Signing in with ChatGPT, whose plan every project uses. */
export const useChatGptSignIn = (onConfig: (config: ConfigView) => void): SignIn =>
  useSigningIn("chatgpt", {
    start: ({ account }, { returnTo }) => api.chatGpt.signIn({ ...(account ? { account: account.id } : {}), ...(returnTo ? { returnTo } : {}) }),
    state: api.chatGpt.signInState,
    finish: api.chatGpt.finishSignIn,
    cancel: api.chatGpt.cancelSignIn,
    signedIn: async (_who, { first }) => {
      onConfig(await api.config());
      return first ? "welcome" : "done";
    },
  });

/** The site of a page to sign in at, for the person to see before they go there. */
export const siteAt = (url: string): string => new URL(url).host.replace(/^www\./, "");
