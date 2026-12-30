import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { kitOfSession, kitSettingOf, KIT_SETTING, useKits, type KitView } from "./kits";
import { modelText, useSessionInfo } from "./models";
import type { Place } from "./routes";
import { choiceOf, type Start } from "./start";
import {
  MODEL_SETTING,
  MODE_SETTING,
  THINKING_SETTING,
  modeOf,
  modelOf,
  modelSettingOf,
  thinkingOf,
  type ConfigView,
  type Mode,
  type Project,
  type Session,
  type SessionInfo,
  type Settings,
  type Thinking,
} from "./types";

// What the person chose for a session: its mode, its model and how hard that
// thinks, and its kit. A session keeps its own, which Mitt reads at each
// step; one that doesn't exist yet starts with what was chosen before it did.

/** The person's config as the page may see it: read at the start and after each change. */
export function useConfig(): { config: ConfigView | undefined; readConfig: () => void; putConfig: (config: ConfigView) => void } {
  const [config, putConfig] = useState<ConfigView>();
  const readConfig = useCallback(() => {
    api.config().then(putConfig, () => undefined);
  }, []);
  useEffect(readConfig, [readConfig]);
  return { config, readConfig, putConfig };
}

/**
 * The mode. It is kept on the session, so switching to Auto hands calls
 * already waiting to the reviewer, and on the project, for its next session.
 */
export function useMode(place: Place, session: Session | undefined, project: Project | undefined, projectId: string | null): [Mode, (mode: Mode) => void] {
  const [mode, setMode] = useState<Mode>("build");
  const sessionId = place.kind === "session" ? place.sessionId : null;
  const kept = (sessionId ? modeOf(session?.settings) : undefined) ?? modeOf(project?.agent.context.settings);
  useEffect(() => {
    setMode(kept ?? "build");
  }, [kept, sessionId]);
  const choose = useCallback(
    (next: Mode) => {
      setMode(next);
      if (sessionId && projectId) void api.configureSession(projectId, sessionId, { [MODE_SETTING]: next }).catch(() => undefined);
      if (projectId) void api.configureProject(projectId, { [MODE_SETTING]: next }).catch(() => undefined);
    },
    [sessionId, projectId],
  );
  return [mode, choose];
}

export interface ModelChoice {
  /** `provider/model` in use, or that the next session will use. */
  readonly model: string | undefined;
  /** Its name without the provider. */
  readonly name: string | undefined;
  /** Why no model can be used. */
  readonly problem: string | undefined;
  readonly thinking: Thinking;
  /** It follows the person's default. */
  readonly following: boolean;
  /** What the session runs on and has spent; undefined for a new one. */
  readonly info: SessionInfo | undefined;
  readonly readInfo: () => void;
  /** What a session that doesn't exist yet starts with. */
  readonly pending: Settings;
  /** `null` follows the default. */
  readonly choose: (model: string | null) => Promise<void>;
  readonly think: (thinking: Thinking) => Promise<void>;
}

export function useModelChoice(
  place: Place,
  { session, project, config, running, onChanged }: { session: Session | undefined; project: Project | undefined; config: ConfigView | undefined; running: boolean; onChanged: () => void },
): ModelChoice {
  const sessionId = place.kind === "session" ? place.sessionId : null;
  const projectId = place.kind === "session" ? place.projectId : null;
  const [pending, setPending] = useState<Settings>({});
  useEffect(() => {
    if (place.kind === "session") setPending({});
  }, [place.kind]);

  const own = sessionId ? modelSettingOf(session?.settings) : modelSettingOf(pending);
  const ownThinking = thinkingOf((sessionId ? session?.settings : pending)?.[THINKING_SETTING]);
  const { info, reload } = useSessionInfo(projectId, sessionId, running, `${own}|${ownThinking}|${kitSettingOf(session?.settings)}`);
  const summary = project?.agent.context.summary;
  const model = sessionId ? info?.model ?? own : own ?? config?.chosen;

  const configure = useCallback(
    async (settings: Settings) => {
      if (!sessionId || !projectId) {
        setPending((was) => Object.fromEntries(Object.entries({ ...was, ...settings }).filter(([, value]) => value !== null)));
        return;
      }
      await api.configureSession(projectId, sessionId, settings);
      onChanged();
      reload();
    },
    [sessionId, projectId, onChanged, reload],
  );
  return {
    model,
    name: modelText(model) ?? modelOf(project),
    problem: (sessionId ? info?.modelProblem : config?.problem) ?? summary?.modelProblem,
    thinking: (sessionId ? info?.thinking : undefined) ?? ownThinking ?? config?.thinking ?? "auto",
    following: own === undefined,
    info,
    readInfo: reload,
    pending,
    choose: useCallback((next) => configure({ [MODEL_SETTING]: next }), [configure]),
    think: useCallback((next) => configure({ [THINKING_SETTING]: next }), [configure]),
  };
}

export interface KitChoice {
  /** What there is to choose from; none until read, and from a daemon that has none. */
  readonly kits: ReadonlyArray<KitView>;
  /** The one in use: the session's, or what the next one begins with. */
  readonly kit: KitView | undefined;
  /** What choosing another is for: the session on screen, the next one alone, or every new one in the project. */
  readonly reach: "session" | "next" | "project";
  /** Why the one that was chosen isn't the one in use. */
  readonly problem: string | undefined;
  readonly wear: (kit: KitView) => Promise<void>;
}

const NO_KITS: ReadonlyArray<KitView> = [];

/** What Mitt is set up for here. `version` reads the kits again. */
export function useKitChoice(
  place: Place,
  {
    session,
    projectId,
    start,
    info,
    version,
    onSession,
    onProject,
  }: {
    session: Session | undefined;
    projectId: string | null;
    start: Start;
    info: SessionInfo | undefined;
    version: unknown;
    /** The session on screen has another. */
    onSession: () => void;
    /** The project has another: its skills, commands and servers come and go with it. */
    onProject: () => void;
  },
): KitChoice {
  const sessionId = place.kind === "session" ? place.sessionId : null;
  const kits = useKits(projectId, version);
  const { choice, choose, kit: next, setKit } = start;
  // A folder that isn't there yet can't keep a kit: it is chosen for the session.
  const reach = sessionId ? "session" : next || start.inNewFolder ? "next" : "project";
  const begunWith = kitSettingOf(session?.settings);
  const kit = begunWith ? kitOfSession(kits, begunWith, info) : reach === "next" && next ? kits.of(next) : kits.current;

  const { use } = kits;
  const wear = useCallback(
    async ({ id }: KitView) => {
      if (sessionId && projectId) {
        await api.configureSession(projectId, sessionId, { [KIT_SETTING]: id });
        return onSession();
      }
      if (reach === "next") return setKit(id);
      if (projectId) {
        await use(id);
        return onProject();
      }
      if (!choice) return;
      // A folder that isn't a project yet becomes one: its kit is kept with it.
      const opened = await api.reopen(choice.root);
      await api.useKit(opened.id, id);
      choose(choiceOf(opened));
    },
    [sessionId, projectId, reach, use, setKit, choice, choose, onSession, onProject],
  );
  const lost = begunWith !== undefined && kit !== undefined && kit.id !== begunWith;
  return {
    kits: kits.list?.kits ?? NO_KITS,
    kit,
    reach,
    problem: lost ? `This session began with ${kits.titleOf(begunWith)}, which can't be used now.` : reach === "project" ? kits.list?.problem : undefined,
    wear,
  };
}
