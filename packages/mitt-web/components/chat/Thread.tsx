"use client";

import { useMemo, useState } from "react";
import { elapsed } from "@/lib/activity";
import { collapseRepeats, noteLine, noticeLine } from "@/lib/notices";
import { placeByTime, type RunMark } from "@/lib/placement";
import { latestVersions, outputOf, type Output } from "@/lib/results";
import { suggestedBy } from "@/lib/suggested-server";
import { useNow } from "@/lib/time";
import { isWaiting, turns, type Block, type Item, type NoticeItem, type Turn } from "@/lib/timeline";
import type { Session, TurnRecord } from "@/lib/types";
import type { ModelWait } from "@/lib/waits";
import { Arrive } from "../motion";
import { ResultCard } from "../results/ResultCard";
import { SuggestedServerCard } from "../servers/SuggestedServer";
import { Tile } from "../ui/Icon";
import { TurnChanges } from "./Changes";
import { CopyButton } from "./Code";
import { Markdown } from "./Markdown";
import { ModelWaits } from "./ModelWaits";
import { Note } from "./Note";
import { NoticeRow } from "./Notice";
import { Said } from "./Said";
import { ExploreRow, Row, ToolRow, toolStatus } from "./Tool";

/** What the transcript doesn't hold, kept by run: shown at the end of each run's work. */
export interface RunFooters {
  readonly session: Session;
  /** The session's turns that changed files. */
  readonly records: ReadonlyArray<TurnRecord>;
  /** What Mitt reported during runs that are over. */
  readonly notices: ReadonlyArray<NoticeItem>;
  readonly marks: ReadonlyArray<RunMark>;
  /** A turn was undone: its record changed. */
  readonly onChanged: () => void;
}

type Footer = { readonly key: string; readonly at: number } & ({ readonly record: TurnRecord } | { readonly notice: NoticeItem });

/** What came in live rises into place; what was read back is just there. */
const isLive = (key: string): boolean => !/^m\d/.test(key);

/** Something handed over: the call that did, and what it was. */
interface Handed {
  readonly key: string;
  readonly output: Output;
  readonly live: boolean;
}

/** What is drawn together: plain rows of work as one card, neighbouring results side by side, anything else alone. */
type Group =
  | { readonly kind: "rows"; readonly key: string; readonly blocks: Block[] }
  | { readonly kind: "results"; readonly key: string; readonly handed: Handed[] }
  | { readonly kind: "one"; readonly key: string; readonly block: Block };

const ROWS: ReadonlySet<string> = new Set(["tool", "notice", "mitt-note", "compaction"]);

function handedOver(block: Block): Handed | undefined {
  const tool = block.kind === "item" && block.item.kind === "tool" ? block.item : undefined;
  const output = tool && outputOf(tool);
  return output && { key: block.key, output, live: tool.startedAt !== undefined };
}

function grouped(blocks: ReadonlyArray<Block>): Group[] {
  const groups: Group[] = [];
  for (const block of blocks) {
    const last = groups[groups.length - 1];
    const handed = handedOver(block);
    if (handed) {
      if (last?.kind === "results") last.handed.push(handed);
      else groups.push({ kind: "results", key: `results:${block.key}`, handed: [handed] });
    } else if (block.kind === "explore" || (ROWS.has(block.item.kind) && !(block.item.kind === "tool" && suggestedBy(block.item)))) {
      if (last?.kind === "rows") last.blocks.push(block);
      else groups.push({ kind: "rows", key: `rows:${block.key}`, blocks: [block] });
    } else groups.push({ kind: "one", key: block.key, block });
  }
  return groups;
}

function BlockView({ block, running, onAgain }: { block: Block; running: boolean; onAgain: () => void }) {
  if (block.kind === "explore") return <ExploreRow tools={block.tools} sessionRunning={running} />;
  const item = block.item;
  switch (item.kind) {
    case "text":
      return (
        <div className="reply" data-streaming={item.streaming ? "" : undefined} data-fresh={isLive(item.key) ? "" : undefined}>
          <Markdown text={item.text} />
          {item.streaming ? null : (
            <span className="reply-actions">
              <CopyButton text={item.text} />
            </span>
          )}
        </div>
      );
    case "tool": {
      const suggested = suggestedBy(item);
      return suggested ? <SuggestedServerCard suggested={suggested} /> : <ToolRow tool={item} sessionRunning={running} />;
    }
    case "compaction":
      return (
        <Row status="stopped" tile={<Tile kind="quiet" icon="layers" />} line={<span className="row-text row-target-plain">Earlier work was summarised to make room</span>}>
          <Markdown text={item.text} />
        </Row>
      );
    case "note":
      return <Note item={item} onAgain={onAgain} />;
    case "notice":
      return <NoticeRow line={noticeLine(item.notice)} />;
    case "mitt-note":
      return <NoticeRow line={noteLine(item.note)} />;
  }
}

/** Each turn's footers, by turn key: notices in the order they came, then what the run changed. */
function useFooters(list: ReadonlyArray<Turn>, items: ReadonlyArray<Item>, footers: RunFooters | undefined): Map<string, Footer[]> {
  return useMemo(() => {
    if (!footers) return new Map<string, Footer[]>();
    // Between a run's end and the thread being read again, its notices are still in the live items.
    const live = new Set(items.flatMap((item) => (item.kind === "notice" ? [item.key] : [])));
    const entries: Footer[] = [
      ...footers.notices.filter((notice) => !live.has(notice.key)).map((notice) => ({ key: notice.key, at: Date.parse(notice.at), notice })),
      ...footers.records.map((record) => ({ key: `c:${record.runId}`, at: Date.parse(record.startedAt), record })),
    ];
    const placed = placeByTime(list, footers.marks, entries, (entry) => entry.at);
    for (const group of placed.values()) group.sort((a, b) => Number("record" in a) - Number("record" in b) || a.at - b.at);
    return placed;
  }, [list, items, footers]);
}

/** What a run reported, as one card of rows (notices come first), then a card for each turn's changes. */
function Footers({ after, footers }: { after: ReadonlyArray<Footer>; footers: RunFooters | undefined }) {
  if (!footers || after.length === 0) return null;
  const rows = collapseRepeats(after, (footer) => ("notice" in footer ? noticeLine(footer.notice.notice) : undefined));
  const notices = rows.flatMap(({ entry, times }) => ("notice" in entry ? [{ entry, times }] : []));
  const records = rows.flatMap(({ entry }) => ("record" in entry ? [entry] : []));
  return (
    <>
      {notices.length ? (
        <div className="rows">
          {notices.map(({ entry, times }) => (
            <NoticeRow key={entry.key} line={noticeLine(entry.notice.notice)} times={times} />
          ))}
        </div>
      ) : null}
      {records.map((entry) => (
        <TurnChanges key={entry.key} session={footers.session} record={entry.record} onChanged={footers.onChanged} />
      ))}
    </>
  );
}

/** Whether the turn's last thing is visibly moving already, so no "Working" line is needed. */
function busy(turn: Turn, running: boolean): boolean {
  const last = turn.blocks[turn.blocks.length - 1];
  if (!last) return false;
  if (last.kind === "explore") return last.tools.some((tool) => toolStatus(tool, running) === "running");
  if (last.item.kind === "text") return Boolean(last.item.streaming);
  if (last.item.kind === "tool") return ["running", "asking"].includes(toolStatus(last.item, running));
  return false;
}

/** Between one thing and the next: thinking, with how long the work has taken, or what keeps it from its model. */
function Working({ since, wait, onAgain }: { since: number | undefined; wait: ModelWait | undefined; onAgain: () => void }) {
  const [mounted] = useState(() => Date.now());
  const now = useNow(1000);
  return (
    <div className="working" role={wait ? undefined : "status"}>
      <span className="working-dots" aria-hidden>
        <i />
        <i />
        <i />
      </span>
      {wait ? (
        <ModelWaits wait={wait} onTryNow={onAgain} />
      ) : (
        <>
          <span>Working</span>
          <span className="working-time">{elapsed(new Date(since ?? mounted).toISOString(), now)}</span>
        </>
      )}
    </div>
  );
}

export function Thread({
  items,
  running,
  waiting,
  wait,
  onAgain,
  sentFrom,
  footers,
}: {
  items: ReadonlyArray<Item>;
  running: boolean;
  waiting: boolean;
  wait: ModelWait | undefined;
  /** Tries again: now, if it waits for its model, or where it was cut off. */
  onAgain: () => void;
  /** Where on the screen the last message was written: it comes up from there. */
  sentFrom: DOMRect | undefined;
  footers?: RunFooters;
}) {
  const list = useMemo(() => turns(items), [items]);
  const latest = useMemo(() => latestVersions(items), [items]);
  const placed = useFooters(list, items, footers);

  // The turn being worked on: the last one whose message Mitt has read.
  const liveIndex = useMemo(() => list.findLastIndex(({ user }) => !user || !isWaiting(user)), [list]);
  // Messages sent into the work don't start a run: the run began at the turn before them.
  const runStart = useMemo(() => {
    let index = liveIndex;
    while (index > 0 && list[index]?.user?.joined) index--;
    return index;
  }, [list, liveIndex]);
  const since = useMemo(() => {
    const started = (footers?.marks ?? []).map((mark) => mark.startedAt).filter(Number.isFinite);
    return started.length ? Math.max(...started) : undefined;
  }, [footers?.marks]);

  return (
    <div className="thread">
      {list.map((turn, index) => {
        const live = index === liveIndex;
        const after = placed.get(turn.key) ?? [];
        const user = turn.user;
        const going = index >= runStart && index <= liveIndex && running;
        return (
          <section className="turn" key={turn.key}>
            {user?.event ? (
              <p className="happened">{user.text}</p>
            ) : user ? (
              <Arrive from={isLive(user.key) ? sentFrom : undefined} className="said">
                <Said item={user} />
              </Arrive>
            ) : null}
            {turn.blocks.length || after.length || (live && running) ? (
              <div className="work">
                {grouped(turn.blocks).map((group) =>
                  group.kind === "rows" ? (
                    <div className="rows" key={group.key}>
                      {group.blocks.map((block) => (
                        <BlockView key={block.key} block={block} running={going} onAgain={onAgain} />
                      ))}
                    </div>
                  ) : group.kind === "results" ? (
                    <div className="results" key={group.key}>
                      {group.handed.map(({ key, output, live: fresh }) => (
                        <ResultCard key={key} output={output} latest={latest.get(output.id)} fresh={fresh} />
                      ))}
                    </div>
                  ) : (
                    <BlockView key={group.key} block={group.block} running={going} onAgain={onAgain} />
                  ),
                )}
                <Footers after={after} footers={footers} />
                {live && running && (wait || (!waiting && !busy(turn, running))) ? <Working since={since} wait={wait} onAgain={onAgain} /> : null}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
