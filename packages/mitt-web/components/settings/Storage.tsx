"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api";
import { bytesText } from "@/lib/bytes";
import { archiveIn, deleteAll, foldersIn, totalOf, useStorage, type Stored } from "@/lib/storage";
import { Icon } from "../ui/Icon";
import { Tray, useAsItOpens, useTray, type TrayState } from "../ui/Tray";
import { Behind, Group, Line, messageOf, Problem } from "./parts";

/** So many are listed before the rest is asked for. */
const AT_FIRST = 8;

function StoredRow({ stored: { name, about, bytes, unsaved, busy }, chosen, onChoose }: { stored: Stored; chosen: boolean; onChoose: (chosen: boolean) => void }) {
  return (
    <li className="offer" data-off={busy ? "" : undefined}>
      <label className="offer-main">
        <input type="checkbox" checked={chosen} disabled={busy} onChange={(event) => onChoose(event.target.checked)} />
        <span className="offer-text">
          <span className="offer-name">
            {name}
            {busy ? <span className="pill">In use</span> : null}
            {unsaved ? (
              <span className="pill" data-tone="sun" title={`It has ${unsaved}`}>
                Holds unsaved work
              </span>
            ) : null}
          </span>
          <span className="offer-about">{about}</span>
        </span>
        <span className="stored-size">{bytesText(bytes)}</span>
      </label>
    </li>
  );
}

type Delete = (all: ReadonlyArray<Stored>, from: HTMLElement) => void;

/** Some of what there is, to choose from, and deleting what was chosen. */
function StoredList({ all, onDelete }: { all: ReadonlyArray<Stored>; onDelete: Delete }) {
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [whole, setWhole] = useState(false);
  const free = all.filter(({ busy }) => !busy);
  // What went, or began to work since, isn't chosen any more.
  const chosen = free.filter(({ id }) => marked.has(id));
  const mark = (id: string, on: boolean) => setMarked((before) => new Set(on ? [...before, id] : [...before].filter((other) => other !== id)));
  return (
    <>
      <ul className="stored">
        {(whole ? all : all.slice(0, AT_FIRST)).map((stored) => (
          <StoredRow key={stored.id} stored={stored} chosen={!stored.busy && marked.has(stored.id)} onChoose={(on) => mark(stored.id, on)} />
        ))}
      </ul>
      <div className="stored-foot">
        {all.length > AT_FIRST && !whole ? (
          <button type="button" className="button quiet small" onClick={() => setWhole(true)}>
            Show all {all.length}
          </button>
        ) : null}
        {free.length > 1 ? (
          <button
            type="button"
            className="button quiet small"
            onClick={() => {
              const all = chosen.length < free.length;
              setMarked(new Set(all ? free.map(({ id }) => id) : []));
              // Nothing is chosen unseen.
              if (all) setWhole(true);
            }}
          >
            {chosen.length < free.length ? "Choose all" : "Choose none"}
          </button>
        ) : null}
        <button type="button" className="button danger small" disabled={chosen.length === 0} onClick={(event) => onDelete(chosen, event.currentTarget)}>
          {chosen.length ? `Delete ${chosen.length} (${bytesText(totalOf(chosen))})…` : "Delete…"}
        </button>
      </div>
    </>
  );
}

/** What goes, said once more before it does. */
function DeleteTray({ tray, all, onDeleted }: { tray: TrayState; all: ReadonlyArray<Stored>; onDeleted: () => void }) {
  const [done, setDone] = useState<number>();
  const [left, setLeft] = useState<ReadonlyArray<string>>([]);
  useAsItOpens(tray, () => {
    setDone(undefined);
    setLeft([]);
  });
  const busy = done !== undefined;
  const folders = all.filter(({ folder }) => folder !== undefined).length;
  const unsaved = all.filter((stored) => stored.unsaved);
  const remove = async () => {
    setDone(0);
    const failed = await deleteAll(all, setDone);
    onDeleted();
    setDone(undefined);
    setLeft(failed);
    if (failed.length === 0) tray.close();
  };
  return (
    <Tray tray={busy ? { ...tray, close: () => undefined } : tray} title={left.length ? "Not all of it could go" : all.length === 1 ? `Delete "${all[0]!.name}"?` : `Delete ${all.length} and free ${bytesText(totalOf(all))}?`} width={440}>
      {left.length ? (
        <Problem>{left.join(" ")}</Problem>
      ) : (
        <>
          <p className="tray-text">
            {folders ? `${folders === 1 ? "A folder goes" : `${folders} folders go`} with every file in ${folders === 1 ? "it" : "them"}. ` : ""}
            {folders < all.length ? "Your projects' folders stay, and commits stay on their branches. " : ""}
            The sessions&apos; conversations, results, uploads, snapshots and worktrees go. This can&apos;t be undone.
          </p>
          {unsaved.length ? (
            <div className="stored-unsaved" role="alert">
              <p>Some of this is nowhere else:</p>
              <ul>
                {unsaved.map(({ id, name, unsaved: what }) => (
                  <li key={id}>
                    <b>{name}</b> has {what}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {all.length > 1 ? (
            <ul className="stored-going">
              {all.map(({ id, name, bytes }) => (
                <li key={id}>
                  <span>{name}</span>
                  <span className="stored-size">{bytesText(bytes)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      <div className="tray-actions">
        <button type="button" className="button" data-autofocus disabled={busy} onClick={tray.close}>
          {left.length ? "Close" : "Keep"}
        </button>
        {left.length ? null : (
          <button type="button" className="button danger" disabled={busy} onClick={() => void remove()}>
            {!busy ? "Delete for good" : all.length === 1 ? "Deleting…" : `Deleting ${Math.min(done + 1, all.length)} of ${all.length}…`}
          </button>
        )}
      </div>
    </Tray>
  );
}

/** What Mitt takes on the disk, and making room. */
export function StorageSection({ waiting }: { waiting: ReadonlySet<string> }) {
  const { report, error, measuring, measure } = useStorage();
  const tray = useTray("delete-stored");
  const [going, setGoing] = useState<ReadonlyArray<Stored>>([]);
  if (error instanceof ApiError && error.status === 404) return <Behind error={messageOf(error)} />;
  if (!report) return error ? <Problem>{messageOf(error)}</Problem> : <p className="set-empty">Measuring what there is…</p>;
  const archive = archiveIn(report, waiting);
  const { made, own } = foldersIn(report, waiting);
  const ask: Delete = (all, from) => {
    setGoing(all);
    tray.show(from);
  };
  return (
    <>
      <Group
        title="On this disk"
        action={
          <button type="button" className="button small" disabled={measuring} onClick={() => void measure()}>
            {measuring ? "Measuring…" : "Measure again"}
          </button>
        }
      >
        <Line label="Mitt takes" about="Its sessions, the folders it made and its own records. Docker keeps sandboxes, and they aren't counted.">
          <b className="stored-size">{bytesText(report.bytes)}</b>
        </Line>
        <Line label="Free" about={`Of ${bytesText(report.disk.total)}`}>
          <b className="stored-size">{bytesText(report.disk.free)}</b>
        </Line>
        <Problem>{error ? messageOf(error) : undefined}</Problem>
      </Group>
      <Group
        title="Archive"
        about={archive.length ? `Sessions you put away, and the folders Mitt made for them. ${bytesText(totalOf(archive))} in all.` : undefined}
        action={
          archive.length ? (
            <button type="button" className="button small" onClick={(event) => ask(archive, event.currentTarget)}>
              <Icon name="trash" />
              Clear the archive…
            </button>
          ) : undefined
        }
      >
        {archive.length ? <StoredList all={archive} onDelete={ask} /> : <p className="set-empty">Nothing is archived.</p>}
      </Group>
      {made.length ? (
        <Group title="Folders Mitt made" about="For sessions that were given none, and copies of repositories. They go with every file and session in them.">
          <StoredList all={made} onDelete={ask} />
        </Group>
      ) : null}
      {own.length ? (
        <Group title="Your own folders" about="These stay on your disk. What goes is what Mitt keeps of its sessions there, and the project leaves the list.">
          <StoredList all={own} onDelete={ask} />
        </Group>
      ) : null}
      <DeleteTray tray={tray} all={going} onDeleted={() => void measure()} />
    </>
  );
}
