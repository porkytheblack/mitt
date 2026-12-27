"use client";

import { useState } from "react";
import { activityLine, elapsed, type BackgroundTask } from "@/lib/activity";
import { useNow } from "@/lib/time";
import type { Task } from "@/lib/timeline";
import { Swap, Unfold } from "../motion";
import { Icon } from "../ui/Icon";

const labelOf = (task: Task) => (task.status === "in_progress" ? task.activeForm ?? task.content : task.content);

export function Elapsed({ since }: { since: string }) {
  const now = useNow(1000);
  return <span className="strip-count">{elapsed(since, now)}</span>;
}

/**
 * What the session is at: its task list as one stitched line, and the
 * commands and subagents going on beside it. One line, open to the whole.
 * It folds away once everything is done.
 */
export function StatusStrip({ tasks, going, running }: { tasks: ReadonlyArray<Task>; going: ReadonlyArray<BackgroundTask>; running: boolean }) {
  const [open, setOpen] = useState(false);
  const done = tasks.filter((task) => task.status === "completed").length;
  const unfinished = done < tasks.length;
  const activity = running ? activityLine(going) : undefined;
  const wanted = (tasks.length > 0 && (running || unfinished)) || activity !== undefined;

  const next = tasks.find((task) => task.status === "in_progress") ?? tasks.find((task) => task.status === "pending");
  const label = tasks.length ? (next ? labelOf(next) : "All tasks done") : activity ?? "";
  // Kept while the strip folds away.
  const [shown, setShown] = useState({ tasks, going, label });
  if (wanted && (shown.tasks !== tasks || shown.going !== going || shown.label !== label)) setShown({ tasks, going, label });
  const oldest = going[0]?.startedAt;

  return (
    <Unfold open={wanted}>
      <section className="strip status" aria-label="Progress" data-open={open ? "" : undefined}>
        <button type="button" className="strip-line" aria-expanded={open} onClick={() => setOpen(!open)}>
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
            <span className="strip-count">
              {done} of {shown.tasks.length}
            </span>
          ) : oldest ? (
            <Elapsed since={oldest} />
          ) : null}
          <span className="chevron" aria-hidden />
        </button>
        <Unfold open={open}>
          <ol className="status-tasks">
            {shown.tasks.map((task, index) => (
              <li key={index} data-state={task.status}>
                <span className="status-knot" aria-hidden />
                {task.content}
              </li>
            ))}
          </ol>
          {going.length ? (
            <ul className="status-going" aria-label="Still going">
              {going.map((task) => (
                <li key={task.key}>
                  <Icon name={task.kind === "subagent" ? "subagent" : "terminal"} />
                  <span className="status-what">{task.label}</span>
                  {task.startedAt ? <Elapsed since={task.startedAt} /> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </Unfold>
      </section>
    </Unfold>
  );
}
