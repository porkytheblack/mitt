"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { CHATGPT_USAGE } from "@/lib/models";
import { CHATGPT, goesOn, useChatGptSignIn, type SignIn } from "@/lib/sign-in";
import type { ChatGptAccount, ConfigView } from "@/lib/types";
import { ChatGptLogo, Icon, NameTile } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import { Tray, useTray, type TrayState } from "../ui/Tray";
import { Problem, useSaving } from "./parts";
import { ChooseButton, newSessionsUse, type RowProps } from "./provider";
import { Busy, Failed, Page } from "./SignInTray";

const ROW = "provider-chatgpt";

/** The line in the list, which the tray opens from. */
const line = () => document.getElementById(ROW);

/** ChatGPT's own button, as OpenAI has it look and called. */
function ContinueButton({ onPress }: { onPress: (from: HTMLElement) => void }) {
  return (
    <button type="button" className="button small chatgpt-button" data-oai-siwc-button="" onClick={(event) => onPress(event.currentTarget)}>
      <ChatGptLogo />
      Continue with ChatGPT
    </button>
  );
}

/** Signs the person in with ChatGPT, and says once that their plan is used from then on. */
function ChatGptTray({ tray, signIn }: { tray: TrayState; signIn: SignIn }) {
  const { now, begin, stop } = signIn;
  const step = now?.step;
  const done = step?.at === "done";
  const { close } = tray;
  useEffect(() => {
    if (!done) return;
    close();
    stop();
  }, [done, close, stop]);
  // What goes on by itself isn't ended by closing this. Anything else is.
  const shut: TrayState = { ...tray, close: () => (close(), goesOn(step) ? undefined : stop()) };
  return (
    <Tray tray={shut} title={step?.at === "welcome" ? "You're using your ChatGPT plan" : "Continue with ChatGPT"} step={step?.at ?? ""} direction="right" width={440}>
      <div className="tray-pad">
        {!step ? null : step.at === "asking" ? (
          <Busy>Asking OpenAI how to sign in…</Busy>
        ) : step.at === "connecting" ? (
          <Busy>You&apos;re signed in. Reading what you can use…</Busy>
        ) : step.at === "page" ? (
          <Page step={step} signIn={signIn} other={now.account ? `Sign in there as ${now.account.name}.` : undefined} example="http://127.0.0.1…/auth/callback?code=…" />
        ) : step.at === "failed" ? (
          <Failed step={step} onAgain={() => void begin(CHATGPT, now.account)} />
        ) : step.at === "welcome" ? (
          <div className="form">
            <p>What Mitt asks of OpenAI&apos;s models counts towards your ChatGPT plan. You can see how much that is, and set a limit for Mitt, in ChatGPT&apos;s settings.</p>
            <div className="tray-actions">
              <a className="button quiet" href={CHATGPT_USAGE} target="_blank" rel="noreferrer">
                Manage usage
              </a>
              <button type="button" className="button primary" data-autofocus onClick={shut.close}>
                Got it
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </Tray>
  );
}

/** ChatGPT among the providers: it has no key, but accounts, of which one's plan is used. */
export function ChatGptRow({ accounts, onConfig, ...row }: RowProps & { accounts: ReadonlyArray<ChatGptAccount>; onConfig: (config: ConfigView) => void }) {
  const signIn = useChatGptSignIn(onConfig);
  const tray = useTray(ROW);
  const { busy, problem, run } = useSaving();
  /** What the person should know of how it went. */
  const [notice, setNotice] = useState<string>();
  const begin = (account?: ChatGptAccount) => {
    setNotice(undefined);
    const { now } = signIn;
    // One that waits for the person is still open.
    if (!(now && now.account?.id === account?.id && goesOn(now.step))) void signIn.begin(CHATGPT, account && { id: account.id, name: account.name });
    tray.show(line());
  };
  // Back from OpenAI's page, they are where they left.
  const isBack = Boolean(signIn.now?.back);
  const { show } = tray;
  useEffect(() => {
    if (!isBack) return;
    const from = line();
    from?.scrollIntoView({ block: "center" });
    show(from);
  }, [isBack, show]);

  const active = accounts.find((account) => account.active);
  const ready = active?.signedIn && active.usesPlan;
  const others = accounts.length > 1;
  const use = (account: ChatGptAccount) => void run(async () => onConfig(await api.chatGpt.use(account.id)));
  const signOut = (account: ChatGptAccount, forget: boolean) =>
    void run(async () => {
      setNotice(undefined);
      const { ended, config } = await api.chatGpt.signOut(account.id, forget);
      onConfig(config);
      if (!ended) setNotice(`You are signed out here, but OpenAI couldn't be told, so ${account.name} may still be signed in there. End it in ChatGPT's settings, where Mitt is among your apps.`);
    });
  /** What can be done with one that has signed in. */
  const doesWith = (account: ChatGptAccount): MenuItem[] => [
    { label: "Sign in again", icon: "refresh", run: () => begin(account) },
    ...(account.signedIn ? [{ label: "Sign out", icon: "close", danger: true, run: () => signOut(account, false) } as const] : []),
    { label: account.signedIn ? "Sign out and forget" : "Forget", icon: "trash", danger: true, run: () => signOut(account, true) },
  ];
  const items: MenuItem[] = [
    { label: "Manage usage", icon: "out", run: () => void window.open(CHATGPT_USAGE, "_blank", "noreferrer") },
    { label: "Add another account", icon: "plus", run: () => begin() },
    ...(!others && accounts[0] ? doesWith(accounts[0]) : []),
  ];
  return (
    <li id={ROW} className="provider-block">
      <div className="provider" data-set={ready ? "" : undefined}>
        <NameTile name={row.provider.name} />
        <div className="set-text">
          <span className="set-label">{row.provider.name}</span>
          <span className="set-note">
            {active?.signedIn && !active.usesPlan
              ? `Signed in as ${active.name}, without leave to use the plan`
              : ready
                ? [row.inUse ? newSessionsUse(row.inUse) : "OpenAI's models", `on ${active.name}'s plan`].join(", ")
                : "OpenAI's models, on your own ChatGPT plan"}
          </span>
        </div>
        {ready ? (
          <>
            <span className="pill" data-tone="ok">
              <Icon name="check" />
              Signed in
            </span>
            <ChooseButton {...row} />
          </>
        ) : active?.signedIn ? (
          <button type="button" className="button small" onClick={() => begin(active)}>
            Allow it
          </button>
        ) : (
          <ContinueButton onPress={() => begin(active)} />
        )}
        {accounts.length ? <Menu label="More for ChatGPT" items={items} width={220} /> : null}
      </div>
      {others ? (
        <div className="accounts provider-accounts">
          <ul aria-label="Your ChatGPT accounts">
            {accounts.map((account) => (
              <li key={account.id} className="account">
                <span className="account-name">{account.name}</span>
                {!account.signedIn ? (
                  <button type="button" className="button small" onClick={() => begin(account)}>
                    Sign in again
                  </button>
                ) : !account.usesPlan ? (
                  <span className="pill">Without its plan</span>
                ) : account.active ? (
                  <span className="pill" data-tone="ok">
                    In use
                  </span>
                ) : (
                  <button type="button" className="button small" disabled={busy} aria-label={`Use ${account.name}'s plan`} onClick={() => use(account)}>
                    Use its plan
                  </button>
                )}
                <Menu label={`More for ${account.name}`} items={doesWith(account)} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {problem || notice ? (
        <div className="provider-says">
          <Problem>{problem}</Problem>
          {notice && !problem ? <p className="form-note form-warning">{notice}</p> : null}
        </div>
      ) : null}
      <ChatGptTray tray={tray} signIn={signIn} />
    </li>
  );
}
