import { useMemo } from "react";
import { MittMark } from "../mitt/Mitt";
import { Segmented } from "../motion";
import { Icon } from "../ui/Icon";

/** The two sides of the page: the person's own agent, and the sessions that work on their projects. */
export type Side = "agent" | "coding";

/** How many of the agent's messages wait to be read. */
export const UnreadBadge = ({ count }: { count: number }) =>
  count ? (
    <span className="unread">
      {count}
      <span className="aside"> new</span>
    </span>
  ) : null;

export interface SidesProps {
  readonly side: Side;
  /** Also when it is the one the person is on. */
  readonly onSide: (side: Side) => void;
  /** What the agent is called. */
  readonly name: string;
  readonly unread: number;
  /** The agent is at work. */
  readonly busy: boolean;
  /** A session waits for the person. */
  readonly waiting: boolean;
  /** In a bar over the work, while the sidebar is away: the marks without their words. */
  readonly compact?: boolean;
}

/** Goes from the agent to the sessions and back. */
export function Sides({ side, onSide, name, unread, busy, waiting, compact = false }: SidesProps) {
  const segments = useMemo(() => {
    const word = (text: string) => <span className={compact ? "aside" : "side-word"}>{text}</span>;
    return [
      {
        value: "agent",
        title: compact ? name : "Your own agent",
        label: (
          <>
            <span className="side-face" data-busy={busy ? "" : undefined}>
              <MittMark />
            </span>
            {word(name)}
            <UnreadBadge count={unread} />
          </>
        ),
      },
      {
        value: "coding",
        title: compact ? "Coding" : "Sessions in your projects",
        label: (
          <>
            <Icon name="code" />
            {word("Coding")}
            {waiting ? (
              <span className="side-asks" title="A session waits for you">
                <span className="aside">, a session waits for you</span>
              </span>
            ) : null}
          </>
        ),
      },
    ] as const;
  }, [compact, name, unread, busy, waiting]);
  return <Segmented segments={segments} value={side} onChange={onSide} label="Your agent, or your sessions" tabs className={compact ? "sides compact" : "sides"} />;
}
