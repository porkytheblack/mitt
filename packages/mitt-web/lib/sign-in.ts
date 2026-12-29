import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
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
  | { readonly at: "page"; readonly id: string; readonly url: string; readonly byOwnApp: boolean }
  | { readonly at: "failed"; readonly problem: string; readonly byOwnApp: boolean }
  /** Several are signed in: the person says which is which. */
  | { readonly at: "names" }
  | { readonly at: "done" };

export interface SigningIn {
  /** The server's id. */
  readonly server: string;
  readonly name: string;
  /** The account that signs in again. */
  readonly account?: AccountView;
  readonly step: SignInStep;
}

/** Less than the daemon waits, so an answer always comes. */
const WAIT_MS = 20_000;

/** What went wrong, in words. */
const wordsOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

/**
 * One sign-in at a time, which goes on while its tray is closed: the person is
 * on the service's page then. `onSignedIn` reads the server anew and answers
 * with it.
 */
export function useSignIn(projectId: string | null, onSignedIn: (name: string) => Promise<ServerView>) {
  const [now, setNow] = useState<SigningIn>();
  /** Counts what was begun: whatever an earlier one still hears is for nobody. */
  const turn = useRef(0);
  const open = useRef<string>(undefined);
  const heard = useRef(onSignedIn);
  heard.current = onSignedIn;

  const leave = useCallback(() => {
    turn.current++;
    if (open.current) void api.cancelSignIn(open.current).catch(() => undefined);
    open.current = undefined;
  }, []);
  useEffect(() => () => void turn.current++, []);

  const begin = useCallback(
    async (server: Pick<ServerView, "id" | "name">, account?: AccountView, client?: OwnClient | null) => {
      leave();
      const mine = turn.current;
      const at = (step: SignInStep) => {
        if (turn.current === mine) setNow({ server: server.id, name: server.name, ...(account ? { account } : {}), step });
      };
      let byOwnApp = Boolean(client);
      at({ at: "asking" });
      try {
        const answer = await api.signIn(projectId, server.name, { ...(account ? { account: account.id } : {}), ...(client === undefined ? {} : { client }) });
        if ("needsClient" in answer) {
          const { redirectUrl, problem, own } = answer;
          return at({ at: "own-app", redirectUrl, problem, ...(own ? { own } : {}) });
        }
        const { id, url } = answer;
        byOwnApp = Boolean(answer.byOwnApp);
        if (turn.current !== mine) return void api.cancelSignIn(id).catch(() => undefined);
        open.current = id;
        at({ at: "page", id, url, byOwnApp });
        let state: SignInState = { state: "waiting" };
        while (state.state === "waiting" && turn.current === mine) state = await api.signInState(id, WAIT_MS);
        if (turn.current !== mine) return;
        open.current = undefined;
        if (state.state === "failed") return at({ at: "failed", problem: state.problem, byOwnApp });
        const { accounts = [] } = await heard.current(server.name);
        at({ at: !account && accounts.length > 1 ? "names" : "done" });
      } catch (cause) {
        if (turn.current === mine) open.current = undefined;
        at({ at: "failed", problem: wordsOf(cause), byOwnApp });
      }
    },
    [leave, projectId],
  );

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

  return useMemo(() => ({ now, begin, name, stop }), [now, begin, name, stop]);
}

export type SignIn = ReturnType<typeof useSignIn>;

/** The site of a page to sign in at, for the person to see before they go there. */
export const siteAt = (url: string): string => new URL(url).host.replace(/^www\./, "");
