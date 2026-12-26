import { elapsed, type BackgroundTask } from "@/lib/activity";
import type { RunCounts } from "@/lib/runs";
import { useNow } from "@/lib/time";
import type { Task } from "@/lib/timeline";
import { plural } from "../chat/Changes";
import { PanelEmpty, PanelRow } from "./parts";

export interface TasksAppProps {
  readonly tasks: ReadonlyArray<Task>;
  readonly going: ReadonlyArray<BackgroundTask>;
  readonly counts: RunCounts | undefined;
  readonly running: boolean;
  /** An approval waits for the person. */
  readonly waiting: boolean;
}

/** What is going on: the task list Mitt keeps, and the commands and subagents running now. */
export function TasksApp({ tasks, going, counts, running, waiting }: TasksAppProps) {
  const now = useNow(1000);
  const ended = counts ? counts.finished + counts.failed + counts.stopped : 0;
  return (
    <>
      {tasks.length ? (
        <ol className="status-tasks">
          {tasks.map((task, index) => (
            <li key={index} data-state={task.status}>
              <span className="status-knot" aria-hidden />
              {task.content}
            </li>
          ))}
        </ol>
      ) : null}
      {going.length ? (
        <ul>
          {going.map((task) => (
            <PanelRow key={task.key} icon={task.kind === "subagent" ? "subagent" : "terminal"} end={task.startedAt ? elapsed(task.startedAt, now) : undefined}>
              {task.label}
            </PanelRow>
          ))}
        </ul>
      ) : tasks.length ? null : (
        <PanelEmpty>{waiting ? "It waits for your answer." : running ? "Working, with no command or subagent running." : "Nothing is running."}</PanelEmpty>
      )}
      {counts && ended ? (
        <p className="panel-note">
          {[`${plural(counts.finished, "run")} finished`, counts.failed ? `${counts.failed} failed` : "", counts.stopped ? `${counts.stopped} stopped` : ""].filter(Boolean).join(", ")}
        </p>
      ) : null}
    </>
  );
}
