import { doingOf, type Letter, type Partner } from "@/lib/partner";
import { urlOf } from "@/lib/routes";
import { MittMark } from "../mitt/Mitt";

/** The last thing one of the two said, on one line. */
function lastWords(letters: ReadonlyArray<Letter>): string {
  const last = letters.findLast((letter) => letter.kind !== "note");
  if (!last) return "Your own agent";
  if (last.kind === "sent") return last.text.replace(/[*_`#>]+/g, "");
  if (last.kind === "terminal") return last.title ?? "Something for you to look at";
  return `You: ${last.item.text || last.item.attachments?.map(({ name }) => name).join(", ") || "a picture"}`;
}

/** The person's own agent, over the list of sessions. */
export function PartnerRow({ partner: { view, letters, state, unread }, current, onOpen }: { partner: Partner; current: boolean; onOpen: () => void }) {
  if (!view) return null;
  return (
    <div className="session partner-row" data-current={current ? "" : undefined} data-state={unread ? "waiting" : undefined}>
      <a
        href={urlOf({ kind: "partner" })}
        className="session-link"
        aria-current={current ? "page" : undefined}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          onOpen();
        }}
      >
        <span className="partner-face">
          <MittMark />
        </span>
        <span className="session-text">
          <span className="session-title">{view.name}</span>
          <span className="session-about">
            <span>{state.running ? `${doingOf(state.items)}…` : lastWords(letters)}</span>
          </span>
        </span>
        <span className="session-end">
          {unread ? (
            <span className="partner-unread">
              {unread}
              <span className="aside"> new</span>
            </span>
          ) : null}
        </span>
      </a>
    </div>
  );
}
