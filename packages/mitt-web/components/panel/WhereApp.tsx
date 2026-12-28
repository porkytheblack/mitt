import { homePath } from "@/lib/describe";
import type { SessionRepository } from "@/lib/repositories";
import type { GitStatus, Project, Session } from "@/lib/types";
import { PanelRow, RepositoryRow } from "./parts";

/** How the branch stands against the one it follows. */
function upstreamText({ upstream, ahead, behind }: GitStatus): string {
  if (!upstream) return "No upstream";
  if (!ahead && !behind) return `Up to date with ${upstream}`;
  return `${[ahead ? `${ahead} ahead of` : "", behind ? `${behind} behind` : ""].filter(Boolean).join(", ")} ${upstream}`;
}

/** The folder, branch and computer the session works in. */
export function WhereApp({ project, session, repository, status }: { project: Project | undefined; session: Session; repository: SessionRepository | undefined; status: GitStatus | null | undefined }) {
  const worktree = session.workspace.kind === "worktree" ? session.workspace : undefined;
  return (
    <ul>
      <PanelRow icon="folder" title={project?.root} sub={project ? homePath(project.root) : undefined}>
        {project?.name ?? "…"}
      </PanelRow>
      {worktree ? (
        <PanelRow icon="layers" title={worktree.root} sub={[homePath(worktree.root), worktree.detail?.note].filter(Boolean).join(". ")}>
          A worktree of its own
        </PanelRow>
      ) : null}
      {status?.repository ? (
        <PanelRow icon="branch" sub={upstreamText(status)}>
          {status.branch ?? "No branch (detached)"}
        </PanelRow>
      ) : null}
      {repository ? <RepositoryRow repository={repository} /> : null}
      <PanelRow icon="machine" sub="Through Mitt's daemon">
        This computer
      </PanelRow>
    </ul>
  );
}
