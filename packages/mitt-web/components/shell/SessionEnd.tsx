import { ago } from "@/lib/time";
import type { ListedSession } from "@/lib/types";
import { Mitt } from "../mitt/Mitt";

/** How a session stands, at the end of its row: it waits for the person, it works, or when it last did. */
export function SessionEnd({ session, waiting, now }: { session: ListedSession; waiting: boolean; now: number }) {
  return (
    <span className="session-end">
      {waiting ? (
        <span className="session-asks" title="Waiting for you">
          <span className="aside">Waiting for you</span>
        </span>
      ) : session.running ? (
        <span className="session-works" title="Working">
          <Mitt mood="walk" scale={1} grounded={false} />
          <span className="aside">Working</span>
        </span>
      ) : (
        <span className="session-time">{ago(session.updatedAt, now)}</span>
      )}
    </span>
  );
}
