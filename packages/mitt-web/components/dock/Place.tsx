"use client";

import { bareModel, THINKING_LABEL } from "@/lib/models";
import type { ModelChoice } from "@/lib/choices";
import { lookOfKit, PLAIN_KIT, type KitView } from "@/lib/kits";
import type { Expectation, Wanted } from "@/lib/results";
import { shortName, type Start } from "@/lib/start";
import type { GitStatus, Project, Session, Workspace } from "@/lib/types";
import { PLACES } from "../trays/PlaceTray";
import { Chip } from "../ui/Chip";
import type { TrayState } from "../ui/Tray";

// The chips under the composer: where the work happens, and with what.

function ModelChip({ choice, tray, onKeys }: { choice: ModelChoice; tray: TrayState; onKeys: () => void }) {
  if (!choice.name && !choice.problem) return null;
  if (!choice.name) {
    return (
      <Chip icon="key" tone="sun" title={choice.problem} onClick={onKeys}>
        Add a model
      </Chip>
    );
  }
  const thinking = THINKING_LABEL[choice.thinking].toLowerCase();
  return (
    <Chip icon="spark" tray="model" mark={choice.thinking === "auto" ? undefined : thinking} title={`${choice.model ?? choice.name}${choice.following ? ", your default" : ""}. Thinking: ${thinking}.`} onClick={(from) => (tray.open ? tray.close() : tray.show(from))}>
      {bareModel(choice.name)}
    </Chip>
  );
}

/** What Mitt is set up for. `once`: for the next session only. `problem`: why it isn't the kit that was chosen. */
function KitChip({ kit, once = false, problem, tray }: { kit: KitView; once?: boolean; problem: string | undefined; tray: TrayState }) {
  return (
    <Chip icon={lookOfKit(kit).icon} tone={problem ? "sun" : undefined} tray="kit" mark={once ? "this session" : undefined} title={problem ?? `Its kit: ${kit.title}. ${kit.description}`} onClick={(from) => (tray.open ? tray.close() : tray.show(from))}>
      {kit.title}
    </Chip>
  );
}

/** What the work should end with, once something was asked for. */
function WantedChip({ wanted, tray }: { wanted: ReadonlyArray<Expectation | Wanted>; tray: TrayState }) {
  if (wanted.length === 0) return null;
  const met = wanted.filter((item) => "met" in item && item.met).length;
  const only = wanted.length === 1 ? wanted[0]!.name : undefined;
  const mark = met === wanted.length ? "handed back" : met ? `${met} so far` : "to hand back";
  return (
    <Chip icon="inbox" tray="expect" mark={mark} title={`To hand back: ${wanted.map((item) => item.name).join(", ")}`} onClick={(from) => (tray.open ? tray.close() : tray.show(from))}>
      {only ?? `${wanted.length} results`}
    </Chip>
  );
}

const iconOf = (place: Workspace["kind"]) => (place === "sandbox" ? "sandbox" : "branch");

/** For a session that doesn't exist yet: each one can still be changed. */
export function StartPlace({
  start,
  kit,
  kitProblem,
  projectTray,
  placeTray,
  kitTray,
  expectTray,
  onKeys,
  ...model
}: {
  start: Start;
  kit: KitView | undefined;
  kitProblem: string | undefined;
  projectTray: TrayState;
  placeTray: TrayState;
  kitTray: TrayState;
  expectTray: TrayState;
  choice: ModelChoice;
  tray: TrayState;
  onKeys: () => void;
}) {
  const place = PLACES[start.workspace];
  const { choice, coming, inNewFolder } = start;
  return (
    <div className="chips">
      <Chip
        icon={coming ? "globe" : "folder"}
        mark={coming ? `${Math.round(coming.done * 100)} %` : undefined}
        title={choice?.root ?? (coming ? `${coming.id}, on its way here` : inNewFolder ? "A folder made for this session. Choose another place to work" : "Choose where to work")}
        onClick={(from) => (projectTray.open ? projectTray.close() : projectTray.show(from))}
      >
        {choice?.name ?? (coming ? shortName(coming.id) : inNewFolder ? "A new folder" : "Choose a project")}
      </Chip>
      {kit && (choice || inNewFolder) ? <KitChip kit={kit} once={start.kit !== undefined} problem={kitProblem} tray={kitTray} /> : null}
      {inNewFolder ? null : (
        <Chip icon={iconOf(start.workspace)} tray="place" title={place.about} onClick={(from) => (placeTray.open ? placeTray.close() : placeTray.show(from))}>
          {place.inShort}
        </Chip>
      )}
      <ModelChip onKeys={onKeys} {...model} />
      <WantedChip wanted={start.expects} tray={expectTray} />
    </div>
  );
}

/** For the session on screen: where it is settled, and its model. */
export function SessionPlace({
  session,
  project,
  status,
  kit,
  kitProblem,
  wanted,
  kitTray,
  expectTray,
  onProject,
  onWhere,
  onKeys,
  ...model
}: {
  session: Session | undefined;
  project: Project | undefined;
  status: GitStatus | null | undefined;
  /** The one in use, and why that isn't the one it began with. */
  kit: KitView | undefined;
  kitProblem: string | undefined;
  wanted: ReadonlyArray<Wanted>;
  kitTray: TrayState;
  expectTray: TrayState;
  onProject: () => void;
  /** Shows more of where it works. */
  onWhere: () => void;
  choice: ModelChoice;
  tray: TrayState;
  onKeys: () => void;
}) {
  // A place of its own has a branch of its own.
  const { kind = "project", detail } = session?.workspace ?? {};
  const branch = detail?.branch ?? (status?.repository ? status.branch : undefined);
  return (
    <div className="chips">
      {project ? (
        <Chip icon="folder" title={`${project.root}: what Mitt may use here`} onClick={onProject}>
          {project.name}
        </Chip>
      ) : null}
      {kit && (kit.id !== PLAIN_KIT || kitProblem) ? <KitChip kit={kit} problem={kitProblem} tray={kitTray} /> : null}
      {branch ? (
        <Chip icon={iconOf(kind)} mark={kind === "project" ? undefined : kind} title={`${PLACES[kind].inShort}, on ${branch}`} onClick={onWhere}>
          {branch}
        </Chip>
      ) : null}
      <ModelChip onKeys={onKeys} {...model} />
      <WantedChip wanted={wanted} tray={expectTray} />
    </div>
  );
}
