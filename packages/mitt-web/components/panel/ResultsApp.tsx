import { useState } from "react";
import { aboutOf, lookOf, LOOKS, resultUrl, titleOf, WHATS, type CarryOn, type Output, type Results, type Wanted } from "@/lib/results";
import { agoInWords } from "@/lib/time";
import { DownloadLink, PageLink } from "../results/ResultCard";
import { Preview } from "../results/Preview";
import { Somewhere } from "../results/Somewhere";
import { Icon, Tile } from "../ui/Icon";
import { PanelEmpty } from "./parts";

/** A result's picture, or the tile of its kind. */
function Thumbnail({ sessionId, output }: { sessionId: string; output: Output }) {
  const look = lookOf(output);
  if (look !== "image") return <Tile kind={LOOKS[look].kind} icon={LOOKS[look].icon} size="large" />;
  return <img className="result-thumb" src={resultUrl(sessionId, output)} alt="" loading="lazy" />;
}

/** What it is, in the words of whoever asked, or else by what it must be. */
function wantedText({ kind, what, match, atLeast = 1, description, schema }: Wanted): string {
  if (description) return description;
  if (kind === "place") return what ? WHATS[what].label : "Where it is";
  if (kind === "json") {
    const fields = Object.keys((schema?.properties ?? {}) as Record<string, unknown>);
    return fields.length ? `Data with ${fields.join(", ")}` : "Data of any shape";
  }
  return [atLeast > 1 ? `${atLeast} files` : "A file", ...(match?.length ? [`named ${match.join(" or ")}`] : [])].join(" ");
}

/** What it is, and how far along, where several of it are wanted. */
function progressText(item: Wanted): string {
  const { met, have = 0, atLeast = 1 } = item;
  return !met && atLeast > 1 && have > 0 ? `${wantedText(item)} · ${have} of ${atLeast} so far` : wantedText(item);
}

/** What was asked for: a list that ticks itself off. */
function WantedList({ expects, onChange }: { expects: ReadonlyArray<Wanted>; onChange: (() => void) | undefined }) {
  const met = expects.filter((item) => item.met).length;
  return (
    <section className="wanted">
      <h3>
        Asked for
        <span className="wanted-count">
          {met} of {expects.length}
        </span>
        <button type="button" className="button small quiet" onClick={onChange}>
          Change
        </button>
      </h3>
      <ul>
        {expects.map((item) => (
          <li key={item.name} data-met={item.met ? "" : undefined}>
            <span className="wanted-mark" aria-label={item.met ? "Handed over" : "Still wanted"}>
              <Icon name="check" />
            </span>
            <span className="panel-text">
              {item.name}
              <span className="panel-sub">{progressText(item)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the session handed over, newest first, under what was asked for. */
export function ResultsApp({ sessionId, results: { outputs, expects }, onOpen, onExpect }: { sessionId: string; results: Results; onOpen: (id: string) => void; onExpect: (() => void) | undefined }) {
  return (
    <>
      {expects.length ? <WantedList expects={expects} onChange={onExpect} /> : null}
      {outputs.length ? (
        <ul className="results-list">
          {outputs.map((output) => (
            <li key={output.id}>
              <button type="button" className="results-item" onClick={() => onOpen(output.id)}>
                <Thumbnail sessionId={sessionId} output={output} />
                <span className="panel-text">
                  <span className="results-title">{titleOf(output)}</span>
                  <span className="panel-sub">{aboutOf(output)}</span>
                </span>
                {output.version > 1 ? (
                  <span className="pill" title={`Version ${output.version}`}>
                    v{output.version}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <PanelEmpty>Files, pictures, models, data and live sites Mitt hands over show up here, with every version of them.</PanelEmpty>
      )}
      {onExpect && !expects.length ? (
        <button type="button" className="button small results-ask" onClick={onExpect}>
          Say what to hand back
        </button>
      ) : null}
    </>
  );
}

/** One result whole, at any version it was handed over in. */
export function ResultWhole({ sessionId, output, onCarryOn }: { sessionId: string; output: Output; onCarryOn?: CarryOn | undefined }) {
  const [chosen, setChosen] = useState<number>();
  const versions = output.versions ?? [];
  const old = versions.find(({ version }) => version === chosen && version !== output.version);
  // An older one is the same thing with other bytes.
  const shown: Output = old ? { ...output, ...old, value: undefined, size: undefined, where: undefined } : output;
  const isSomewhere = output.kind === "place";
  return (
    <div className="whole">
      {isSomewhere ? <Somewhere key={shown.version} sessionId={sessionId} output={shown} whole /> : <Preview key={shown.version} sessionId={sessionId} output={shown} whole />}
      {output.note ? <p className="whole-note">{output.note}</p> : null}
      <div className="whole-foot">
        {versions.length > 1 ? (
          <div className="whole-versions" role="group" aria-label="Versions">
            {versions.map(({ version, at }) => (
              <button key={version} type="button" className="chip" aria-pressed={version === shown.version} title={`Version ${version}, ${agoInWords(at)}`} onClick={() => setChosen(version)}>
                {version === output.version ? "Latest" : `v${version}`}
              </button>
            ))}
          </div>
        ) : (
          <span className="panel-sub">Handed over {agoInWords(output.at)}</span>
        )}
        {onCarryOn ? (
          <button type="button" className={isSomewhere ? "button primary" : "button"} title="Starts a new session that has this" onClick={() => onCarryOn(sessionId, shown)}>
            Carry on from this
          </button>
        ) : null}
        <PageLink sessionId={sessionId} output={shown} wide />
        {isSomewhere ? null : <DownloadLink sessionId={sessionId} output={shown} wide />}
      </div>
    </div>
  );
}
