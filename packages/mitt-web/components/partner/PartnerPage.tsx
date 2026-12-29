"use client";

import { useRef, type Ref } from "react";
import { useFollow } from "@/lib/follow";
import type { HubStatus } from "@/lib/hub";
import type { Letter, LetterSession, Partner } from "@/lib/partner";
import { urlOf } from "@/lib/routes";
import { useNow } from "@/lib/time";
import type { ListedSession } from "@/lib/types";
import { Markdown } from "../chat/Markdown";
import { Said } from "../chat/Said";
import { Mitt } from "../mitt/Mitt";
import { Arrive, Unfold } from "../motion";
import { Nothing } from "../settings/parts";
import { SessionEnd } from "../shell/SessionEnd";
import { Icon, NameTile } from "../ui/Icon";
import { useTray } from "../ui/Tray";
import { LetterBox, type LetterBoxHandle } from "./LetterBox";
import { PartnerTray } from "./PartnerTray";

const STARTERS = ["What is still open in my projects?", "Remind me tomorrow at 9:00 to ", "Remember that "];

interface Sessions {
  readonly sessions: ReadonlyArray<ListedSession> | undefined;
  readonly waiting: ReadonlySet<string>;
  readonly onSession: (projectId: string, sessionId: string) => void;
}

/** The session a message is about, as it stands now, and the way there. */
function SessionCard({ about: { projectId, id, title }, sessions, waiting, onSession }: { about: LetterSession } & Sessions) {
  const now = useNow(30_000);
  const listed = sessions?.find((session) => session.id === id);
  const project = listed?.instance.name;
  return (
    <a
      className="letter-session"
      href={urlOf({ kind: "session", projectId, sessionId: id })}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        onSession(projectId, id);
      }}
    >
      <NameTile name={project ?? title ?? "Session"} />
      <span className="session-text">
        <span className="session-title">{listed?.title || title || "Untitled session"}</span>
        <span className="session-about">
          <span>{project ?? "Session"}</span>
        </span>
      </span>
      {listed ? <SessionEnd session={listed} waiting={waiting.has(id)} now={now} /> : null}
    </a>
  );
}

function LetterView({ letter, sentFrom, ...sessions }: { letter: Letter; sentFrom: DOMRect | undefined } & Sessions) {
  switch (letter.kind) {
    case "said":
      return (
        <Arrive from={letter.key.startsWith("u:") ? sentFrom : undefined} className="said">
          <Said item={letter.item} />
        </Arrive>
      );
    case "note":
      return (
        <p className="note" data-tone={letter.item.tone}>
          {letter.item.text}
        </p>
      );
    case "sent":
      return (
        <div className="letter">
          <div className="reply" data-fresh={letter.live ? "" : undefined}>
            <Markdown text={letter.text} />
          </div>
          {letter.session ? <SessionCard about={letter.session} {...sessions} /> : null}
        </div>
      );
  }
}

/** The conversation with the person's own agent, as with anybody they write to. */
export function PartnerPage({
  partner,
  box,
  hub,
  onMenu,
  ...sessions
}: {
  partner: Partner;
  box: Ref<LetterBoxHandle>;
  hub: HubStatus;
  onMenu: () => void;
} & Sessions) {
  const { view, letters, loading, problem, busy, send, stop, change } = partner;
  const tray = useTray("partner");
  const follow = useFollow("partner");
  const dock = useRef<HTMLDivElement>(null);
  const sentFrom = useRef<DOMRect>(undefined);
  if (!view) return null;
  return (
    <div className="bench">
      <header className="topbar">
        <button type="button" className="icon-button" onClick={onMenu} title="Sessions (⌘B)" aria-label="Show or hide sessions">
          <Icon name="sidebar" />
        </button>
        <h1 className="title">{view.name}</h1>
        <span className="spacer" />
        {hub === "retrying" ? (
          <span className="pill" data-tone="sun" role="status">
            Reconnecting…
          </span>
        ) : null}
        <button type="button" className="icon-button" data-tray="partner" aria-expanded={tray.open} aria-label={`What ${view.name} goes by`} title="Its name, and the morning brief" onClick={(event) => tray.show(event.currentTarget)}>
          <Icon name="sliders" />
        </button>
      </header>
      <div className="stage" data-at="session">
        <div className="above scroller" ref={follow.scroller} onScroll={follow.onScroll}>
          <div className="column letters" ref={follow.content} role="log" aria-label={`Messages with ${view.name}`}>
            {problem ? <p className="problem">{problem}</p> : null}
            {!loading && !letters.length && !busy ? (
              <Nothing title={`This is ${view.name}, an agent of your own`}>Ask for something to be done, remembered or looked after. Work on a project goes to a session, and you hear here what came of it.</Nothing>
            ) : null}
            {letters.map((letter) => (
              <LetterView key={letter.key} letter={letter} sentFrom={sentFrom.current} {...sessions} />
            ))}
            <Unfold open={busy}>
              <p className="letter-busy" role="status">
                <span className="session-works">
                  <Mitt mood="walk" scale={1} grounded={false} />
                </span>
                Busy
              </p>
            </Unfold>
          </div>
        </div>
        <div className="dock" ref={dock}>
          {!loading && !letters.length ? (
            <div className="letter-starters">
              {STARTERS.map((text) => (
                <button key={text} type="button" className="button small" onClick={() => typeof box === "object" && box?.current?.fill(text)}>
                  {text.trim()}
                  {text.endsWith(" ") ? "…" : ""}
                </button>
              ))}
            </div>
          ) : null}
          <LetterBox
            ref={box}
            name={view.name}
            busy={busy}
            onSend={(text) => {
              sentFrom.current = dock.current?.getBoundingClientRect();
              follow.jump("instant");
              send(text);
            }}
            onStop={stop}
          />
        </div>
      </div>
      <PartnerTray tray={tray} view={view} onChange={change} />
    </div>
  );
}
