"use client";

import { useEffect, useMemo, useRef } from "react";
import type { Alerts } from "@/lib/alerts";
import type { EventHub, HubStatus } from "@/lib/hub";
import { homePath } from "@/lib/describe";
import { useDirection } from "@/lib/motion";
import type { Partner } from "@/lib/partner";
import type { ProfilesHere } from "@/lib/profiles";
import type { Theme } from "@/lib/preferences";
import { SECTIONS, type Place, type SettingsPlace } from "@/lib/routes";
import type { SaverId } from "@/lib/savers/savers";
import type { SetupState } from "@/lib/setup";
import type { ConfigView, DaemonInfo, ListedSession, Project } from "@/lib/types";
import { Icon, NameTile, Tile } from "../ui/Icon";
import { Tray, useTray } from "../ui/Tray";
import { AgentSection } from "./Agent";
import { AutoSection } from "./Auto";
import { BrowserSection } from "./Browser";
import { DaemonSection } from "./Daemon";
import { DriversSection } from "./Drivers";
import { KitsSection } from "./Kits";
import { LanguageSection } from "./Language";
import { LookSection } from "./Look";
import { ModelSection } from "./Model";
import { Behind } from "./parts";
import { PermissionsSection } from "./Permissions";
import { PluginsSection } from "./Plugins";
import { ProfilesSection } from "./Profiles";
import { SandboxesSection } from "./Sandboxes";
import { SECTION } from "./sections";
import { ServersSection } from "./Servers";
import { SkillsSection } from "./Skills";
import { StorageSection } from "./Storage";
import { VoiceSection } from "./Voice";
import { Unusable } from "./Unusable";

/** Everywhere, or in one project: what the section on show is about. */
function Scope({ project, projects, onChoose }: { project: Project | undefined; projects: ReadonlyArray<Project>; onChoose: (projectId: string | null) => void }) {
  const tray = useTray("scope");
  const choose = (projectId: string | null) => {
    onChoose(projectId);
    tray.close();
  };
  const mark = (
    <span className="choice-mark">
      <Icon name="check" />
    </span>
  );
  return (
    <>
      <button type="button" className="scope" data-tray="scope" aria-haspopup="dialog" aria-expanded={tray.open} onClick={(event) => (tray.open ? tray.close() : tray.show(event.currentTarget))}>
        {project ? <NameTile name={project.name} size="small" /> : <Icon name="globe" />}
        <span key={project?.id ?? "everywhere"} className="swap">
          {project?.name ?? "Everywhere"}
        </span>
        <span className="chevron" aria-hidden />
      </button>
      <Tray tray={tray} title="Settings for" width={360}>
        <ul>
          <li>
            <button type="button" className="choice" aria-current={project ? undefined : "true"} onClick={() => choose(null)}>
              <Tile kind="web" icon="globe" />
              <span className="choice-text">
                <span className="choice-name">Everywhere</span>
                <span className="choice-about">Yours, in every project</span>
              </span>
              {project ? null : mark}
            </button>
          </li>
          {projects.map((item) => (
            <li key={item.id}>
              <button type="button" className="choice" aria-current={item.id === project?.id ? "true" : undefined} onClick={() => choose(item.id)}>
                <NameTile name={item.name} />
                <span className="choice-text">
                  <span className="choice-name">{item.name}</span>
                  <span className="choice-about">{homePath(item.root)}</span>
                </span>
                {item.id === project?.id ? mark : null}
              </button>
            </li>
          ))}
        </ul>
      </Tray>
    </>
  );
}

export interface SettingsPageProps {
  readonly place: SettingsPlace;
  readonly onGo: (place: Place) => void;
  readonly onClose: () => void;
  readonly onMenu: () => void;
  readonly projects: ReadonlyArray<Project>;
  readonly setup: SetupState;
  readonly hub: HubStatus;
  readonly daemon: DaemonInfo | undefined;
  readonly config: ConfigView | undefined;
  readonly onConfig: (config: ConfigView) => void;
  readonly theme: Theme;
  readonly onTheme: (theme: Theme) => void;
  readonly glove: "on" | "off";
  readonly onGlove: (glove: "on" | "off") => void;
  readonly onSaver: (scene?: SaverId) => void;
  readonly alerts: Alerts;
  readonly partner: Partner;
  readonly profiles: ProfilesHere | undefined;
  readonly onNewProfile: (from: HTMLElement) => void;
  /** Starts a session that writes a new kit. */
  readonly onMakeKit: () => void;
  /** The daemon's events, for what changes by itself. */
  readonly events: EventHub;
  readonly sessions: ReadonlyArray<ListedSession> | undefined;
  /** Those that wait for the person. */
  readonly waiting: ReadonlySet<string>;
  readonly onOpen: (session: ListedSession) => void;
}

/** One section of the settings. What it can say about one project, it says about the one chosen at its head. */
export function SettingsPage({ place, onGo, onClose, onMenu, projects, setup, hub, daemon, config, onConfig, theme, onTheme, glove, onGlove, onSaver, alerts, partner, profiles, onNewProfile, onMakeKit, events, sessions, waiting, onOpen }: SettingsPageProps) {
  const { section } = place;
  const { label, about, kind, icon, scoped } = SECTION[section];
  const project = useMemo(() => projects.find((item) => item.id === place.projectId), [projects, place.projectId]);
  const projectId = place.projectId;
  const direction = useDirection(section, SECTIONS);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    page.current?.scrollTo({ top: 0 });
  }, [section]);

  // The settings of an older daemon end here: the page is ahead of it until it is restarted.
  const show = () => {
    switch (section) {
      case "model":
        return config ? <ModelSection config={config} onConfig={onConfig} /> : null;
      case "agent":
        return <AgentSection partner={partner} config={config} profiles={profiles} />;
      case "voice":
        return config ? <VoiceSection config={config} onConfig={onConfig} /> : null;
      case "language":
        return config ? <LanguageSection config={config} onConfig={onConfig} /> : null;
      case "profiles":
        return <ProfilesSection profiles={profiles} onNew={onNewProfile} />;
      case "auto":
        return config ? <AutoSection config={config} onConfig={onConfig} /> : null;
      case "browser":
        return config ? <BrowserSection config={config} onConfig={onConfig} /> : null;
      case "sandboxes":
        return config ? <SandboxesSection config={config} onConfig={onConfig} events={events} sessions={sessions} onOpen={onOpen} /> : null;
      case "look":
        return <LookSection theme={theme} onTheme={onTheme} glove={glove} onGlove={onGlove} alerts={alerts} profiles={profiles} onSaver={onSaver} />;
      case "storage":
        return <StorageSection waiting={waiting} />;
      case "daemon":
        return <DaemonSection daemon={daemon} hub={hub} config={config} />;
      case "drivers":
        return <DriversSection config={config} onConfig={onConfig} />;
      case "kits":
        return <KitsSection projectId={projectId} project={project} onChanged={setup.reload} onMake={onMakeKit} />;
      default:
    }
    if (setup.error) return <Behind error={setup.error} />;
    if (section === "permissions") return <PermissionsSection projectId={projectId} project={project} state={setup} onServers={() => onGo({ ...place, section: "servers" })} />;
    if (!setup.setup) return null;
    if (section === "servers") return <ServersSection state={setup} projectId={projectId} project={project} />;
    if (section === "skills") return <SkillsSection state={setup} projectId={projectId} project={project} />;
    return <PluginsSection state={setup} projectId={projectId} project={project} />;
  };
  return (
    <div className="set" ref={page}>
      <div className="set-page">
        <header className="set-top">
          <button type="button" className="icon-button set-menu" onClick={onMenu} aria-label="Show or hide the settings' sections">
            <Icon name="sidebar" />
          </button>
          <div className="set-heading" key={section} data-from={direction}>
            <Tile kind={kind} icon={icon} size="large" />
            <div>
              <h1>{label}</h1>
              <p>{about}</p>
            </div>
          </div>
          {scoped ? <Scope project={project} projects={projects} onChoose={(next) => onGo({ ...place, projectId: next })} /> : null}
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close settings" title="Close (esc)">
            <Icon name="close" />
          </button>
        </header>
        <div className="set-body" key={`${section} ${scoped ? projectId ?? "" : ""}`} data-from={direction}>
          {/* The kits say themselves what is wrong with them. */}
          {scoped && section !== "kits" ? <Unusable problems={setup.setup?.problems ?? []} /> : null}
          {show()}
        </div>
      </div>
    </div>
  );
}
