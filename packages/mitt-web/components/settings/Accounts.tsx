"use client";

import { api } from "@/lib/api";
import type { AccountView, ServerView, Setup } from "@/lib/setup";
import { siteAt } from "@/lib/sign-in";
import { Icon } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { Group, Line, Problem, useSaving } from "./parts";

export interface AccountActions {
  /** Signs in: as one more, or as one that is there. */
  readonly signIn: (server: ServerView, account?: AccountView) => void;
  readonly name: (server: ServerView) => void;
}

/** Who the person is signed in as at a server. */
export function Accounts({ server, projectId, actions, onServer }: { server: ServerView; projectId: string | null; actions: AccountActions; onServer: (server: ServerView) => void }) {
  const { busy, problem, run } = useSaving();
  const { accounts = [] } = server;
  const signOut = ({ id }: AccountView) => void run(async () => onServer(await api.signOut(projectId, server.name, id)));
  return (
    <div className="accounts">
      <ul aria-label={`Your accounts at ${server.name}`}>
        {accounts.map((account) => (
          <li key={account.id} className="account">
            <span className="account-name">{account.name}</span>
            {account.state === "sign-in" ? (
              <button type="button" className="button small" onClick={() => actions.signIn(server, account)}>
                Sign in again
              </button>
            ) : account.state === "failed" ? (
              <span className="pill" data-tone="bad" title={account.problem}>
                Can&apos;t connect
              </span>
            ) : (
              <span className="pill" data-tone="ok">
                Signed in
              </span>
            )}
            <Menu
              label={`More for the account ${account.name}`}
              items={[
                { label: "Rename", icon: "pencil", run: () => actions.name(server) },
                { label: "Sign in again", icon: "refresh", run: () => actions.signIn(server, account) },
                { label: "Sign out", icon: "close", danger: true, run: () => signOut(account) },
              ]}
            />
          </li>
        ))}
      </ul>
      <Problem>{problem}</Problem>
      <button type="button" className="link add-account" disabled={busy} onClick={() => actions.signIn(server)}>
        <Icon name="plus" />
        Add another account
      </button>
    </div>
  );
}

/** Accounts whose server is gone: the person can still sign out of them. */
export function UnusedAccounts({ accounts, projectId, onSetup }: { accounts: Setup["unusedAccounts"]; projectId: string | null; onSetup: (setup: Setup) => void }) {
  const { busy, problem, run } = useSaving();
  if (!accounts.length) return null;
  return (
    <Group title="Accounts without a server" about="No server here uses them. They are there again when you add one with the same address.">
      <ul>
        {accounts.map(({ id, name, url }) => (
          <li key={id}>
            <Line label={name} about={siteAt(url)}>
              <button type="button" className="button small" disabled={busy} onClick={() => void run(async () => onSetup(await api.signOutUnused(projectId, id)))}>
                Sign out
              </button>
            </Line>
          </li>
        ))}
      </ul>
      <Problem>{problem}</Problem>
    </Group>
  );
}
