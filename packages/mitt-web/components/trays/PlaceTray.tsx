"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useSandboxSources } from "@/lib/sandbox";
import type { Workplace } from "@/lib/types";
import { Icon, Tile, type IconName, type TileKind } from "../ui/Icon";
import { Tray, type TrayState } from "../ui/Tray";

/** The three places a session can work in: what they are called, and what choosing one means. */
export const PLACES: Readonly<Record<Workplace, { readonly name: string; readonly inShort: string; readonly about: string; readonly tile: TileKind; readonly icon: IconName }>> = {
  project: {
    name: "Your checkout",
    inShort: "In your checkout",
    about: "The project's own folder, with your work in progress.",
    tile: "quiet",
    icon: "folder",
  },
  worktree: {
    name: "A worktree of its own",
    inShort: "In its own worktree",
    about: "A second checkout beside yours, with its own branch.",
    tile: "git",
    icon: "branch",
  },
  sandbox: {
    name: "A sandbox of its own",
    inShort: "In its own sandbox",
    about: "A container with a copy of the project. Mitt works in there without asking, and you get a branch.",
    tile: "web",
    icon: "sandbox",
  },
};

/** Whether the folder has a repository to make a copy from; undefined until that is known. */
function useIsRepository(root: string | undefined, looking: boolean): boolean | undefined {
  const [known, setKnown] = useState<{ readonly root: string; readonly isRepository: boolean }>();
  useEffect(() => {
    if (!root || !looking) return;
    let live = true;
    api.gitStatus(root).then(
      ({ repository }) => live && setKnown({ root, isRepository: repository }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [root, looking]);
  return known?.root === root ? known?.isRepository : undefined;
}

/** Where the next session works. What can't be had right now says why. */
export function PlaceTray({
  tray,
  root,
  chosen,
  hasSandboxes,
  onChoose,
  onSettings,
}: {
  tray: TrayState;
  /** The folder of the project the session is for. */
  root: string | undefined;
  chosen: Workplace;
  /** An older daemon knows of none. */
  hasSandboxes: boolean;
  onChoose: (place: Workplace) => void;
  onSettings: () => void;
}) {
  const isRepository = useIsRepository(root, tray.open);
  const sources = useSandboxSources(tray.open && hasSandboxes);
  // A sandbox comes from the first that has any to give.
  const none = sources?.every(({ whyNot }) => whyNot) ? sources.map(({ whyNot }) => whyNot).join(" ") : undefined;
  const whyNot = (place: Workplace): string | undefined => {
    if (place === "project") return undefined;
    if (isRepository === false) return "This needs a git repository, and the folder isn't in one.";
    return place === "sandbox" && none ? `${none} Sandboxes run in it.` : undefined;
  };
  const places = (Object.keys(PLACES) as Workplace[]).filter((place) => place !== "sandbox" || hasSandboxes);
  return (
    <Tray tray={tray} title="Where Mitt works" width={420}>
      <ul className="places">
        {places.map((place) => {
          const { name, about, tile, icon } = PLACES[place];
          const reason = whyNot(place);
          return (
            <li key={place}>
              <button
                type="button"
                className="choice"
                aria-current={place === chosen ? "true" : undefined}
                disabled={reason !== undefined}
                onClick={() => {
                  onChoose(place);
                  tray.close();
                }}
              >
                <Tile kind={tile} icon={icon} size="large" />
                <span className="choice-text">
                  <span className="choice-name">{name}</span>
                  <span className="choice-about">{reason ?? about}</span>
                </span>
                {place === chosen ? (
                  <span className="choice-mark">
                    <Icon name="check" />
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      {hasSandboxes ? (
        <button type="button" className="choice choice-more" onClick={onSettings}>
          <Icon name="sliders" />
          <span className="choice-text">How many sandboxes, and what each may use and reach</span>
          <Icon name="forward" />
        </button>
      ) : null}
      {isRepository === false ? null : (
        <p className="tray-text tray-note">
          {hasSandboxes ? "A worktree and a sandbox start from the last commit: what you haven't committed isn't in them." : "A worktree starts from the last commit: what you haven't committed isn't in it."}
        </p>
      )}
    </Tray>
  );
}
