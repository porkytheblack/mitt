"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { activeTasks } from "@/lib/activity";
import { isRunning, leftBy, useCommands } from "@/lib/commands";
import { useAlerts, usePartnerAlerts, useProfileAlerts } from "@/lib/alerts";
import { api, titleFrom } from "@/lib/api";
import type { Attachment } from "@/lib/attachments";
import { changedBy, useTurnChanges } from "@/lib/changes";
import { useConversation, useSession } from "@/lib/chat";
import { useConfig, useKitChoice, useMode, useModelChoice } from "@/lib/choices";
import { useComputer } from "@/lib/computer";
import { hasPart, useDaemon } from "@/lib/daemon";
import { driverOf } from "@/lib/drivers";
import { useFollow } from "@/lib/follow";
import { useGitStatus } from "@/lib/git";
import type { EventHub, HubStatus } from "@/lib/hub";
import { SessionImages } from "@/lib/images";
import { KIT_SETTING, PLAIN_KIT, threadOf } from "@/lib/kits";
import { KnownNames, useKnown } from "@/lib/known";
import { useMoments, useMood } from "@/lib/moments";
import { doingOf, lastLetterOf, usePartner, workingFor } from "@/lib/partner";
import { usePanel } from "@/lib/panel";
import { useProfiles } from "@/lib/profiles";
import { openTheme, resolveTheme, usePinned, usePreference, type Theme } from "@/lib/preferences";
import { useProject, waitingIn } from "@/lib/project";
import { useSessionRepository, type Repository } from "@/lib/repositories";
import { carriedOf, SessionResults, useResults, type Output } from "@/lib/results";
import { isCover, type Place, type Section, type StagePlace } from "@/lib/routes";
import { useRunCounts } from "@/lib/runs";
import { useSandbox } from "@/lib/sandbox";
import { useSaver, useSince } from "@/lib/savers/use-saver";
import { useLasting } from "@/lib/time";
import { isArchived, isOwn } from "@/lib/session-list";
import { useSessions } from "@/lib/sessions";
import { useSetup, useSlashCommands } from "@/lib/setup";
import { useShortcuts } from "@/lib/shortcuts";
import { NEW_FOLDER, useStart, type ProjectChoice } from "@/lib/start";
import { askedElsewhere, latestTasks, type Item, type ToolItem } from "@/lib/timeline";
import { useLetterTrust, useNotNow } from "@/lib/trust";
import { commandsOf, type ListedSession } from "@/lib/types";
import { useDrop } from "@/lib/use-drop";
import { useTalking } from "@/lib/voice/use-talking";
import { WithdrawingHere } from "@/lib/withdrawing";
import { doingNow } from "@/lib/work";
import type { Spot } from "@/lib/writing";
import { UndoTray } from "./chat/Changes";
import { Thread, type RunFooters } from "./chat/Thread";
import { Approvals, type Decide } from "./dock/Approvals";
import { Composer, type ComposerHandle } from "./dock/Composer";
import { Latest } from "./dock/Latest";
import { SessionPlace, StartPlace } from "./dock/Place";
import { ArrivalStrip } from "./dock/Arrival";
import { CarriedStrip } from "./dock/Carried";
import { StatusStrip } from "./dock/Status";
import { Travels } from "./dock/Travels";
import { TrustStrip, TrustTray } from "./dock/Trust";
import { WorkStrip } from "./dock/Work";
import { HomeBelow, HomeWords } from "./home/Home";
import { Sky } from "./home/Sky";
import { MITT_IN_SESSION, MITT_ON_HOME, MittStage, mittScale, type MittHandle } from "./mitt/MittStage";
import type { LetterBoxHandle } from "./partner/LetterBox";
import { PartnerPage } from "./partner/PartnerPage";
import type { Job } from "./saver/Saver";
import { SettingsNav } from "./settings/Nav";
import { SettingsPage } from "./settings/Settings";
import { inLetters, usePageActions, usePalette } from "./shell/actions";
import { ProfileSwitcher, ProfilesTray, type ProfilesStep } from "./shell/Profiles";
import { Palette } from "./shell/Palette";
import { AgentSessions, CodingSessions } from "./shell/SessionLists";
import type { SessionRows } from "./shell/SessionRow";
import { Sidebar, Wordmark } from "./shell/Sidebar";
import { Sides, type Side, type SidesProps } from "./shell/Sides";
import { SidePanel } from "./shell/SidePanel";
import { TopBar } from "./shell/TopBar";
import { ExpectTray } from "./trays/ExpectTray";
import { HelpTray } from "./trays/HelpTray";
import { KitTray } from "./trays/KitTray";
import { ModelTray } from "./trays/ModelTray";
import { PlaceTray } from "./trays/PlaceTray";
import { ProjectTray } from "./trays/ProjectTray";
import type { MenuItem } from "./ui/Menu";
import { useTray } from "./ui/Tray";
import { FloatingCall } from "./voice/FloatingCall";

/** Its scenes and their music are only sent for once one is on. */
const Saver = dynamic(() => import("./saver/Saver").then(({ Saver }) => Saver).catch(() => NoSaver), { ssr: false });
/** In its place when they don't come: the page is given back. */
function NoSaver({ onClose }: { onClose: () => void }) {
  useEffect(onClose, [onClose]);
  return null;
}

/** Where Mitt sums up earlier work when the model's window isn't known. */
const COMPACT_AT = 150_000;

const NO_ASKS: ReadonlyArray<ToolItem> = [];
/** So long after a session is done, the agent it works for may still go on with what came of it. */
const HANDOVER_MS = 4_000;
const waitingCalls = (items: ReadonlyArray<Item>): ToolItem[] => items.filter((item): item is ToolItem => item.kind === "tool" && item.approval?.status === "pending");

function lastSaid(items: ReadonlyArray<Item>): string | undefined {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (item.kind === "user" && !item.event) return item.text;
  }
  return undefined;
}

/** Why the last thing didn't work. */
function lastNote(items: ReadonlyArray<Item>): string | undefined {
  const last = items[items.length - 1];
  return last?.kind === "note" ? last.text : undefined;
}

export interface WorkbenchProps {
  readonly place: Place;
  readonly navigate: (place: Place, how?: "push" | "replace") => void;
  readonly hub: EventHub;
  readonly hubStatus: HubStatus;
  /** Whether the person's other profiles can be reached from this page. */
  readonly hasProfiles: boolean;
}

/**
 * The page once the daemon answers: every project's sessions on the left, the
 * one on screen (or a new one) in the middle, its details on the right. The
 * settings and the person's own agent open over the middle, which stays as it was
 * under them.
 */
export function Workbench({ place, navigate, hub, hubStatus, hasProfiles }: WorkbenchProps) {
  // The last place that covers nothing: what is under one that does.
  const [stage, setStage] = useState<StagePlace>(isCover(place) ? { kind: "home" } : place);
  if (!isCover(place) && place !== stage) setStage(place);
  const covered = isCover(place);
  const settings = place.kind === "settings" ? place : undefined;
  // Where the settings were opened, to go back there.
  const [before, setBefore] = useState<Place>(stage);
  if (!settings && place !== before) setBefore(place);

  const sessions = useSessions(hub);
  const daemon = useDaemon(hub);
  const computer = useComputer();
  const [pinned, togglePin] = usePinned();
  const [theme, setTheme] = usePreference<Theme>("theme");
  const [, setSidebar] = usePreference<"open" | "closed">("sidebar");
  const [zen, setZen] = usePreference<"on" | "off">("zen");
  const [glove, setGlove] = usePreference<"on" | "off">("mitt");
  const { config, putConfig } = useConfig();
  const [renameAsked, setRenameAsked] = useState(0);
  const [palette, setPalette] = useState(false);
  const projectTray = useTray("project");
  const placeTray = useTray("place");
  const kitTray = useTray("kit");
  const modelTray = useTray("model");
  const trustTray = useTray("trust");
  const undoTray = useTray("undo");
  const expectTray = useTray("expect");
  const helpTray = useTray("help");
  const profiles = useProfiles(hasProfiles);
  const profilesTray = useTray("profiles");
  const [profilesStep, setProfilesStep] = useState<ProfilesStep>("all");
  const composer = useRef<ComposerHandle>(null);
  const mitt = useRef<MittHandle>(null);
  const letterBox = useRef<LetterBoxHandle>(null);
  const atPartner = place.kind === "partner";
  const partner = usePartner(hub, { isOpen: atPartner, onUnsent: (message) => letterBox.current?.restore(message) });
  const notNow = useNotNow();
  const letterTrust = useLetterTrust(partner.letters, hub, notNow);

  // ── The session on screen, or where the next one starts ────────────────
  const inSession = stage.kind === "session";
  const sessionId = inSession ? stage.sessionId : null;
  const start = useStart(stage, sessions, hub);
  const session = useSession(stage, sessions.sessions);
  const archived = session !== undefined && isArchived(session);
  const projectId = inSession ? stage.projectId : start.choice?.id ?? null;
  const { project, trust, allow } = useProject(projectId, hub);
  const { state, controller, renew, recall, withdrawing } = useConversation(stage, hub, {
    onCreated: (created, isShown) => {
      sessions.put(created);
      if (!isShown) return;
      start.setKit(undefined);
      start.setExpects([]);
      start.startAfresh();
      navigate({ kind: "session", projectId: created.instance.id, sessionId: created.id }, "replace");
    },
    onSettled: sessions.refresh,
    onUnsent: (message) => composer.current?.restore(message),
  });
  const { items, running } = state;
  const first = items.find((item) => item.kind === "user");
  // The first message is in the thread before its session exists. One that couldn't be sent is back in its box.
  const atHome = !inSession && !first;
  const at = atHome ? "home" : "session";
  const unsent = atHome ? lastNote(items) : undefined;
  const [mode, setMode] = useMode(stage, session, project, projectId);
  const model = useModelChoice(stage, { session, project, config, running, onChanged: sessions.refresh });
  // A sandbox is another machine: what happened to the code in there comes from the sandbox's branch, not from a folder here.
  const inSandbox = session?.workspace.kind === "sandbox";
  const here = inSandbox ? undefined : session;
  const sandbox = useSandbox(inSandbox ? session.id : undefined, hub);
  const repository = useSessionRepository(session && hasPart(daemon, "repositories") ? session.id : undefined, hub);
  const changes = useTurnChanges(here, hub);
  const git = useGitStatus(here?.workspace.root, hub);
  const commandsLeft = useCommands(hub);
  const counts = useRunCounts(sessionId, hub);
  const images = useMemo(() => (sessionId && projectId ? { projectId, sessionId } : null), [sessionId, projectId]);

  const changed = useMemo(() => sandbox?.changed ?? (here ? changedBy(here, changes.records) : []), [sandbox, here, changes.records]);
  const { app, show: showApp, toggle: togglePanel } = usePanel(sessionId, changed.length > 0);

  // ── What it hands back ─────────────────────────────────────────────────
  const results = useResults(sessionId, hub);
  const [whole, setWhole] = useState<{ readonly sessionId: string; readonly result: string | undefined }>();
  const showResult = useCallback(
    (result: string | undefined) => {
      if (!sessionId) return;
      setWhole({ sessionId, result });
      if (result) showApp("results");
    },
    [sessionId, showApp],
  );
  const keepsResults = hasPart(daemon, "outputs");
  const expect = useMemo(() => (keepsResults ? () => expectTray.show() : undefined), [keepsResults, expectTray]);

  // ── What it is set up for, and what can be used here ───────────────────
  // While the settings are open, what they are about; read again after them,
  // and after a turn, since the agent may have written a skill.
  const setup = useSetup(settings ? settings.projectId : projectId, running);
  // Kits are chosen and added in the settings too, so they are read again once those close.
  const kits = useKitChoice(stage, { session, projectId, start, info: model.info, version: settings === undefined, onSession: sessions.refresh, onProject: setup.reload });
  const { kit } = kits;
  // What the coding kit proposes is about code that is there already.
  const asksAboutCode = start.inNewFolder && kit?.id === PLAIN_KIT;
  // The helpers of the project's kit aren't there in a session that began with another.
  const agents = useMemo(() => (setup.setup?.agents ?? []).filter((agent) => agent.on && !agent.shadowed && (!agent.kit || agent.kit === kit?.id)), [setup.setup, kit?.id]);
  const commands = useSlashCommands(setup.setup, commandsOf(project), model.info?.commands);
  const known = useKnown(commands, agents);
  const workplace = session?.workspace.kind ?? start.workspace;
  const askTrust = useMemo(() => (projectId ? waitingIn(workplace, trust).filter(({ key }) => !notNow.has(projectId, key)) : []), [projectId, workplace, trust, notNow]);

  // ── The glove ──────────────────────────────────────────────────────────
  const [writing, setWriting] = useState(false);
  const mood = useMood(state, writing);
  useMoments(state, mitt);
  const onWriting = useCallback((spot: Spot | undefined) => {
    setWriting(spot !== undefined);
    mitt.current?.watch(spot);
  }, []);
  const dropping = useDrop({
    enabled: !covered,
    onOver: (x) => mitt.current?.chase(x),
    onLeave: () => mitt.current?.play("glance"),
    onDrop: (files) => {
      composer.current?.attach(files);
      mitt.current?.play("caught");
    },
  });

  // ── Going places ───────────────────────────────────────────────────────
  const focus = useCallback(() => requestAnimationFrame(() => composer.current?.focus()), []);
  /** On a narrow page the sidebar lies over the rest: choosing something in it closes it. */
  const closeOnNarrow = useCallback(() => {
    if (window.matchMedia("(max-width: 820px)").matches) setSidebar("closed");
  }, [setSidebar]);
  const open = useCallback(
    (listed: ListedSession) => {
      navigate({ kind: "session", projectId: listed.instance.id, sessionId: listed.id });
      closeOnNarrow();
    },
    [navigate, closeOnNarrow],
  );
  const alerts = useAlerts({ sessions: sessions.sessions, waiting: sessions.waiting, computer, onOpen: open });
  const { open: openConversation } = partner;
  const openPartner = useCallback(
    (threadId?: string) => {
      if (threadId) openConversation(threadId);
      navigate({ kind: "partner" });
      closeOnNarrow();
      requestAnimationFrame(() => letterBox.current?.focus());
    },
    [openConversation, navigate, closeOnNarrow],
  );
  const newConversation = useCallback(() => {
    openConversation();
    openPartner();
  }, [openConversation, openPartner]);
  usePartnerAlerts(partner, { on: alerts.on, computer, onOpen: openPartner });
  useProfileAlerts(profiles, alerts.on);
  // An older daemon has none.
  useEffect(() => {
    if (atPartner && partner.view === null) navigate({ kind: "home" }, "replace");
  }, [atPartner, partner.view, navigate]);
  const goHome = useCallback(() => {
    navigate({ kind: "home" });
    if (renew()) start.setExpects([]);
    start.setKit(undefined);
    start.startAfresh();
    closeOnNarrow();
  }, [navigate, renew, start, closeOnNarrow]);
  /** To the sessions, as the person left them, or home from there. The sidebar stays, to choose one in. */
  const goCoding = useCallback(() => {
    if (!atPartner) return goHome();
    navigate(stage.kind === "session" && sessions.deleted.has(stage.sessionId) ? { kind: "home" } : stage);
  }, [atPartner, goHome, navigate, stage, sessions.deleted]);
  const goTo = useCallback((side: Side) => (side === "agent" ? openPartner() : goCoding()), [openPartner, goCoding]);
  const { setExpects, setKit, startAfresh, carryOn: goOnFrom, readProjects } = start;
  const newSession = useCallback(() => {
    navigate({ kind: "new", projectId: null });
    if (renew()) setExpects([]);
    setKit(undefined);
    startAfresh();
    readProjects();
    closeOnNarrow();
    focus();
  }, [navigate, renew, setExpects, setKit, startAfresh, readProjects, closeOnNarrow, focus]);
  const carryOn = useCallback(
    (sessionId: string, output: Output) => {
      newSession();
      goOnFrom(carriedOf(sessionId, output));
    },
    [newSession, goOnFrom],
  );
  const openSettings = useCallback(
    (section: Section, within: string | null = null) => {
      for (const tray of [modelTray, kitTray, placeTray]) tray.close();
      navigate({ kind: "settings", section, projectId: within });
    },
    [navigate, modelTray, kitTray, placeTray],
  );
  const isGone = before.kind === "session" && sessions.deleted.has(before.sessionId);
  const closeSettings = useCallback(() => navigate(isGone ? { kind: "home" } : before), [navigate, before, isGone]);
  /** A session on the coding kit, whose skill writes others: what the new one is for is the person's to say. */
  const makeKit = useCallback(() => {
    start.setKit(PLAIN_KIT);
    navigate({ kind: "new", projectId: settings?.projectId ?? null });
    requestAnimationFrame(() => (composer.current?.empty() ? composer.current.fill("/make-a-kit ") : composer.current?.focus()));
  }, [start, navigate, settings?.projectId]);
  const chooseProject = useCallback(
    (chosen: ProjectChoice | typeof NEW_FOLDER) => {
      start.choose(chosen);
      projectTray.close();
      const projectId = chosen === NEW_FOLDER ? null : chosen.id;
      if (projectId !== undefined) navigate({ kind: "new", projectId }, "replace");
      focus();
    },
    [start, projectTray, navigate, focus],
  );
  const chooseRepository = useCallback(
    (repository: Repository) => {
      start.chooseRepository(repository);
      projectTray.close();
      navigate({ kind: "new", projectId: null }, "replace");
      focus();
    },
    [start, projectTray, navigate, focus],
  );
  const pickProject = useCallback(
    (from?: HTMLElement) => {
      start.readProjects();
      projectTray.show(from);
    },
    [start, projectTray],
  );

  const handed = useMemo(() => (sessionId ? { sessionId, open: showResult, carryOn } : null), [sessionId, showResult, carryOn]);

  // ── Talking to it ──────────────────────────────────────────────────────
  const follow = useFollow(atHome ? "home" : sessionId ?? "new");
  const sentFrom = useRef<DOMRect>(undefined);
  const send = useCallback(
    (text: string, after: boolean, attachments: ReadonlyArray<Attachment>) => {
      const talking = controller.current;
      if (!talking) return;
      const hasPlace = start.root !== undefined || start.inNewFolder;
      if (!talking.id && !hasPlace) {
        // Nowhere to start it yet: the message waits in the box while a project is chosen.
        composer.current?.restore({ text, files: attachments });
        pickProject();
        return;
      }
      // Writing in one that was put away brings it back.
      if (session && archived) sessions.archive(session, false);
      sentFrom.current = composer.current?.place();
      follow.jump("instant");
      const chosen = { ...model.pending, ...(start.kit ? { [KIT_SETTING]: start.kit } : {}) };
      const beginning = !talking.id ? { start: { root: start.root, workspace: start.workspace, settings: chosen, expects: start.expects, from: start.from } } : {};
      void talking.send(text, mode, { after, attachments, ...beginning });
      focus();
    },
    [controller, session, archived, sessions, start.root, start.inNewFolder, start.workspace, start.kit, start.expects, start.from, model.pending, mode, follow, pickProject, focus],
  );
  const stop = useCallback(() => void controller.current?.stop(), [controller]);
  const again = useCallback(() => void controller.current?.again(), [controller]);
  const decide = useCallback<Decide>(
    (tool, decision, always) => {
      void controller.current?.decide(tool, decision, always);
      // Back to writing, unless another question follows.
      if (waitingCalls(controller.current?.getState().items ?? []).length === 0) focus();
    },
    [controller, focus],
  );
  const rename = useCallback(
    async (title: string) => {
      if (!session) return;
      try {
        await api.renameSession(session.instanceId, session.id, title);
        const listed = sessions.sessions?.find((item) => item.id === session.id);
        if (listed) sessions.put({ ...listed, title });
        else sessions.refresh();
      } catch {
        // The title stays as it was.
      }
    },
    [session, sessions],
  );
  const askRename = useCallback(() => setRenameAsked((count) => count + 1), []);
  /** Puts the session on screen away, and leaves it; or takes it out again. */
  const archive = useCallback(() => {
    if (!session) return;
    sessions.archive(session, !archived);
    if (!archived) goHome();
  }, [session, archived, sessions, goHome]);

  // ── Looks ──────────────────────────────────────────────────────────────
  const turnTheme = useCallback(
    (from?: { x: number; y: number }) => openTheme(() => setTheme(resolveTheme(theme) === "dark" ? "light" : "dark"), from ?? { x: window.innerWidth / 2, y: 0 }),
    [theme, setTheme],
  );
  const toggleSidebar = useCallback(() => setSidebar((value) => (value === "open" ? "closed" : "open")), [setSidebar]);
  const toggleZen = useCallback(() => setZen((value) => (value === "on" ? "off" : "on")), [setZen]);

  // ── The whole screen, while it works ───────────────────────────────────
  const asks = useMemo(() => waitingCalls(items), [items]);
  const itsSessions = partner.view && partner.threadId ? workingFor(partner.view, partner.threadId, sessions.sessions ?? [], []) : [];
  // Once one is done, it takes a moment until the agent hears of it and goes on.
  const sessionsWork = useLasting(itsSessions.length > 0, HANDOVER_MS);
  const agentWorks = partner.state.running || sessionsWork;
  const working = atPartner && partner.view ? agentWorks : running;
  const asked = atPartner ? itsSessions.some(({ id }) => sessions.waiting.has(id)) : asks.length > 0;

  // ── Talking with it ────────────────────────────────────────────────────
  const { talking, call, callOrGo, goToCall } = useTalking({ hub, partner, profiles, voice: config?.voice, works: agentWorks, atPartner, openPartner, onNoService: () => openSettings("voice") });
  // Whoever talks looks at the page, though they don't touch it.
  const saver = useSaver(working && !call, asked);
  const since = useSince(working);
  const saverOn = saver.shown !== undefined;
  /** What any other session waits for comes up in it too: nobody looks at the list on the left. */
  const allAsks = useMemo(() => [...asks, ...askedElsewhere(sessions.asks.values(), items, sessionId)], [asks, sessions.asks, items, sessionId]);

  // ── What the page can do, for `/`, the palette and the keys ─────────────
  const title = session?.title || (first?.text ? titleFrom(first.text) : "Untitled session");
  const job: Job =
    atPartner && partner.view
      ? { id: partner.threadId ?? null, name: partner.view.name, running: working, since, items: partner.state.items, doing: partner.state.running ? doingOf(partner.state.items) : "Waiting for its sessions", letter: lastLetterOf(partner.letters) }
      : { id: sessionId, name: atHome ? "Mitt" : title, running, since, items, doing: doingNow(items) };
  const whose = useCallback(
    (tool: ToolItem) => {
      const { id, conversationId } = tool.approval ?? {};
      // One it was just asked stays on screen while it goes.
      if (!id || (!atPartner && (conversationId === sessionId || items.some((item) => item.kind === "tool" && item.approval?.id === id)))) return undefined;
      return sessions.sessions?.find((listed) => listed.id === conversationId)?.title || "Another session";
    },
    [items, sessionId, atPartner, sessions.sessions],
  );
  const decideAny = useCallback<Decide>(
    (tool, decision, always) => {
      if (whose(tool) === undefined) decide(tool, decision, always);
      else if (tool.approval) sessions.answer(tool.approval.id, decision).catch(() => undefined);
    },
    [whose, decide, sessions],
  );
  const lastTurn = changes.records.find((record) => !record.undoneAt);
  const actions = usePageActions({
    mode,
    setMode,
    newSession,
    agent: useMemo(() => (partner.view && !atPartner ? () => openPartner() : undefined), [partner.view, atPartner, openPartner]),
    newConversation: partner.view?.threads ? newConversation : undefined,
    call: callOrGo,
    chooseModel: useCallback(() => modelTray.show(), [modelTray]),
    chooseKit: useMemo(() => (kit && (sessionId || start.choice || start.inNewFolder) ? () => kitTray.show() : undefined), [kit, sessionId, start.choice, start.inNewFolder, kitTray]),
    choosePlace: useMemo(() => (atHome ? () => placeTray.show() : undefined), [atHome, placeTray]),
    settings: openSettings,
    expect,
    help: useCallback(() => helpTray.show(), [helpTray]),
    turnTheme: useCallback(() => turnTheme(), [turnTheme]),
    toggleSidebar,
    toggleZen,
    saver: useCallback(() => saver.show(), [saver.show]),
    zen: zen === "on",
    stop: running ? stop : undefined,
    undo: useMemo(() => (lastTurn && !running ? () => undoTray.show() : undefined), [lastTurn, running, undoTray]),
    rename: session ? askRename : undefined,
    archive: session && !running ? archive : undefined,
    archived,
    cost: useMemo(() => (sessionId ? () => document.querySelector<HTMLElement>("[data-tray=spend]")?.click() : undefined), [sessionId]),
    togglePanel: sessionId ? togglePanel : undefined,
  });
  const { show: showProfiles } = profilesTray;
  const openProfiles = useCallback(
    (step: ProfilesStep, from?: HTMLElement) => {
      setProfilesStep(step);
      showProfiles(from);
    },
    [showProfiles],
  );
  const newProfile = useCallback(() => openProfiles("new"), [openProfiles]);
  const letterActions = useMemo(() => inLetters(actions), [actions]);
  const paletteCommands = usePalette(actions, sessions.listed, open, profiles, newProfile);
  useShortcuts({
    palette: () => setPalette((value) => !value),
    sidebar: toggleSidebar,
    zen: toggleZen,
    panel: togglePanel,
    settings: () => (settings ? closeSettings() : openSettings("model")),
    newSession,
    call: callOrGo,
    profile: (index) => {
      const to = profiles?.profiles[index];
      if (profiles && to && to.id !== profiles.here.id) profiles.go(to.id);
    },
    help: () => helpTray.show(),
    escape: saverOn ? saver.hide : settings ? closeSettings : running && !covered ? stop : undefined,
    write: () => (atPartner ? letterBox : composer).current?.focus(),
  });

  const anyWaiting = sessions.waiting.size > 0;
  useEffect(() => {
    const where = settings ? "Settings" : atPartner ? partner.view?.name ?? "Mitt" : inSession ? title : "New session";
    document.title = `${anyWaiting ? "◆ Waiting for you · " : (atPartner ? partner.state.running : running) ? "… " : ""}${[...new Set([where, "Mitt"])].join(" · ")}${profiles && !profiles.here.first ? ` · ${profiles.here.name}` : ""}${computer ? ` on ${computer}` : ""}`;
  }, [settings, atPartner, partner.view?.name, partner.state.running, inSession, title, anyWaiting, running, computer, profiles]);

  // ── What is on screen ──────────────────────────────────────────────────
  const tasks = useMemo(() => latestTasks(items), [items]);
  const going = useMemo(() => activeTasks(items), [items]);
  const ownCommands = leftBy(commandsLeft, sessionId);
  const inBackground = useMemo(() => ownCommands.filter(isRunning), [ownCommands]);
  const said = useMemo(() => lastSaid(items), [items]);
  const footers = useMemo<RunFooters | undefined>(
    () => (session ? { session, records: changes.records, notices: state.notices, marks: state.marks, onChanged: changes.reload } : undefined),
    [session, changes.records, changes.reload, state.notices, state.marks],
  );
  const isPinned = sessionId ? pinned.has(sessionId) : false;
  const menu = useMemo<MenuItem[]>(() => {
    if (!sessionId || !session) return [];
    return [
      { label: isPinned ? "Unpin" : "Pin to the top", icon: "arrowUp", run: () => togglePin(sessionId) },
      { label: "Rename", icon: "pencil", run: askRename },
      ...(running ? [] : [{ label: archived ? "Take out of the archive" : "Archive", icon: "box", run: archive } as const]),
      { label: "What this project may run", icon: "shield", run: () => trustTray.show() },
    ];
  }, [sessionId, session, isPinned, togglePin, askRename, running, archived, archive, trustTray]);
  // ── The sidebar, and the way between its two sides ─────────────────────
  const rows: SessionRows = {
    currentId: covered ? null : sessionId,
    pinned,
    waiting: sessions.waiting,
    commands: commandsLeft,
    onOpen: open,
    onPin: togglePin,
    onRename: (listed) => {
      open(listed);
      askRename();
    },
    onArchive: (listed, away) => {
      sessions.archive(listed, away);
      if (away && listed.id === sessionId) goHome();
    },
  };
  const sides: SidesProps = {
    side: atPartner ? "agent" : "coding",
    onSide: goTo,
    name: partner.view?.name ?? "Mitt",
    unread: partner.unread.total,
    busy: partner.state.running || (partner.view?.threads ?? []).some((thread) => thread.running),
    waiting: sessions.listed.some(({ id }) => sessions.waiting.has(id)),
  };
  // Home carries on with the person's own work.
  const recents = useMemo(() => (stage.kind === "home" ? sessions.listed.filter(isOwn) : []), [stage.kind, sessions.listed]);
  const summary = project?.agent.context.summary;
  const contextTokens = state.tokenCount ?? model.info?.contextTokens;
  const modelChip = { choice: model, tray: modelTray, onKeys: () => openSettings("model") };
  const kitChip = { kit, kitProblem: kits.problem, kitTray };

  return (
    <KnownNames.Provider value={known}>
      <div className="shell" inert={saverOn} data-panel-there={inSession && session && !covered ? (app ? "open" : "rail") : undefined}>
        <aside className="sidebar" aria-label={settings ? "Settings" : "Your agent and sessions"}>
          {settings ? (
            <SettingsNav place={settings} setup={setup.setup} hasProfiles={profiles !== undefined} onGo={navigate} onBack={closeSettings} />
          ) : (
            <Sidebar
              head={partner.view === null ? <Wordmark onHome={goHome} /> : <Sides {...sides} />}
              profiles={profiles ? <ProfileSwitcher profiles={profiles} onAll={(from) => openProfiles("all", from)} onNew={(from) => openProfiles("new", from)} /> : null}
              daemon={daemon}
              hub={hubStatus}
              theme={theme}
              onTheme={setTheme}
              onSettings={() => openSettings("model")}
              onDaemon={() => openSettings("daemon")}
            >
              {atPartner && partner.view ? (
                <AgentSessions sessions={sessions.sessions} agent={partner.view} rows={rows} />
              ) : (
                <CodingSessions sessions={sessions.sessions} agent={partner.view} rows={rows} isNew={atHome} onNew={newSession} />
              )}
            </Sidebar>
          )}
        </aside>
        <div className="scrim" onClick={toggleSidebar} aria-hidden />
        <main className="main">
          <div className="bench" hidden={covered}>
            <TopBar
              sides={partner.view ? <Sides {...sides} compact /> : null}
              title={atHome ? undefined : title}
              driver={driverOf(session?.settings)}
              onRename={session ? (value) => void rename(value) : undefined}
              renameAsked={renameAsked}
              menu={menu}
              context={sessionId && contextTokens ? { tokens: contextTokens, compactAt: model.info?.compactAt ?? summary?.compactAt ?? COMPACT_AT } : undefined}
              usage={sessionId ? model.info?.usage : undefined}
              hub={hubStatus}
              onSidebar={toggleSidebar}
              onPanel={sessionId ? togglePanel : undefined}
              onPalette={() => setPalette(true)}
            />
            <div className="stage" data-at={at}>
              <Sky open={atHome} dark={resolveTheme(theme) === "dark"} onTurn={turnTheme} />
              {atHome ? (
                <div className="above" key="home">
                  <HomeWords start={start} onPick={pickProject} />
                </div>
              ) : (
                <div className="above scroller" key="session" ref={follow.scroller} onScroll={follow.onScroll}>
                  <div className="column" ref={follow.content}>
                    {state.loading ? <p className="opening">Opening the session…</p> : null}
                    {state.error ? <p className="problem">{state.error}</p> : null}
                    {session?.workspace.detail?.note ? <p className="note begins">{session.workspace.detail.note}</p> : null}
                    <SessionImages.Provider value={images}>
                      <SessionResults.Provider value={handed}>
                        <WithdrawingHere.Provider value={withdrawing}>
                          <Thread items={items} running={running} waiting={state.waiting} wait={state.wait} onAgain={again} sentFrom={sentFrom.current} {...(footers ? { footers } : {})} />
                        </WithdrawingHere.Provider>
                      </SessionResults.Provider>
                    </SessionImages.Provider>
                  </div>
                </div>
              )}
              <Travels at={at} className="dock">
                <Latest away={!atHome && follow.away} running={running} onJump={() => follow.jump()} />
                <div className="dock-stack" data-dropping={dropping ? "" : undefined}>
                  {glove === "on" ? <MittStage ref={mitt} mood={mood} scale={mittScale(atHome ? MITT_ON_HOME : MITT_IN_SESSION)} thread={threadOf(kit)} /> : null}
                  <Approvals asks={saverOn ? NO_ASKS : asks} onDecide={decide} />
                  <TrustStrip waiting={askTrust} project={project?.name ?? "This project"} onAllow={allow} onDismiss={() => projectId && notNow.add(projectId, askTrust.map(({ key }) => key))} />
                  {inSession ? null : <ArrivalStrip arrival={start.arrival} onAgain={start.tryAgain} onGiveUp={start.giveUp} />}
                  {inSession ? null : <CarriedStrip from={start.from} onForget={start.startAfresh} />}
                  <WorkStrip
                    key={sessionId}
                    sandbox={sandbox}
                    repository={repository}
                    running={running}
                    onCommit={mode === "plan" ? undefined : () => send("Commit your work.", false, [])}
                    onChanges={() => showApp("changes")}
                    onSettings={() => openSettings("sandboxes")}
                  />
                  <StatusStrip key={`status ${sessionId}`} sessionId={sessionId} tasks={tasks} going={going} commands={inBackground} running={running} />
                  <Composer
                    ref={composer}
                    draft={sessionId ?? (start.kit ? "kit" : "new")}
                    mode={mode}
                    onMode={setMode}
                    running={running}
                    lastSent={said}
                    onRecall={recall}
                    actions={actions}
                    commands={commands}
                    agents={agents}
                    root={here?.workspace.root ?? project?.root ?? start.choice?.root}
                    anyFile={hasPart(daemon, "uploads")}
                    onSend={send}
                    onStop={stop}
                    onWriting={onWriting}
                    onExpect={expect}
                  />
                </div>
                {atHome ? (
                  <StartPlace start={start} projectTray={projectTray} placeTray={placeTray} expectTray={expectTray} {...kitChip} {...modelChip} />
                ) : (
                  <SessionPlace
                    session={session}
                    project={project}
                    status={git}
                    wanted={results.expects}
                    expectTray={expectTray}
                    onProject={() => openSettings("servers", projectId)}
                    onWhere={() => showApp("where")}
                    {...kitChip}
                    {...modelChip}
                  />
                )}
              </Travels>
              {atHome ? (
                <div className="below">
                  {unsent && !start.arrival ? <p className="problem">{unsent}</p> : null}
                  <HomeBelow starters={asksAboutCode ? undefined : kit?.starters} anew={start.inNewFolder} recents={recents} waiting={sessions.waiting} onOpen={open} onStart={(text) => composer.current?.fill(text)} />
                </div>
              ) : null}
            </div>
          </div>
          {atPartner ? (
            <PartnerPage
              partner={partner}
              profiles={profiles?.profiles}
              sides={<Sides {...sides} compact />}
              box={letterBox}
              trust={letterTrust}
              hub={hubStatus}
              works={agentWorks}
              talking={talking}
              actions={letterActions}
              onMenu={toggleSidebar}
              onSettings={() => openSettings("agent")}
              sessions={sessions.sessions}
              waiting={sessions.waiting}
              asks={sessions.asks}
              onAnswer={sessions.answer}
              glove={glove === "on"}
              anyFile={hasPart(daemon, "uploads")}
              onSession={(project, session) => navigate({ kind: "session", projectId: project, sessionId: session })}
              onCarryOn={carryOn}
            />
          ) : null}
          {settings ? (
            <SettingsPage
              place={settings}
              onGo={navigate}
              onClose={closeSettings}
              onMenu={toggleSidebar}
              projects={start.projects}
              setup={setup}
              hub={hubStatus}
              daemon={daemon}
              config={config}
              onConfig={(next) => {
                putConfig(next);
                model.readInfo();
              }}
              theme={theme}
              onTheme={setTheme}
              glove={glove}
              onGlove={setGlove}
              alerts={alerts}
              onSaver={saver.show}
              partner={partner}
              profiles={profiles}
              onNewProfile={(from) => openProfiles("new", from)}
              onMakeKit={makeKit}
              events={hub}
              sessions={sessions.sessions}
              waiting={sessions.waiting}
              onOpen={open}
            />
          ) : null}
        </main>
        {inSession && session && !covered ? (
          <SidePanel
            app={app}
            onApp={showApp}
            session={session}
            project={project}
            changed={changed}
            status={git}
            sandbox={sandbox}
            repository={repository}
            results={results}
            result={whole?.sessionId === sessionId ? whole?.result : undefined}
            onResult={showResult}
            onCarryOn={carryOn}
            onExpect={expect}
            tasks={tasks}
            going={going}
            commands={ownCommands}
            running={running}
            waiting={state.waiting}
            counts={counts}
            onSettings={() => openSettings("servers", projectId)}
          />
        ) : null}
        <Palette open={palette} commands={paletteCommands} onClose={() => setPalette(false)} />
        <ProjectTray
          tray={projectTray}
          start={start}
          hasRepositories={hasPart(daemon, "repositories")}
          onChoose={chooseProject}
          onRepository={chooseRepository}
        />
        <PlaceTray
          tray={placeTray}
          root={start.choice?.root}
          chosen={start.workspace}
          hasSandboxes={hasPart(daemon, "machines")}
          onChoose={start.setWorkspace}
          onSettings={() => openSettings("sandboxes")}
        />
        <KitTray tray={kitTray} choice={kits} project={start.choice?.name} onManage={() => openSettings("kits", projectId)} />
        <ModelTray tray={modelTray} choice={model} fallback={config?.chosen} own={sessionId !== null} onSettings={() => openSettings("model")} />
        <ExpectTray tray={expectTray} expects={sessionId ? results.expects : start.expects} onExpect={sessionId ? results.expect : start.setExpects} />
        <TrustTray tray={trustTray} items={trust ?? []} onAllow={allow} />
        <HelpTray tray={helpTray} />
        {profiles ? (
          <ProfilesTray
            tray={profilesTray}
            step={profilesStep}
            onStep={setProfilesStep}
            profiles={profiles}
            config={config}
            onSettings={() => {
              profilesTray.close();
              openSettings("profiles");
            }}
          />
        ) : null}
        {session && lastTurn ? <UndoTray tray={undoTray} session={session} record={lastTurn} onChanged={changes.reload} /> : null}
      </div>
      <FloatingCall desk={talking.desk} shown={!talking.here} onOpen={goToCall} atPartner={atPartner} />
      {saver.shown ? <Saver shown={saver.shown} job={job} asks={allAsks} onDecide={decideAny} from={whose} onClose={saver.hide} /> : null}
    </KnownNames.Provider>
  );
}
