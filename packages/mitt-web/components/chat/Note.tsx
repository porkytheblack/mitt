import type { NoteItem } from "@/lib/timeline";

/** How the page's own action went, with a way to go on where work was cut off. */
export function Note({ item, onAgain }: { item: NoteItem; onAgain: () => void }) {
  return (
    <p className="note" data-tone={item.tone}>
      {item.text}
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
