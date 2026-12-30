"use client";

import { useState } from "react";
import type { Letter } from "@/lib/partner";
import { gloveIn, type ProfileView } from "@/lib/profiles";
import { Markdown } from "../chat/Markdown";
import { Unfold } from "../motion";
import { ProfileFace } from "../shell/Profiles";
import { Icon } from "../ui/Icon";

/** What two agents wrote each other: a line in passing, which opens to the whole of it. */
export function Between({ letter: { way, other, text, files, live }, profile }: { letter: Extract<Letter, { kind: "between" }>; profile: ProfileView | undefined }) {
  const [open, setOpen] = useState(false);
  const whom = `${other.name} in ${other.in}`;
  return (
    <div className="between" data-way={way} data-fresh={live ? "" : undefined}>
      <button type="button" className="between-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ProfileFace profile={{ color: profile?.color ?? "plain", glove: gloveIn(profile ?? {}).id, working: 0, waiting: 0 }} />
        <span className="between-who">{way === "to" ? `To ${whom}` : `From ${whom}`}</span>
        <span className="between-words">{text}</span>
        <span className="chevron" aria-hidden />
      </button>
      <Unfold open={open}>
        <div className="between-whole">
          <Markdown text={text} />
          {files.length ? (
            <ul className="between-files">
              {files.map((name) => (
                <li key={name} className="pill">
                  <Icon name="file" />
                  {name}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </Unfold>
    </div>
  );
}
