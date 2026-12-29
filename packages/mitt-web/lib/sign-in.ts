import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "./api";
import { useComputer } from "./computer";
import { forgetSignIn, keepSignIn, signInLeftAt } from "./left-sign-in";
import type { AccountView, ServerView } from "./setup";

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

export type SignInState = { readonly state: "waiting" } | { readonly state: "done"; readonly account: { readonly id: string; readonly name: string } } | { readonly state: "failed"; readonly problem: string };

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
  | { readonly at: "done" };

/** Whom a sign-in is for. */
interface Who {
  readonly server: Pick<ServerView, "id" | "name">;
  /** The account that signs in again. */
  readonly account?: AccountView | undefined;
}

export interface SigningIn {
  /** The server's id. */
  readonly server: string;
  readonly name: string;
  readonly account?: AccountView;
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
 * belongs to. `onSignedIn` reads the server anew and answers with it.
 */
export function useSignIn(place: string, projectId: string | null, onSignedIn: (name: string) => Promise<ServerView>) {
  const [now, setNow] = useState<SigningIn>();
  /** Counts what was begun: whatever an earlier one still hears is for nobody. */
  const turn = useRef(0);
  const open = useRef<string>(undefined);
  const heard = useRef(onSignedIn);
  heard.current = onSignedIn;
  // Mitt on another computer: the service can't lead back from there, so its page opens beside this one.
  const beside = useComputer() !== undefined;

  const leave = useCallback(() => {
    turn.current++;
    if (open.current) void api.cancelSignIn(open.current).catch(() => undefined);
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
    while (state.state === "waiting" && isLatest()) state = await api.signInState(id, WAIT_MS);
    if (!isLatest()) return;
    open.current = undefined;
    if (state.state === "failed") return at({ at: "failed", problem: state.problem, byOwnApp });
    at({ at: "connecting" });
    const { accounts = [] } = await heard.current(who.server.name);
    at({ at: !who.account && accounts.length > 1 ? "names" : "done" });
  }, []);

  const begin = useCallback(
    async (server: Pick<ServerView, "id" | "name">, account?: AccountView, client?: OwnClient | null) => {
      leave();
      const who = { server, account };
      const shown = showing(who);
      let byOwnApp = Boolean(client);
      shown.at({ at: "asking" });
      try {
        const answer = await api.signIn(projectId, server.name, { ...(account ? { account: account.id } : {}), ...(client === undefined ? {} : { client }), ...(beside ? {} : { returnTo: location.href }) });
        if ("needsClient" in answer) {
          const { redirectUrl, problem, own } = answer;
          return shown.at({ at: "own-app", redirectUrl, problem, ...(own ? { own } : {}) });
        }
        const { id, url } = answer;
        byOwnApp = Boolean(answer.byOwnApp);
        if (!shown.isLatest()) return void api.cancelSignIn(id).catch(() => undefined);
        open.current = id;
        shown.at({ at: "page", id, url, byOwnApp, opened: false });
        await follow(who, { id, byOwnApp }, { state: "waiting" }, shown);
      } catch (cause) {
        if (shown.isLatest()) open.current = undefined;
        shown.at({ at: "failed", problem: wordsOf(cause), byOwnApp });
      }
    },
    [leave, showing, follow, projectId, beside],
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
      const state = await api.signInState(id, 0);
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

  return useMemo(() => ({ now, beside, begin, go, name, stop }), [now, beside, begin, go, name, stop]);
}

export type SignIn = ReturnType<typeof useSignIn>;

/** The site of a page to sign in at, for the person to see before they go there. */
export const siteAt = (url: string): string => new URL(url).host.replace(/^www\./, "");
