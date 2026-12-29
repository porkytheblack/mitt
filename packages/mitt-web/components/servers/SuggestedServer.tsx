"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api } from "@/lib/api";
import { plural } from "@/lib/describe";
import { urlOf } from "@/lib/routes";
import { joinCommand } from "@/lib/servers";
import type { SuggestedServer, SuggestionView } from "@/lib/setup";
import { goesOn, useSignIn } from "@/lib/sign-in";
import { isNews, stageOf, typedIn } from "@/lib/suggested-server";
import { Mitt } from "../mitt/Mitt";
import { Segmented, Smooth } from "../motion";
import { KeyNote, Problem, useSaving } from "../settings/parts";
import { SignInTray } from "../settings/SignInTray";
import { NameTile } from "../ui/Icon";
import { useTray } from "../ui/Tray";

/** The suggestion as the daemon has it: read again when the person comes back to the page, for they may have seen to it elsewhere. */
function useSuggestion({ threadId, id }: SuggestedServer) {
  const [view, setView] = useState<SuggestionView>();
  const which = useMemo(() => ({ threadId, id }), [threadId, id]);
  useEffect(() => {
    let live = true;
    const read = async () => {
      if (document.visibilityState !== "visible") return;
      const now = await api.suggestedServer(which);
      if (live) setView(isNews(now) ? await api.checkSuggested(which) : now);
    };
    // One that is gone, or a daemon that doesn't answer: there is nothing to show.
    const look = () => void read().catch(() => undefined);
    look();
    document.addEventListener("visibilitychange", look);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", look);
    };
  }, [which]);
  return { view, setView, which };
}

/** What would be added, word for word: it is what they say yes to. */
function Place({ server, by }: Pick<SuggestionView, "server" | "by">) {
  const onWeb = "url" in server;
  return (
    <div className="server-place">
      <span>{onWeb ? "On the web, at" : "Runs this program on your computer"}</span>
      <code>{onWeb ? server.url : joinCommand([server.command, ...server.args])}</code>
      <span>
        {by ? (
          <>
            From the public registry, where <strong>{by}</strong> published it.
          </>
        ) : (
          "It isn't from the registry: Mitt found it by itself. Check that it is the one you mean."
        )}
      </span>
    </div>
  );
}

/** What only the person can fill in. It goes from here to the daemon, and no agent hears of it. */
function Asks({ asks, again }: Pick<SuggestionView, "asks"> & { again: boolean }) {
  if (!asks.length) return null;
  return (
    <>
      {asks.map(({ name, about, optional }) => (
        <label className="field" key={name}>
          <span>
            {name}
            {optional ? " (it works without)" : ""}
          </span>
          {about ? <span className="form-note">{about}</span> : null}
          <input name={name} type="password" className="mono" autoComplete="off" spellCheck={false} required={!optional && !again} placeholder={again ? "to change it" : undefined} />
        </label>
      ))}
      <KeyNote>{asks.length > 1 ? "They go" : "It goes"} to your config file, readable only by you. No agent sees {asks.length > 1 ? "them" : "it"}.</KeyNote>
    </>
  );
}

/** How it came out, in a line. */
function Outcome({ name, children, action }: { name?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="server-outcome">
      {name ? <NameTile name={name} /> : null}
      <span>{children}</span>
      {action}
    </div>
  );
}

/**
 * An MCP server an agent suggests, for the person to add, sign in to or leave
 * out right where they are talking. Only this adds it. The agent hears what
 * came of it, and goes on.
 */
export function SuggestedServerCard({ suggested }: { suggested: SuggestedServer }) {
  const { view, setView, which } = useSuggestion(suggested);
  const { busy, problem, run } = useSaving();
  const [everywhere, setEverywhere] = useState<boolean>();
  /** They left it out, and changed their mind. */
  const [afterAll, setAfterAll] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const tray = useTray("sign-in");
  const projectId = view?.project?.id ?? null;
  const signIn = useSignIn(
    `suggested:${which.threadId}:${which.id}`,
    projectId,
    useCallback(async () => {
      const next = await api.checkSuggested(which);
      setView(next);
      if (!next.now) throw new Error("It was taken out again.");
      return next.now;
    }, [which, setView]),
  );
  // Back from the service's page, they see how it goes on.
  const isBack = Boolean(signIn.now?.back && view?.now);
  const { show } = tray;
  useEffect(() => {
    if (isBack) show(button.current ?? undefined);
  }, [isBack, show]);
  if (!view) return null;

  const { name, title = name, about, why, server, by, asks, project, now } = view;
  const stage = afterAll && view.state === "declined" ? "open" : stageOf(view);
  const forAll = everywhere ?? view.everywhere;
  const settings = (
    <a className="link" href={urlOf({ kind: "settings", section: "servers", projectId })}>
      Open the settings
    </a>
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = typedIn(event.currentTarget);
    // One that is added is only tried again, unless they typed another key.
    const add = stage === "open" || Object.keys(values).length > 0;
    void run(async () => setView(await (add ? api.addSuggested({ ...which, everywhere: forAll, values }) : api.checkSuggested(which))));
  };
  const beginSignIn = () => {
    if (!now) return;
    // One that waits for them on the service's page is still open.
    if (!goesOn(signIn.now?.step)) void signIn.begin(now);
    tray.show(button.current ?? undefined);
  };

  const card = (question: string, line: string | undefined, children: ReactNode) => (
    <div className="ask-card">
      <div className="ask-top">
        <NameTile name={name} size="large" />
        <div className="ask-head">
          <h2 className="ask-question">{question}</h2>
          {line ? <p className="ask-why">{line}</p> : null}
        </div>
      </div>
      {children}
      <Problem>{problem}</Problem>
    </div>
  );
  const waiting = (
    <div className="thing-wait" role="status">
      <Mitt mood="run" scale={2} />
      <span>{"url" in server ? "Connecting to it…" : "Starting it to see its tools…"}</span>
    </div>
  );

  const shown = () => {
    switch (stage) {
      case "open":
        return card(
          `Add ${title}?`,
          why,
          <form className="form" autoComplete="off" onSubmit={submit}>
            {about ? <p className="ask-review">{about}</p> : null}
            <Place server={server} by={by} />
            <Asks asks={asks} again={false} />
            {project ? (
              <Segmented
                segments={[
                  { value: "all", label: "In every project" },
                  { value: "one", label: `Only in ${project.name}` },
                ]}
                value={forAll ? "all" : "one"}
                onChange={(value) => setEverywhere(value === "all")}
                label="Where Mitt has it"
                className="wide"
              />
            ) : null}
            {busy ? (
              waiting
            ) : (
              <div className="ask-actions">
                <button type="submit" className="button sun">
                  Add
                </button>
                <button type="button" className="button" onClick={() => (afterAll ? setAfterAll(false) : void run(async () => setView(await api.declineSuggested(which))))}>
                  Not now
                </button>
              </div>
            )}
          </form>,
        );
      case "sign-in":
        return card(
          `Sign in to ${title}`,
          now?.accounts?.length ? "Your sign-in there has run out." : "It is added, and wants to know who you are.",
          <div className="ask-actions">
            <button type="button" className="button sun" ref={button} data-tray="sign-in" onClick={beginSignIn}>
              Sign in
            </button>
          </div>,
        );
      case "failed":
        return card(
          `${title} doesn't work yet`,
          "It is added, but gave no answer Mitt can use.",
          <form className="form" autoComplete="off" onSubmit={submit}>
            <pre className="thing-problem server-problem">{now?.problem ?? "It stopped before it answered."}</pre>
            <Asks asks={asks} again />
            {busy ? (
              waiting
            ) : (
              <div className="ask-actions">
                <button type="submit" className="button sun">
                  Try again
                </button>
                {settings}
              </div>
            )}
          </form>,
        );
      case "works":
        return (
          <Outcome name={name}>
            {title} is added{now?.tools ? <span className="pill" data-tone="ok">{plural(now.tools.length, "tool")}</span> : null}
          </Outcome>
        );
      case "resting":
        return (
          <Outcome name={name} action={settings}>
            {title} is added, but not in use.
          </Outcome>
        );
      case "declined":
        return (
          <Outcome
            action={
              <button type="button" className="link" onClick={() => setAfterAll(true)}>
                Add it after all
              </button>
            }
          >
            You left {title} out.
          </Outcome>
        );
      case "gone":
        return <Outcome>{title} was added, and taken out again.</Outcome>;
    }
  };

  return (
    <>
      <Smooth className="suggested-server">{shown()}</Smooth>
      {now ? <SignInTray tray={tray} signIn={signIn} server={now} projectId={projectId} onServer={(next) => setView({ ...view, now: next })} /> : null}
    </>
  );
}
