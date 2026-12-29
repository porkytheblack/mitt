import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { EventHub } from "./hub";
import { onTrustChanged } from "./trust";
import type { Project, TrustState, Workplace } from "./types";

export interface ProjectState {
  /** Undefined until read, and for no project. */
  readonly project: Project | undefined;
  /** Everything in it that runs programs or widens permissions; undefined until read. */
  readonly trust: ReadonlyArray<TrustState> | undefined;
  /** Allows the waiting items with these keys, from the next message on. */
  readonly allow: (keys: ReadonlyArray<string>) => Promise<void>;
}

/** What a session in such a place would have if the person allowed it. */
export const waitingIn = (place: Workplace, trust: ReadonlyArray<TrustState> = []): TrustState[] => trust.filter(({ allowed, onlyHere }) => !allowed && !(onlyHere && place === "sandbox"));

/**
 * The project of the session on screen, kept current: what its plugins add
 * (the `/` commands), its model, and what waits for the person to allow.
 * Read again after each of its turns, when one of its sessions could use
 * something it may not run yet, and whenever the window comes back into focus, so a plugin installed or a .mcp.json edited meanwhile shows without
 * a reload.
 */
export function useProject(projectId: string | null, hub: EventHub): ProjectState {
  const [project, setProject] = useState<Project>();
  const [trust, setTrust] = useState<ReadonlyArray<TrustState>>();

  // Opening it again, rather than reading it, makes Mitt look at its plugins again.
  const refresh = useCallback((root: string, id: string) => {
    api.reopen(root).then((opened) => opened.id === id && setProject(opened), () => undefined);
    api.trust(id).then(setTrust, () => undefined);
  }, []);

  useEffect(() => {
    setProject(undefined);
    setTrust(undefined);
    if (!projectId) return;
    let live = true;
    let root: string | undefined;
    const again = () => {
      if (live && root) refresh(root, projectId);
    };
    api.project(projectId).then(
      (found) => {
        if (!live) return;
        root = found.root;
        setProject(found);
        again();
      },
      () => undefined,
    );
    const offEvents = hub.subscribe((event) => {
      if (event.type === "daemon.turn.ended" && event.data.agentId === projectId) again();
    });
    const offTrust = onTrustChanged(hub, (id) => id === projectId, () => void api.trust(projectId).then((items) => live && setTrust(items), () => undefined));
    window.addEventListener("focus", again);
    return () => {
      live = false;
      offEvents();
      offTrust();
      window.removeEventListener("focus", again);
    };
  }, [projectId, hub, refresh]);

  const allow = useCallback(
    async (keys: ReadonlyArray<string>) => {
      if (!project) return;
      setTrust(await api.allow(project.id, keys));
      // What's allowed changes what the project offers: an MCP server's prompts, say.
      refresh(project.root, project.id);
    },
    [project, refresh],
  );

  return { project: project?.id === projectId ? project : undefined, trust, allow };
}
