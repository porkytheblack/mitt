import type { BackgroundTask } from "@/lib/activity";
import { isRunning, useStopping, type SessionCommand } from "@/lib/commands";
import { plural } from "@/lib/describe";
import type { RunCounts } from "@/lib/runs";
import type { Task } from "@/lib/timeline";
import { Unfold } from "../motion";
import { Problem } from "../settings/parts";
import { CommandRow, TaskRow } from "./Going";
import { PanelEmpty } from "./parts";

export interface TasksAppProps {
  readonly sessionId: string;
  readonly tasks: ReadonlyArray<Task>;
  readonly going: ReadonlyArray<BackgroundTask>;
  /** What it left running beside its turns, and what of that has ended. */
  readonly commands: ReadonlyArray<SessionCommand>;
  readonly counts: RunCounts | undefined;
  readonly running: boolean;
  /** An approval waits for the person. */
  readonly waiting: boolean;
}

/** The most ended commands that are shown. */
const MOST_ENDED = 5;

/** What is going on: the task list Mitt keeps, the commands and subagents running now, and those that ended last. */
export function TasksApp({ sessionId, tasks, going, commands, counts, running, waiting }: TasksAppProps) {
  const stopping = useStopping();
  const alive = commands.filter(isRunning);
  const over = commands.filter((command) => !isRunning(command)).slice(-MOST_ENDED).reverse();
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
        <ul className="going" aria-label="In this turn">
          {going.map((task) => (
            <TaskRow key={task.key} sessionId={sessionId} task={task} stopping={stopping} />
          ))}
        </ul>
      ) : null}
      {alive.length ? (
        <section className="going-part">
          <h3>In the background</h3>
          <ul className="going">
            {alive.map((command) => (
              <CommandRow key={command.id} command={command} stopping={stopping} opens />
            ))}
          </ul>
        </section>
      ) : null}
      <Unfold open={stopping.problem !== undefined}>
        <Problem>{stopping.problem}</Problem>
      </Unfold>
      {going.length || alive.length || tasks.length ? null : (
        <PanelEmpty>{waiting ? "It waits for your answer." : running ? "Working, with no command or subagent running." : "Nothing is running."}</PanelEmpty>
      )}
      {over.length ? (
        <section className="going-part">
          <h3>Ended</h3>
          <ul className="going">
            {over.map((command) => (
              <CommandRow key={`${command.id} ${command.startedAt}`} command={command} stopping={stopping} opens />
            ))}
          </ul>
        </section>
      ) : null}
      {counts && ended ? (
        <p className="panel-note">
          {[`${plural(counts.finished, "run")} finished`, counts.failed ? `${counts.failed} failed` : "", counts.stopped ? `${counts.stopped} stopped` : ""].filter(Boolean).join(", ")}
        </p>
      ) : null}
    </>
  );
}
