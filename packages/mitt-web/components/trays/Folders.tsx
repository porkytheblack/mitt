"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { homePath } from "@/lib/describe";
import type { FolderListing } from "@/lib/types";
import { Icon } from "../ui/Icon";

const lastPart = (path: string) => path.split("/").filter(Boolean).pop() ?? path;

/** The folder a listing's path is under when it starts with `~`: the listing begins at the person's home. */
const expanded = (typed: string, home: string | undefined): string => (home && (typed === "~" || typed.startsWith("~/")) ? home + typed.slice(1) : typed);

/** The folders under one folder, to walk down to the one that is meant, or to write its path. */
export function Folders({ onChoose, busy = false }: { onChoose: (path: string, name: string) => void; busy?: boolean }) {
  const [path, setPath] = useState<string>();
  const [listing, setListing] = useState<FolderListing>();
  const [error, setError] = useState<string>();
  const [home, setHome] = useState<string>();
  /** What is written in the path's box, while it differs from the folder shown. */
  const [typed, setTyped] = useState<string>();
  useEffect(() => {
    let live = true;
    setError(undefined);
    api.folders(path).then(
      (found) => {
        if (!live) return;
        setListing(found);
        // What was in the box when this was asked for. Anything written since stays.
        setTyped((now) => (now === typed ? undefined : now));
        // Asked for no folder, the daemon answers with the person's home.
        if (path === undefined) setHome(found.path);
      },
      (cause: unknown) => live && setError(cause instanceof Error ? cause.message : String(cause)),
    );
    return () => {
      live = false;
    };
  }, [path]);
  // The end of a long path says more than its beginning.
  const box = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (box.current) box.current.scrollLeft = box.current.scrollWidth;
  }, [listing]);
  const go = (event: FormEvent) => {
    event.preventDefault();
    const wanted = expanded((typed ?? "").trim(), home);
    if (wanted && wanted !== path) setPath(wanted);
    else setTyped(undefined);
  };
  return (
    <>
      <form className="folder-at" onSubmit={go}>
        <button type="button" className="icon-button" disabled={!listing?.parent} aria-label="Up one folder" title="Up one folder" onClick={() => listing?.parent && setPath(listing.parent)}>
          <Icon name="arrowUp" />
        </button>
        <input
          ref={box}
          className="folder-path"
          value={typed ?? (listing ? homePath(listing.path) : "")}
          onChange={(event) => setTyped(event.target.value)}
          onFocus={(event) => event.target.select()}
          placeholder="…"
          title="Write or paste a path to go there, hidden folders too"
          aria-label="The folder's path"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
        />
        {typed === undefined ? (
          <button type="button" className="button small primary" disabled={!listing || busy} onClick={() => listing && onChoose(listing.path, lastPart(listing.path))}>
            Use this folder
          </button>
        ) : (
          <button type="submit" className="button small primary" disabled={!typed.trim()}>
            Go there
          </button>
        )}
      </form>
      {error ? (
        <p className="problem" role="alert">
          Couldn&apos;t list it: {error}
        </p>
      ) : null}
      <ul className="folder-list" key={listing?.path}>
        {listing?.folders.map((folder) => (
          <li key={folder.path} className="folder">
            <button type="button" className="choice" onClick={() => setPath(folder.path)}>
              <Icon name="folder" />
              <span className="choice-text choice-name">{folder.name}</span>
              {folder.project ? <span className="pill">project</span> : null}
            </button>
            <button type="button" className="button small quiet" disabled={busy} onClick={() => onChoose(folder.path, folder.name)}>
              Use
            </button>
          </li>
        ))}
      </ul>
      {listing?.folders.length === 0 ? <p className="tray-text">No folders in here.</p> : null}
      {listing?.truncated ? <p className="tray-text">There are more folders than can be listed: some aren&apos;t shown.</p> : null}
    </>
  );
}
