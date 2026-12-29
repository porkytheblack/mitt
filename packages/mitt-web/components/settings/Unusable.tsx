"use client";

import { homePath, plural } from "@/lib/describe";
import { useNotPutAway } from "@/lib/preferences";
import { Icon } from "../ui/Icon";

/** What Mitt found and can't use as it is written, and why. Closed, it stays away until something else is wrong. */
export function Unusable({ problems }: { problems: ReadonlyArray<string> }) {
  const [shown, putAway] = useNotPutAway(problems);
  if (!shown.length) return null;
  return (
    <section className="unusable" aria-label="What Mitt can't use">
      <header>
        <strong>{plural(shown.length, "thing")} Mitt can&apos;t use as written</strong>
        <button type="button" className="icon-button" onClick={putAway} aria-label="Hide" title="Hide until something else is wrong">
          <Icon name="close" />
        </button>
      </header>
      <ul>
        {shown.map((problem) => (
          <li key={problem}>{homePath(problem)}</li>
        ))}
      </ul>
    </section>
  );
}
