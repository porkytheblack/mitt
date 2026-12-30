import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { driverOf } from "./drivers";
import type { EventHub } from "./hub";
import { Arrivals, placeOfItsOwn, type Arrival, type Repository, type RepositoryName } from "./repositories";
import { fromOf, type Carried, type Expectation } from "./results";
import type { Place } from "./routes";
import type { SessionsState } from "./sessions";
import type { ListedSession, Project, Workplace } from "./types";

/** Where a new session will work: a project the daemon has, or a folder it will open as one. */
export interface ProjectChoice {
  readonly root: string;
  readonly name: string;
  /** Set for a project the daemon has already. */
  readonly id?: string;
  /** It was chosen as a repository of a host, for a branch to hand back there. */
  readonly forBranch?: true;
}

/** In place of a project: a folder made for the session as it starts. */
export const NEW_FOLDER = "new folder";

export const choiceOf = (project: Pick<Project, "id" | "name" | "root">): ProjectChoice => ({ root: project.root, name: project.name, id: project.id });

/** "shop", of "acme/shop". */
export const shortName = (id: string): string => id.split("/").pop() || id;

/** Where a new session in a project works unless the person says otherwise: where their latest one there does. Newest first. */
export const usualPlace = (sessions: ReadonlyArray<ListedSession>, root: string | undefined): Workplace =>
  sessions.find(({ instance, settings }) => instance.root === root && !driverOf(settings))?.workspace.kind ?? "project";

/** The projects to choose from. Folders made for a session are there for who looks for them: their sessions lead back to them. */
export const listedFor = (projects: ReadonlyArray<Project>, query: string, chosen: string | undefined): Project[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return projects.filter(({ root, made }) => (words.length ? words.every((word) => root.toLowerCase().includes(word)) : !made || root === chosen));
};

export interface Start {
  readonly projects: ReadonlyArray<Project>;
  readonly readProjects: () => void;
  /** Undefined until it is known, for a new folder, and while a repository is on its way. */
  readonly choice: ProjectChoice | undefined;
  /** It gets a folder of its own, made as it starts. */
  readonly inNewFolder: boolean;
  readonly choose: (choice: ProjectChoice | typeof NEW_FOLDER) => void;
  /** The repository that was chosen, while it is on its way. */
  readonly coming: Arrival | undefined;
  /** The same, or why it doesn't come. */
  readonly arrival: Arrival | undefined;
  /** Chooses a repository of a host, which is brought here first when it isn't. */
  readonly chooseRepository: (repository: Repository) => void;
  /** Asks for it again, when it didn't come. */
  readonly tryAgain: () => void;
  /** Stops bringing it here: what was chosen before it holds again. */
  readonly giveUp: () => void;
  /** The folder it will work in, or that of the repository that is on its way. */
  readonly root: string | Promise<string> | undefined;
  /** In the project's folder, or in a worktree or sandbox of its own. */
  readonly workspace: Workplace;
  readonly setWorkspace: (workspace: Workplace) => void;
  /** The kit for this one session, where it isn't the project's. */
  readonly kit: string | undefined;
  readonly setKit: (kit: string | undefined) => void;
  /** What it should hand back. */
  readonly expects: ReadonlyArray<Expectation>;
  readonly setExpects: (expects: ReadonlyArray<Expectation>) => void;
  /** What other sessions handed over that it goes on from. */
  readonly from: ReadonlyArray<Carried>;
  /** Goes on from one, where the code of it is, if that is known. */
  readonly carryOn: (from: Carried) => void;
  readonly startAfresh: () => void;
}

/** Where the person's latest session worked. In a folder of its own, or without any yet, the next one gets a new folder. */
export function followOn(latest: ListedSession["instance"] | undefined): ProjectChoice | typeof NEW_FOLDER {
  return latest && !latest.made ? choiceOf(latest) : NEW_FOLDER;
}

/** Where the next session starts: the project the address names, else where the latest session worked. */
export function useStart(place: Place, { listed, sessions }: Pick<SessionsState, "listed" | "sessions">, hub: EventHub): Start {
  const [projects, setProjects] = useState<ReadonlyArray<Project>>([]);
  const [chosen, setChosen] = useState<ProjectChoice | typeof NEW_FOLDER>();
  const [picked, setWorkspace] = useState<Workplace>();
  const [placeForBranch, setPlaceForBranch] = useState<Workplace>("worktree");
  const [kit, setKit] = useState<string>();
  const [expects, setExpects] = useState<ReadonlyArray<Expectation>>([]);
  const readProjects = useCallback(() => {
    api.projects().then(setProjects, () => undefined);
  }, []);
  useEffect(readProjects, [readProjects]);
  // A project that was deleted is no place to start in: its folder may be gone.
  useEffect(
    () =>
      hub.subscribe(({ type, data }) => {
        if (type !== "project.removed") return;
        const removed = projects.find(({ id }) => id === data.agentId)?.root;
        setProjects((all) => all.filter(({ id }) => id !== data.agentId));
        if (removed) setChosen((current) => (current !== NEW_FOLDER && current?.root === removed ? NEW_FOLDER : current));
      }),
    [hub, projects],
  );

  const asked = place.kind === "new" ? place.projectId : null;
  useEffect(() => {
    if (!asked) return;
    let live = true;
    api.project(asked).then(
      (found) => live && setChosen(choiceOf(found)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [asked]);
  const latest = (listed[0] ?? sessions?.[0])?.instance;
  const isRead = sessions !== undefined;
  useEffect(() => {
    if (isRead) setChosen((current) => current ?? followOn(latest));
  }, [isRead, latest]);

  // ── A repository on its way ────────────────────────────────────────────
  const [arrival, setArrival] = useState<Arrival>();
  const [arriving, setArriving] = useState<Promise<string>>();
  const arrivals = useRef<Arrivals>(undefined);
  useEffect(() => {
    const made = new Arrivals(hub, setArrival);
    arrivals.current = made;
    return () => made.stop();
  }, [hub]);
  const giveUp = useCallback(() => arrivals.current?.giveUp(), []);
  const choose = useCallback(
    (choice: ProjectChoice | typeof NEW_FOLDER) => {
      giveUp();
      setChosen(choice);
    },
    [giveUp],
  );

  // ── Going on from something ────────────────────────────────────────────
  const [from, setFrom] = useState<ReadonlyArray<Carried>>([]);
  const carrying = useRef<Carried>(undefined);
  const carryOn = useCallback(
    (carried: Carried) => {
      carrying.current = carried;
      setFrom([carried]);
      api.goesOnIn([fromOf(carried)]).then(
        (project) => {
          if (!project || carrying.current !== carried) return;
          choose(choiceOf(project));
          setWorkspace(project.inPlace ? "project" : undefined);
        },
        // What is wrong with it is said when the message is sent.
        () => undefined,
      );
    },
    [choose],
  );
  const startAfresh = useCallback(() => {
    carrying.current = undefined;
    setFrom([]);
  }, []);
  const bring = useCallback((name: RepositoryName) => {
    const root = arrivals.current!.bring(name).then((project) => {
      setChosen({ ...choiceOf(project), forBranch: true });
      return project.root;
    });
    // Why it doesn't come is said with the arrival, and to whoever waits for it.
    root.catch(() => undefined);
    setArriving(root);
  }, []);
  const chooseRepository = useCallback<Start["chooseRepository"]>(
    (repository) => {
      void placeOfItsOwn().then(setPlaceForBranch);
      // Picked for a folder of the person's own: here it would leave nothing to hand back. They may still pick it for this one.
      setWorkspace((picked) => (picked === "project" ? undefined : picked));
      const { id, root } = repository;
      if (!root) return bring(repository);
      const known = projects.find((project) => project.root === root);
      choose({ ...(known ? choiceOf(known) : { root, name: shortName(id) }), forBranch: true });
    },
    [projects, choose, bring],
  );
  const tryAgain = useCallback(() => arrival && bring(arrival), [arrival, bring]);
  const coming = arrival?.problem ? undefined : arrival;
  const inNewFolder = !coming && chosen === NEW_FOLDER;
  const project = chosen === NEW_FOLDER ? undefined : chosen;

  return {
    projects,
    readProjects,
    choice: coming ? undefined : project,
    inNewFolder,
    choose,
    coming,
    arrival,
    chooseRepository,
    tryAgain,
    giveUp,
    root: coming ? arriving : project?.root,
    // There is nothing in a new folder yet that a copy could start from.
    workspace: inNewFolder ? "project" : (picked ?? (coming || project?.forBranch ? placeForBranch : usualPlace(sessions ?? [], project?.root))),
    setWorkspace,
    kit,
    setKit,
    expects,
    setExpects,
    from,
    carryOn,
    startAfresh,
  };
}
