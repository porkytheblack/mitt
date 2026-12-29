"use client";

import { homePath } from "@/lib/describe";
import { shortName, type Start } from "@/lib/start";
import { useNow } from "@/lib/time";
import type { ListedSession } from "@/lib/types";
import { SessionEnd } from "../shell/SessionEnd";
import { NameTile, WorkspaceMark } from "../ui/Icon";

/** Ways to start, where the kit in use has none of its own. */
const STARTS = ["Explain how this project is put together", "Run the tests and fix what fails", "Review my uncommitted changes"];
/** The same for a folder with nothing in it. */
const STARTS_ANEW = ["Make a one-page website for a small café", "Write a script that sorts a folder of photos by date", "Compare three ways to do something, in a table"];
/** The most that are shown. */
const STARTS_SHOWN = 4;
/** Sessions to carry on with here: the latest few. The sidebar has the rest. */
const LATEST = 3;

/** The question at the top of a new session. The project in it, which may still be on its way, is a button that changes it. */
export function HomeWords({ start: { choice, coming, inNewFolder }, onPick }: { start: Start; onPick: (from: HTMLElement) => void }) {
  const project = choice ? { name: choice.name, where: homePath(choice.root) } : coming ? { name: shortName(coming.id), where: coming.id } : inNewFolder ? { name: "a new folder", where: "Made for this session" } : undefined;
  return (
    <div className="words">
      <h1 className="words-title">
        {project ? (
          <>
            What should Mitt do in{" "}
            <button type="button" className="words-project" data-tray="project" title={`${project.where}: choose another project`} onClick={(event) => onPick(event.currentTarget)}>
              {project.name}
            </button>
            ?
          </>
        ) : (
          <>
            Mitt needs{" "}
            <button type="button" className="words-project" data-tray="project" onClick={(event) => onPick(event.currentTarget)}>
              a project
            </button>{" "}
            to work in
          </>
        )}
      </h1>
      {project ? <p className="words-where">{project.where}</p> : null}
    </div>
  );
}

/** One of the latest sessions, as a card to carry on with. */
function Latest({ session, waiting, now, onOpen }: { session: ListedSession; waiting: boolean; now: number; onOpen: () => void }) {
  return (
    <li>
      <button type="button" className="latest" onClick={onOpen}>
        <NameTile name={session.instance.name} />
        <span className="latest-text">
          <span className="latest-title">{session.title || "Untitled session"}</span>
          <span className="latest-about" data-waiting={waiting ? "" : undefined}>
            {waiting ? "Waiting for you" : session.instance.name}
            <WorkspaceMark workspace={session.workspace} />
          </span>
        </span>
        <SessionEnd session={session} waiting={waiting} now={now} />
      </button>
    </li>
  );
}

/** Under the composer: the latest sessions, and a few ways to start. */
export function HomeBelow({
  starters,
  anew,
  recents,
  waiting,
  onOpen,
  onStart,
}: {
  /** The kit's own ways to start. */
  starters: ReadonlyArray<string> | undefined;
  /** It starts in a folder with nothing in it. */
  anew: boolean;
  /** Home's: the latest sessions across projects. A new session's page leaves them out. */
  recents: ReadonlyArray<ListedSession>;
  waiting: ReadonlySet<string>;
  onOpen: (session: ListedSession) => void;
  onStart: (text: string) => void;
}) {
  const now = useNow(30_000);
  const latest = recents.slice(0, LATEST);
  return (
    <div className="home-more">
      <ul className="starts" aria-label="Ways to start">
        {(starters?.length ? starters : anew ? STARTS_ANEW : STARTS).slice(0, STARTS_SHOWN).map((start) => (
          <li key={start}>
            <button type="button" className="start" onClick={() => onStart(start)}>
              {start}
            </button>
          </li>
        ))}
      </ul>
      {latest.length ? (
        <section className="carry" aria-labelledby="carry-on">
          <h2 className="carry-title" id="carry-on">
            Carry on
          </h2>
          <ul className="latest-list">
            {latest.map((session) => (
              <Latest key={session.id} session={session} waiting={waiting.has(session.id)} now={now} onOpen={() => onOpen(session)} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
