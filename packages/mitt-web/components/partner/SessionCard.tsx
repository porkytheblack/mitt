import type { LetterSession } from "@/lib/partner";
import { urlOf } from "@/lib/routes";
import { useNow } from "@/lib/time";
import { SessionEnd } from "../shell/SessionEnd";
import { Gears } from "../ui/Gears";
import { NameTile } from "../ui/Icon";
import type { LetterSessions } from "./LetterView";

/** A session it gave work to, and the way there. The latest card about one shows how it stands now. */
export function SessionCard({ about: { projectId, id, title }, isLatest, sessions, waiting, onSession }: { about: LetterSession; isLatest: boolean } & Pick<LetterSessions, "sessions" | "waiting" | "onSession">) {
  const now = useNow(30_000);
  const listed = sessions?.find((session) => session.id === id);
  const isWaiting = waiting.has(id);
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
      {!listed || !isLatest ? null : listed.running && !isWaiting ? (
        <span className="session-end" title="Working">
          <Gears />
          <span className="aside">Working</span>
        </span>
      ) : (
        <SessionEnd session={listed} waiting={isWaiting} now={now} />
      )}
    </a>
  );
}
