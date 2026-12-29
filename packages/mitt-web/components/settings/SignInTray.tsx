"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import type { AccountView, ServerView } from "@/lib/setup";
import { siteAt, type OwnClient, type SignIn, type SignInStep } from "@/lib/sign-in";
import { CopyButton } from "../chat/Code";
import { Mitt } from "../mitt/Mitt";
import { Unfold } from "../motion";
import { Tray, type TrayState } from "../ui/Tray";
import { KeyNote, Problem, useSaving } from "./parts";

type StepOf<At extends SignInStep["at"]> = Extract<SignInStep, { readonly at: At }>;

function Asking({ name }: { name: string }) {
  return (
    <div className="thing-wait">
      <Mitt mood="run" scale={2} />
      <span>Asking {name} how to sign in…</span>
    </div>
  );
}

/** The service's page, which opens beside this one, and the wait until the person is done there. */
function Page({ step: { id, url, byOwnApp }, other, onOtherApp }: { step: StepOf<"page">; other: string | undefined; onOtherApp: () => void }) {
  const [opened, setOpened] = useState(false);
  const [elsewhere, setElsewhere] = useState(false);
  const { busy, problem, run } = useSaving();
  const site = siteAt(url);
  const finish = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const address = String(new FormData(event.currentTarget).get("address") ?? "").trim();
    if (address) void run(() => api.finishSignIn(id, address));
  };
  return (
    <div className="form">
      {opened ? (
        <div className="thing-wait" role="status">
          <Mitt mood="watch" scale={2} />
          <span>Waiting for you to finish at {site}…</span>
        </div>
      ) : (
        <p>You sign in at {site}, which opens beside this page, and say there what Mitt may do. Mitt never sees your password.</p>
      )}
      {other ? <p className="form-note form-warning">{other}</p> : null}
      <Unfold open={elsewhere}>
        <form className="field" onSubmit={finish}>
          <span>The address your browser ended at</span>
          <div className="add-line">
            <input name="address" className="mono" placeholder="http://localhost…/callback?code=…" aria-label="The address your browser ended at" autoComplete="off" spellCheck={false} />
            <button type="submit" className="button small" disabled={busy}>
              Finish
            </button>
          </div>
        </form>
      </Unfold>
      <Problem>{problem}</Problem>
      {opened && !elsewhere ? (
        <button type="button" className="link add-pair" onClick={() => setElsewhere(true)}>
          The last page there didn&apos;t load
        </button>
      ) : null}
      {byOwnApp && !opened ? (
        <button type="button" className="link add-pair" onClick={onOtherApp}>
          Use another app of yours
        </button>
      ) : null}
      <div className="tray-actions">
        <a className={opened ? "button quiet" : "button primary"} href={url} target="_blank" rel="noreferrer" data-autofocus onClick={() => setOpened(true)}>
          {opened ? "Open it again" : `Open ${site}`}
        </a>
      </div>
    </div>
  );
}

/** For a service that lets in no app it doesn't know: one of the person's own. */
function OwnApp({ name, step: { redirectUrl, problem, own }, onGiven }: { name: string; step: StepOf<"own-app">; onGiven: (client: OwnClient) => void }) {
  const [id, setId] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const secret = String(new FormData(event.currentTarget).get("secret") ?? "").trim();
    if (id.trim()) onGiven({ clientId: id.trim(), ...(secret ? { clientSecret: secret } : {}) });
  };
  return (
    <form className="form" autoComplete="off" onSubmit={submit}>
      <p>{problem} Make one of your own there. You need it once, for all your accounts.</p>
      {own ? (
        <ol className="own-app-steps">
          {own.steps.map((step, index) => (
            <li key={step}>
              {step}{" "}
              {index === 0 ? (
                <a className="link" href={own.page} target="_blank" rel="noreferrer">
                  Open {siteAt(own.page)}
                </a>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
      <div className="field">
        <span>Address to send you back to</span>
        <div className="add-line">
          <code className="own-app-address">{redirectUrl}</code>
          <CopyButton text={redirectUrl} />
        </div>
      </div>
      <label className="field">
        <span>Client ID</span>
        <input className="mono" value={id} onChange={(event) => setId(event.target.value)} data-autofocus autoComplete="off" spellCheck={false} />
      </label>
      <label className="field">
        <span>Client secret</span>
        <input name="secret" type="password" autoComplete="off" placeholder={`if ${name} gave you one`} spellCheck={false} />
      </label>
      <KeyNote>Both go to your config file, readable only by you.</KeyNote>
      <div className="tray-actions">
        <button type="submit" className="button primary" disabled={!id.trim()}>
          Next
        </button>
      </div>
    </form>
  );
}

function Failed({ step: { problem, byOwnApp }, onAgain, onOtherApp }: { step: StepOf<"failed">; onAgain: () => void; onOtherApp: () => void }) {
  return (
    <div className="form">
      <Problem>{problem}</Problem>
      <div className="tray-actions">
        {byOwnApp ? (
          <button type="button" className="button quiet" onClick={onOtherApp}>
            Change the app
          </button>
        ) : null}
        <button type="button" className="button primary" onClick={onAgain}>
          Try again
        </button>
      </div>
    </div>
  );
}

/** What the person calls each account. Mitt and its agents tell them apart by these. */
function Names({ server, accounts, projectId, onServer, onDone }: { server: ServerView; accounts: ReadonlyArray<AccountView>; projectId: string | null; onServer: (server: ServerView) => void; onDone: () => void }) {
  const [names, setNames] = useState<Readonly<Record<string, string>>>({});
  const { busy, problem, run } = useSaving();
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(async () => {
      for (const { id, name } of accounts) {
        const next = names[id]?.trim();
        if (next && next !== name) onServer(await api.renameAccount(projectId, server.name, id, next));
      }
    });
    if (saved) onDone();
  };
  return (
    <form className="form" autoComplete="off" onSubmit={(event) => void save(event)}>
      <p>{accounts.length > 1 ? "Mitt tells your accounts apart by their names, so call them what you would say: Work, Home." : "Call it what you would say, such as Work."}</p>
      {accounts.map(({ id, name }, index) => (
        <label className="field" key={id}>
          <span>{accounts.length > 1 ? `Account ${index + 1}` : "Name"}</span>
          <input value={names[id] ?? name} onChange={(event) => setNames((was) => ({ ...was, [id]: event.target.value }))} maxLength={40} {...(index === accounts.length - 1 ? { "data-autofocus": true } : {})} spellCheck={false} />
        </label>
      ))}
      <Problem>{problem}</Problem>
      <div className="tray-actions">
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? "Saving…" : "Save names"}
        </button>
      </div>
    </form>
  );
}

const TITLES: Partial<Record<SignInStep["at"], (server: string) => string>> = {
  "own-app": (server) => `Your own app at ${server}`,
  names: () => "Which account is which",
};

/** Signs the person in to a server, as one more account or as one that has run out. */
export function SignInTray({ tray, signIn, server, projectId, onServer }: { tray: TrayState; signIn: SignIn; server: ServerView | undefined; projectId: string | null; onServer: (server: ServerView) => void }) {
  const { now, begin, stop } = signIn;
  const step = now?.step;
  const done = step?.at === "done";
  const { close } = tray;
  useEffect(() => {
    if (!done) return;
    close();
    stop();
  }, [done, close, stop]);
  const accounts = server?.accounts ?? [];
  const again = (client?: OwnClient | null) => {
    if (server) void begin(server, now?.account, client);
  };
  const other = now?.account ? `Sign in there as the one you call ${now.account.name}.` : accounts.length ? "Your browser may still be signed in there as somebody else. Change to the account you want to add first." : undefined;
  // On the service's page the person is elsewhere: closing this leaves the sign-in open. Anywhere else it ends it.
  const shut: TrayState = { ...tray, close: () => (close(), step?.at === "page" ? undefined : stop()) };
  return (
    <Tray tray={shut} title={step && server ? (TITLES[step.at]?.(server.name) ?? `Sign in to ${server.name}`) : "Sign in"} step={step?.at ?? ""} direction="right" width={440}>
      <div className="tray-pad">
        {!step || !server ? null : step.at === "asking" ? (
          <Asking name={server.name} />
        ) : step.at === "page" ? (
          <Page step={step} other={other} onOtherApp={() => again(null)} />
        ) : step.at === "own-app" ? (
          <OwnApp name={server.name} step={step} onGiven={again} />
        ) : step.at === "failed" ? (
          <Failed step={step} onAgain={() => again()} onOtherApp={() => again(null)} />
        ) : step.at === "names" ? (
          <Names server={server} accounts={accounts} projectId={projectId} onServer={onServer} onDone={shut.close} />
        ) : null}
      </div>
    </Tray>
  );
}
