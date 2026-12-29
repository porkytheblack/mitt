import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "./api";
import { homePath, plural } from "./describe";
import { isAway } from "./session-list";
import type { ListedSession, Project } from "./types";

/*
 * What sessions and projects take on the daemon's disk, and deleting them for
 * good: one session, or a project with all of its sessions.
 */

/** A session, and what goes when it is deleted. */
export interface StoredSession extends Omit<ListedSession, "instance"> {
  readonly bytes: number;
  /** What of it is nowhere else, such as "changes that aren't committed". */
  readonly unsaved?: string;
}

export interface StoredProject extends Pick<Project, "id" | "name" | "root" | "made"> {
  /** Its folder is one the daemon made, and goes with it. */
  readonly ownsFolder: boolean;
  /** Without its sessions. */
  readonly bytes: number;
  readonly unsaved?: string;
  readonly threads: ReadonlyArray<StoredSession>;
}

export interface StorageReport {
  readonly disk: { readonly free: number; readonly total: number };
  readonly bytes: number;
  readonly projects: ReadonlyArray<StoredProject>;
}

/** Something that is deleted as a whole. */
export interface Stored {
  readonly kind: "session" | "project";
  readonly id: string;
  readonly name: string;
  readonly about: string;
  readonly bytes: number;
  /** The folder that goes with it, with every file in it. */
  readonly folder?: string;
  readonly unsaved?: string;
  /** It is at work or waits for the person, so it can't go now. */
  readonly busy: boolean;
}

export const totalOf = (all: ReadonlyArray<{ readonly bytes: number }>): number => all.reduce((sum, { bytes }) => sum + bytes, 0);

const titleOf = ({ title }: Pick<StoredSession, "title">): string => title || "Untitled session";
const bySize = (a: Stored, b: Stored): number => b.bytes - a.bytes;

function wholeProject(project: StoredProject, waiting: ReadonlySet<string>): Stored {
  const { id, name, root, ownsFolder, threads } = project;
  const unsaved = project.unsaved ?? threads.find((thread) => thread.unsaved)?.unsaved;
  return {
    kind: "project",
    id,
    name,
    about: `${homePath(root)} · ${threads.length ? plural(threads.length, "session") : "no sessions"}`,
    bytes: project.bytes + totalOf(threads),
    ...(ownsFolder ? { folder: root } : {}),
    ...(unsaved ? { unsaved } : {}),
    busy: threads.some((thread) => thread.running || waiting.has(thread.id)),
  };
}

/**
 * The archived sessions, the largest first. A folder that was made for
 * sessions which are all archived goes with them, so it is one with them here.
 */
export function archiveIn({ projects }: StorageReport, waiting: ReadonlySet<string>): Stored[] {
  return projects
    .flatMap((project): Stored[] => {
      const away = project.threads.filter((thread) => isAway(thread, waiting));
      if (project.made && project.ownsFolder && away.length > 0 && away.length === project.threads.length) {
        const whole = wholeProject(project, waiting);
        return [away.length === 1 ? { ...whole, name: titleOf(away[0]!), about: `With its folder, ${homePath(project.root)}` } : whole];
      }
      return away.map((thread) => ({ kind: "session", id: thread.id, name: titleOf(thread), about: `In ${project.name}`, bytes: thread.bytes, ...(thread.unsaved ? { unsaved: thread.unsaved } : {}), busy: false }));
    })
    .sort(bySize);
}

/** The projects by whose folder it is, the largest first. */
export function foldersIn({ projects }: StorageReport, waiting: ReadonlySet<string>): { readonly made: Stored[]; readonly own: Stored[] } {
  const all = projects.map((project) => wholeProject(project, waiting)).sort(bySize);
  return { made: all.filter(({ folder }) => folder !== undefined), own: all.filter(({ folder }) => folder === undefined) };
}

/** Deletes them one after another. Answers with what couldn't be, and why; the rest is gone. */
export async function deleteAll(all: ReadonlyArray<Stored>, onDone: (count: number) => void): Promise<string[]> {
  const left: string[] = [];
  for (const [index, { kind, id, name }] of all.entries()) {
    try {
      await (kind === "project" ? api.deleteProject(id) : api.deleteSession(id));
    } catch (error) {
      // Somebody else was quicker.
      if (!(error instanceof ApiError && error.status === 404)) left.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
    onDone(index + 1);
  }
  return left;
}

export interface StorageState {
  readonly report: StorageReport | undefined;
  readonly error: unknown;
  readonly measuring: boolean;
  readonly measure: () => Promise<void>;
}

/** Measured as the page opens, and when asked: it reads every folder. */
export function useStorage(): StorageState {
  const [report, setReport] = useState<StorageReport>();
  const [error, setError] = useState<unknown>();
  const [measuring, setMeasuring] = useState(true);
  const asked = useRef(0);
  const measure = useCallback(async () => {
    const own = ++asked.current;
    setMeasuring(true);
    const [next, problem] = await api.storage().then((found) => [found, undefined] as const, (cause: unknown) => [undefined, cause] as const);
    if (own !== asked.current) return;
    if (next) setReport(next);
    setError(problem);
    setMeasuring(false);
  }, []);
  useEffect(() => {
    void measure();
    return () => void asked.current++;
  }, [measure]);
  return { report, error, measuring, measure };
}
