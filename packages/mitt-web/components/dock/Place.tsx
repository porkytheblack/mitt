"use client";

import { bareModel, THINKING_LABEL } from "@/lib/models";
import type { ModelChoice } from "@/lib/choices";
import { lookOfKit, PLAIN_KIT, type KitView } from "@/lib/kits";
import type { Expectation, Wanted } from "@/lib/results";
import type { Start } from "@/lib/start";
import type { GitStatus, Project, Session } from "@/lib/types";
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
    <Chip icon="spark" tray="model" title={`${choice.model ?? choice.name}${choice.following ? ", your default" : ""}. Thinking: ${thinking}.`} onClick={(from) => (tray.open ? tray.close() : tray.show(from))}>
      {bareModel(choice.name)}
      {choice.thinking === "auto" ? null : <span className="chip-mark">{thinking}</span>}
    </Chip>
  );
}

/** What Mitt is set up for. `once`: for the next session only. `problem`: why it isn't the kit that was chosen. */
function KitChip({ kit, once = false, problem, tray }: { kit: KitView; once?: boolean; problem: string | undefined; tray: TrayState }) {
  return (
    <Chip icon={lookOfKit(kit).icon} tone={problem ? "sun" : undefined} tray="kit" title={problem ?? `Its kit: ${kit.title}. ${kit.description}`} onClick={(from) => (tray.open ? tray.close() : tray.show(from))}>
      {kit.title}
      {once ? <span className="chip-mark">this session</span> : null}
    </Chip>
  );
}

/** What the work should end with, once something was asked for. */
function WantedChip({ wanted, tray }: { wanted: ReadonlyArray<Expectation | Wanted>; tray: TrayState }) {
  if (wanted.length === 0) return null;
  const met = wanted.filter((item) => "met" in item && item.met).length;
  const only = wanted.length === 1 ? wanted[0]!.name : undefined;
  return (
    <Chip icon="inbox" tray="expect" title={`To hand back: ${wanted.map((item) => item.name).join(", ")}`} onClick={(from) => (tray.open ? tray.close() : tray.show(from))}>
      {only ?? `${wanted.length} results`}
      <span className="chip-mark">{met === wanted.length ? "handed back" : met ? `${met} so far` : "to hand back"}</span>
    </Chip>
  );
}

/** For a session that doesn't exist yet: each one can still be changed. */
export function StartPlace({ start, kit, kitProblem, projectTray, kitTray, expectTray, onKeys, ...model }: { start: Start; kit: KitView | undefined; kitProblem: string | undefined; projectTray: TrayState; kitTray: TrayState; expectTray: TrayState; choice: ModelChoice; tray: TrayState; onKeys: () => void }) {
  return (
    <div className="chips">
      <Chip icon="folder" title={start.choice?.root ?? "Choose where to work"} onClick={(from) => (projectTray.open ? projectTray.close() : projectTray.show(from))}>
        {start.choice?.name ?? "Choose a project"}
      </Chip>
      {kit && start.choice ? <KitChip kit={kit} once={start.kit !== undefined} problem={kitProblem} tray={kitTray} /> : null}
      <Chip
        icon="branch"
        pressed={start.worktree}
        title="A git worktree of its own, from the last commit, so it doesn't touch your checkout. Uncommitted changes aren't in it."
        onClick={() => start.setWorktree(!start.worktree)}
      >
        {start.worktree ? "In its own worktree" : "In your checkout"}
      </Chip>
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
  choice: ModelChoice;
  tray: TrayState;
  onKeys: () => void;
}) {
  const worktree = session?.workspace.kind === "worktree" ? session.workspace : undefined;
  const branch = worktree?.detail?.branch ?? (status?.repository ? status.branch : undefined);
  return (
    <div className="chips">
      {project ? (
        <Chip icon="folder" title={`${project.root}: what Mitt may use here`} onClick={onProject}>
          {project.name}
        </Chip>
      ) : null}
      {kit && (kit.id !== PLAIN_KIT || kitProblem) ? <KitChip kit={kit} problem={kitProblem} tray={kitTray} /> : null}
      {branch ? (
        <Chip icon="branch" title={worktree ? `A git worktree of its own: ${worktree.root}` : `On ${branch}`}>
          {branch}
          {worktree ? <span className="chip-mark">worktree</span> : null}
        </Chip>
      ) : null}
      <ModelChip onKeys={onKeys} {...model} />
      <WantedChip wanted={wanted} tray={expectTray} />
    </div>
  );
}
