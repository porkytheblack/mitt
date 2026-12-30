"use client";

import { useContext } from "react";
import { aboutOf, lookOf, LOOKS, pageUrl, resultUrl, SessionResults, titleOf, type Output } from "@/lib/results";
import { Icon, Tile } from "../ui/Icon";
import { canPreview, Preview } from "./Preview";
import { Somewhere } from "./Somewhere";

export function DownloadLink({ sessionId, output, wide = false }: { sessionId: string; output: Output; wide?: boolean }) {
  const name = output.name.split("/").pop()!;
  return (
    <a className={wide ? "button primary" : "icon-button"} href={resultUrl(sessionId, output, true)} download={name} {...(wide ? {} : { "aria-label": `Download ${name}`, title: "Download" })}>
      <Icon name="download" />
      {wide ? "Download" : null}
    </a>
  );
}

/** Opens a web page in a tab of its own; nothing for any other result. */
export function PageLink({ sessionId, output, wide = false }: { sessionId: string; output: Output; wide?: boolean }) {
  if (lookOf(output) !== "page") return null;
  return (
    <a className={wide ? "button" : "button small"} href={pageUrl(sessionId, output)} target="_blank" rel="noreferrer" title="Opens in a new tab">
      <Icon name="globe" />
      Open
    </a>
  );
}

/**
 * Something handed over, in the thread where that happened: what it looks
 * like, what it is, and the way to open or save it. One that isn't a file has
 * nothing to look at, so its name comes first, and then the ways there. One
 * that was handed over again since folds to its line, so the latest is the
 * one that shows.
 */
export function ResultCard({ output, latest = output.version, fresh = false }: { output: Output; latest?: number; fresh?: boolean }) {
  const results = useContext(SessionResults);
  const { kind, icon } = LOOKS[lookOf(output)];
  const replaced = latest > output.version;
  const isSomewhere = output.kind === "place";
  return (
    <article className="result" data-look={lookOf(output)} data-replaced={replaced ? "" : undefined} data-fresh={fresh ? "" : undefined} aria-label={`Handed over: ${titleOf(output)}`}>
      {results && !replaced && canPreview(output) ? <Preview sessionId={results.sessionId} output={output} /> : null}
      <div className="result-foot">
        <button type="button" className="result-name" onClick={() => results?.open(output.id)} disabled={!results} title="Open">
          <Tile kind={kind} icon={icon} />
          <span className="result-text">
            <span className="result-title">{titleOf(output)}</span>
            <span className="result-about">{replaced ? `Version ${output.version}, replaced by version ${latest}` : aboutOf(output)}</span>
          </span>
        </button>
        {output.version > 1 && !replaced ? (
          <span className="pill" title={`Version ${output.version}`}>
            v{output.version}
          </span>
        ) : null}
        {results && !replaced ? <PageLink sessionId={results.sessionId} output={output} /> : null}
        {results && !isSomewhere ? <DownloadLink sessionId={results.sessionId} output={output} /> : null}
        {results && !replaced ? (
          <button type="button" className="icon-button" aria-label={`See ${titleOf(output)} whole`} title="See it whole" onClick={() => results.open(output.id)}>
            <Icon name="expand" />
          </button>
        ) : null}
      </div>
      {output.note && !replaced ? <p className="result-note">{output.note}</p> : null}
      {results && !replaced && isSomewhere ? <Somewhere sessionId={results.sessionId} output={output} onCarryOn={results.carryOn && (() => results.carryOn!(results.sessionId, output))} /> : null}
    </article>
  );
}
