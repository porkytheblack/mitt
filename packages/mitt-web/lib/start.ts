import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { Expectation } from "./results";
import type { Place } from "./routes";
import type { ListedSession, Project } from "./types";

/** Where a new session will work: a project the daemon has, or a folder it will open as one. */
export interface ProjectChoice {
  readonly root: string;
  readonly name: string;
  /** Set for a project the daemon has already. */
  readonly id?: string;
}

export const choiceOf = (project: Pick<Project, "id" | "name" | "root">): ProjectChoice => ({ root: project.root, name: project.name, id: project.id });

export interface Start {
  readonly projects: ReadonlyArray<Project>;
  readonly readProjects: () => void;
  readonly choice: ProjectChoice | undefined;
  readonly choose: (choice: ProjectChoice) => void;
  /** Work in a git worktree of its own. */
  readonly worktree: boolean;
  readonly setWorktree: (worktree: boolean) => void;
  /** The kit for this one session, where it isn't the project's. */
  readonly kit: string | undefined;
  readonly setKit: (kit: string | undefined) => void;
  /** What it should hand back. */
  readonly expects: ReadonlyArray<Expectation>;
  readonly setExpects: (expects: ReadonlyArray<Expectation>) => void;
}

/** Where the next session starts: the project the address names, else where the latest session worked. */
export function useStart(place: Place, latest: ListedSession["instance"] | undefined): Start {
  const [projects, setProjects] = useState<ReadonlyArray<Project>>([]);
  const [choice, choose] = useState<ProjectChoice>();
  const [worktree, setWorktree] = useState(false);
  const [kit, setKit] = useState<string>();
  const [expects, setExpects] = useState<ReadonlyArray<Expectation>>([]);
  const readProjects = useCallback(() => {
    api.projects().then(setProjects, () => undefined);
  }, []);
  useEffect(readProjects, [readProjects]);

  const asked = place.kind === "new" ? place.projectId : null;
  useEffect(() => {
    if (!asked) return;
    let live = true;
    api.project(asked).then(
      (found) => live && choose(choiceOf(found)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [asked]);
  useEffect(() => {
    if (latest) choose((current) => current ?? { root: latest.root, name: latest.name, id: latest.id });
  }, [latest]);

  return { projects, readProjects, choice, choose, worktree, setWorktree, kit, setKit, expects, setExpects };
}
