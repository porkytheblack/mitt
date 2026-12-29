import type { LetterSession } from "@/lib/partner";
import { urlOf } from "@/lib/routes";
import { useNow } from "@/lib/time";
import { SessionEnd } from "../shell/SessionEnd";
import { NameTile } from "../ui/Icon";
import type { LetterSessions } from "./LetterView";

/** A session it gave work to, as it stands now, and the way there. */
export function SessionCard({ about: { projectId, id, title }, sessions, waiting, onSession }: { about: LetterSession } & Pick<LetterSessions, "sessions" | "waiting" | "onSession">) {
  const now = useNow(30_000);
  const listed = sessions?.find((session) => session.id === id);
  const project = listed?.instance.name;
  return (
    <a
      className="letter-session"
      data-working={listed?.running && !waiting.has(id) ? "" : undefined}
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
