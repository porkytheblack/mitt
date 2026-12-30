"use client";

import { useMemo, useState } from "react";
import { homePath } from "@/lib/describe";
import { linkOf, resultUrl, whatOf, type Output, type Place, type Whereabouts } from "@/lib/results";
import { useTextFile } from "@/lib/text-file";
import { Unfold } from "../motion";
import { Icon } from "../ui/Icon";

/** The most of an older version that is read. The daemon keeps less of any. */
const MOST_BYTES = 100_000;

const files = (count: number): string => `${count} ${count === 1 ? "file" : "files"}`;

/** What wasn't in the commit yet, or only on that computer. */
function leftOut({ uncommitted = 0, unpushed = 0 }: Place): string | undefined {
  const said = [...(uncommitted ? [`${files(uncommitted)} not committed`] : []), ...(unpushed ? [`${unpushed} ${unpushed === 1 ? "commit" : "commits"} not pushed`] : [])];
  return said.length ? `Then with ${said.join(" and ")}` : undefined;
}

/** One place: a way there when it has an address, and the code's branch and commit. */
function PlaceRow({ place }: { place: Place }) {
  const { label, icon } = whatOf(place);
  const link = linkOf(place);
  const { branch, commit, folder, url } = place;
  const left = leftOut(place);
  const about = (
    <>
      <Icon name={icon} />
      <span className="somewhere-text">
        <span className="somewhere-name">
          {label}
          {place.label ? <span className="somewhere-label">{place.label}</span> : null}
        </span>
        <span className="somewhere-at">{link?.shown ?? (folder ? homePath(folder) : url)}</span>
        {left ? <span className="somewhere-left">{left}</span> : null}
      </span>
      {branch || commit ? (
        <span className="somewhere-code" title={[branch, commit].filter(Boolean).join(" at ")}>
          {branch ? <span>{branch}</span> : null}
          {commit ? <code>{commit.slice(0, 7)}</code> : null}
        </span>
      ) : null}
    </>
  );
  return link ? (
    <a className="somewhere-place" href={link.href} target="_blank" rel="noreferrer" title={`Opens ${link.href} in a new tab`}>
      {about}
      <Icon name="out" />
    </a>
  ) : (
    <div className="somewhere-place" title={folder ?? url}>
      {about}
    </div>
  );
}

/** What there is to know of it besides, folded away in the thread. */
function Known({ facts = {}, carryOn }: Pick<Whereabouts, "facts" | "carryOn">) {
  return (
    <div className="somewhere-known">
      {carryOn ? <p>{carryOn}</p> : null}
      {Object.keys(facts).length ? (
        <dl>
          {Object.entries(facts).map(([name, fact]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{fact}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

function Places({ where, whole, onCarryOn }: { where: Whereabouts; whole: boolean; onCarryOn: (() => void) | undefined }) {
  const [open, setOpen] = useState(false);
  const knows = Boolean(where.carryOn) || Object.keys(where.facts ?? {}).length > 0;
  return (
    <div className="somewhere">
      <ul>
        {where.places.map((place, index) => (
          <li key={index}>
            <PlaceRow place={place} />
          </li>
        ))}
      </ul>
      {knows ? (
        <Unfold open={whole || open}>
          <Known facts={where.facts} carryOn={where.carryOn} />
        </Unfold>
      ) : null}
      {(knows && !whole) || onCarryOn ? (
        <div className="somewhere-foot">
          {onCarryOn ? (
            <button type="button" className="button small" title="Starts a new session that knows all this" onClick={onCarryOn}>
              Carry on from this
            </button>
          ) : null}
          {knows && !whole ? (
            <button type="button" className="button small quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? "Less" : "What else to know"}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** An older version, which is read as the file it is kept as. */
function Earlier({ sessionId, output }: { sessionId: string; output: Output }) {
  const { text, problem } = useTextFile(resultUrl(sessionId, output), MOST_BYTES);
  const where = useMemo(() => {
    try {
      return text === undefined ? undefined : (JSON.parse(text) as Whereabouts);
    } catch {
      return null;
    }
  }, [text]);
  if (problem || where === null) return <p className="quiet">{problem ?? "This version can't be read."}</p>;
  return where ? <Places where={where} whole onCarryOn={undefined} /> : <p className="quiet">Reading it…</p>;
}

/** Something that isn't a file: every place it is at, to go there, and what there is to know to go on with it. */
export function Somewhere({ sessionId, output, whole = false, onCarryOn }: { sessionId: string; output: Output; whole?: boolean; onCarryOn?: (() => void) | undefined }) {
  return output.where ? <Places where={output.where} whole={whole} onCarryOn={onCarryOn} /> : <Earlier sessionId={sessionId} output={output} />;
}
