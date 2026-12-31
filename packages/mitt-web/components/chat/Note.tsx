import { CHATGPT_USAGE } from "@/lib/models";
import type { NoteItem } from "@/lib/timeline";

/** How the page's own action went, with a way to go on where work was cut off. */
export function Note({ item, onAgain }: { item: NoteItem; onAgain: () => void }) {
  return (
    <p className="note" data-tone={item.tone}>
      {item.text}
      {item.usage ? (
        <>
          {" "}
          <a className="button small primary note-does" href={CHATGPT_USAGE} target="_blank" rel="noreferrer">
            Manage usage
          </a>
        </>
      ) : null}
      {item.again ? (
        <>
          {" "}
          <button type="button" className="link" onClick={onAgain}>
            Try again
          </button>
        </>
      ) : null}
    </p>
  );
}
