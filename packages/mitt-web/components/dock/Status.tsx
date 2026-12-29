"use client";

import { useState } from "react";
import { activityLine, elapsed, type BackgroundTask } from "@/lib/activity";
import { addressesOf, nameOf, useStopping, type SessionCommand } from "@/lib/commands";
import { useComputer } from "@/lib/computer";
import { useNow } from "@/lib/time";
import type { Task } from "@/lib/timeline";
import { Swap } from "../motion";
import { CommandRow, TaskRow } from "../panel/Going";
import { Icon } from "../ui/Icon";
import { Strip } from "./Strip";

/** "Dev server in the background", or how many there are. */
const backgroundLine = (commands: ReadonlyArray<SessionCommand>): string | undefined =>
  commands.length ? `${commands.length === 1 ? nameOf(commands[0]!) : commands.length} in the background` : undefined;

const NO_TASKS: ReadonlyArray<Task> = [];

const labelOf = (task: Task) => (task.status === "in_progress" ? task.activeForm ?? task.content : task.content);

export function Elapsed({ since }: { since: string }) {
  const now = useNow(1000);
  return <span className="strip-count">{elapsed(since, now)}</span>;
}

/**
 * What the session is at: its task list as one stitched line, the commands
 * and subagents going on beside it, and what it left running between its
 * turns. One line, open to the whole, where each can be stopped. It folds
 * away once everything is done.
 */
export function StatusStrip({
  sessionId,
  tasks: all,
  going,
  commands,
  running,
}: {
  sessionId: string | null;
  tasks: ReadonlyArray<Task>;
  going: ReadonlyArray<BackgroundTask>;
  /** Those that run. */
  commands: ReadonlyArray<SessionCommand>;
  running: boolean;
}) {
  const stopping = useStopping();
  const computer = useComputer();
  const done = all.filter((task) => task.status === "completed").length;
  // A list that is done is shown for as long as the turn that did it.
  const tasks = running || done < all.length ? all : NO_TASKS;
  const activity = [running ? activityLine(going) : undefined, backgroundLine(commands)].filter(Boolean).join(", ") || undefined;
  const wanted = tasks.length > 0 || activity !== undefined;

  const next = tasks.find((task) => task.status === "in_progress") ?? tasks.find((task) => task.status === "pending");
  const label = tasks.length ? (next ? labelOf(next) : "All tasks done") : activity ?? "";
  // Kept while the strip folds away.
  const [shown, setShown] = useState({ tasks, going, label });
  if (wanted && (shown.tasks !== tasks || shown.going !== going || shown.label !== label)) setShown({ tasks, going, label });
  const oldest = (running ? going[0] : undefined)?.startedAt ?? commands[0]?.startedAt;
  const address = commands.length === 1 ? addressesOf(commands[0]!, computer)[0] : undefined;

  return (
    <Strip
      shown={wanted}
      about="Progress"
      problem={stopping.problem}
      action={
        address ? (
          <a className="button small" href={address} target="_blank" rel="noreferrer" title={address}>
            Open
          </a>
        ) : undefined
      }
      line={
        <>
          {shown.tasks.length ? (
            <span className="stitches" aria-hidden>
              {shown.tasks.map((task, index) => (
                <span key={index} className="stitch" data-state={task.status} />
              ))}
            </span>
          ) : (
            <span className="dot dot-live" data-tone="ok" aria-hidden />
          )}
          <span className="strip-label" role="status">
            <Swap>{shown.label}</Swap>
          </span>
          {shown.tasks.length ? (
            <>
              {activity ? (
                <span className="strip-count strip-running" title={activity}>
                  <Icon name="terminal" />
                  {(running ? going.length : 0) + commands.length}
                </span>
              ) : null}
              <span className="strip-count">
                {done} of {shown.tasks.length}
              </span>
            </>
          ) : oldest ? (
            <Elapsed since={oldest} />
          ) : null}
        </>
      }
    >
      {shown.tasks.length ? (
        <ol className="status-tasks">
          {shown.tasks.map((task, index) => (
            <li key={index} data-state={task.status}>
              <span className="status-knot" aria-hidden />
              {task.content}
            </li>
          ))}
        </ol>
      ) : null}
      {going.length + commands.length ? (
        <ul className="going status-going" aria-label="Still going">
          {sessionId ? going.map((task) => <TaskRow key={task.key} sessionId={sessionId} task={task} stopping={stopping} />) : null}
          {commands.map((command) => (
            <CommandRow key={command.id} command={command} stopping={stopping} />
          ))}
        </ul>
      ) : null}
    </Strip>
  );
}
