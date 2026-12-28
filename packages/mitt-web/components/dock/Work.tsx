"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { plural } from "@/lib/describe";
import { nextStep, pullWord, standingOf, type SessionRepository } from "@/lib/repositories";
import { hasWork, sizeOf, waitOf, type SandboxWork, type SessionSandbox } from "@/lib/sandbox";
import { Swap } from "../motion";
import { useSaving } from "../settings/parts";
import { PullTray } from "../trays/PullTray";
import { Icon } from "../ui/Icon";
import { RunThis } from "../ui/RunThis";
import { useTray } from "../ui/Tray";
import { Elapsed } from "./Status";
import { Strip } from "./Strip";

/** What there is to know of the work of a session that has a branch of its own. */
interface Work {
  /** For one that works in a sandbox. */
  readonly sandbox: SessionSandbox | undefined;
  /** For one whose project a host such as GitHub has. */
  readonly repository: SessionRepository | undefined;
}

type Line = { readonly kind: "wait" | "kept" | "work"; readonly label: string };

/** What to say of it: what the session waits for, or, once its work has ended, what came of that. */
function lineOf({ sandbox: known, repository }: Work, running: boolean): Line | undefined {
  if (running) {
    const wait = known && waitOf(known.sandbox);
    return wait ? { kind: "wait", label: wait } : undefined;
  }
  if (known?.sandbox.unsaved) return { kind: "kept", label: "Not all of the work came out of the sandbox" };
  const work = known?.work ?? repository;
  if (!work || !hasWork(work)) return undefined;
  return { kind: "work", label: work.commits ? work.branch : "Nothing committed yet" };
}

/** How much it is. */
function Size({ sandbox, repository }: Work) {
  if (!sandbox) return repository?.commits ? <span className="strip-count">{plural(repository.commits, "commit")}</span> : null;
  const { work } = sandbox;
  return (
    <span className="strip-count work-size">
      <span>{sizeOf(work)}</span>
      {work.added ? <span className="count-added">+{work.added}</span> : null}
      {work.removed ? <span className="count-removed">−{work.removed}</span> : null}
    </span>
  );
}

/** What isn't on the branch, since it isn't committed. */
const Uncommitted = ({ branch, commits }: Pick<SandboxWork, "branch" | "commits">) => (
  <p>{commits ? "Some of it isn't committed, so it isn't on the branch." : `Once it is, it is on ${branch} in your project.`}</p>
);

/** How to take the branch of a sandbox into the project's own. */
function Branch({ branch, revision, commits, behind }: SandboxWork) {
  return (
    <>
      {behind ? <p>{behind}, so Mitt left it as it is there.</p> : null}
      {commits > 0 ? (
        <>
          <p>{revision === branch ? "It is a branch of your project. This takes it into the one you are on:" : "This takes all of its commits into the branch you are on:"}</p>
          <RunThis command={`git merge ${revision}`} />
        </>
      ) : null}
    </>
  );
}

/** What a session waits for while its sandbox gets ready. */
function Waiting({ sandbox, onSettings }: { sandbox: SessionSandbox["sandbox"]; onSettings: () => void }) {
  return (
    <>
      <p>
        {sandbox.state === "waiting"
          ? "As many as may be awake are at work. This session goes on as soon as one of them is done."
          : "A container gets a copy of the project, from its last commit. Next time it only has to wake up."}
      </p>
      <div className="work-actions">
        <button type="button" className="button small" onClick={onSettings}>
          Change how many
        </button>
      </div>
    </>
  );
}

/**
 * The work of a session with a branch of its own, over the message box: what
 * it waits for while its sandbox gets ready, and between turns the branch
 * with what Mitt did, one step from a pull request. While Mitt works there is
 * nothing to say, and the strip folds away.
 */
export function WorkStrip({
  sandbox,
  repository,
  running,
  onCommit,
  onChanges,
  onSettings,
}: Work & {
  running: boolean;
  /** Has Mitt commit what isn't yet, unless it may not now. */
  onCommit: (() => void) | undefined;
  onChanges: () => void;
  onSettings: () => void;
}) {
  const line = lineOf({ sandbox, repository }, running);
  const [since, setSince] = useState<string>();
  if ((line?.kind === "wait") !== (since !== undefined)) setSince(line?.kind === "wait" ? new Date().toISOString() : undefined);
  const pulling = useTray("pull");
  const { busy, problem, run } = useSaving();
  // Kept while the strip folds away.
  const [last, setLast] = useState<Work & { readonly line: Line }>();
  if (line && (last?.sandbox !== sandbox || last?.repository !== repository || last?.line.label !== line.label)) setLast({ sandbox, repository, line });
  if (!last) return null;

  const { kind, label } = last.line;
  const work = kind === "work" ? last.sandbox?.work ?? last.repository : undefined;
  const there = work && last.repository?.commits ? last.repository : undefined;
  const step = there && nextStep(there);
  const push = (words: string) => (
    <button type="button" className="button small" disabled={busy} onClick={() => void run(() => api.push(there!.threadId))}>
      {busy ? "Pushing…" : words}
    </button>
  );
  const commit = onCommit && work?.uncommitted ? (
    <button type="button" className="button small" onClick={onCommit}>
      Ask Mitt to commit
    </button>
  ) : null;
  return (
    <>
      <Strip
        shown={line !== undefined}
        about="The session's work"
        line={
          <>
            {kind === "wait" ? <span className="dot dot-live" data-tone="ok" aria-hidden /> : <Icon name={kind === "kept" ? "sandbox" : "branch"} />}
            <span className="strip-label" role="status">
              <Swap>{label}</Swap>
            </span>
            {kind === "wait" && since ? <Elapsed since={since} /> : null}
            {kind === "work" ? <Size {...last} /> : null}
          </>
        }
        action={
          step === "propose" ? (
            <button type="button" className="button small" data-tray="pull" onClick={(event) => pulling.show(event.currentTarget)}>
              Open a pull request
            </button>
          ) : step === "push" ? (
            push(`Push ${plural(there!.unpushed, "commit")}`)
          ) : there?.pull ? (
            <a className="button small quiet" href={there.pull.url} target="_blank" rel="noreferrer" title={there.pull.title}>
              {pullWord(there.pull)}
            </a>
          ) : work && !work.commits ? (
            commit
          ) : null
        }
        problem={problem}
      >
        <div className="work-more">
          {kind === "wait" ? (
            <Waiting sandbox={last.sandbox!.sandbox} onSettings={onSettings} />
          ) : (
            <>
              {kind === "kept" ? <p>{last.sandbox!.sandbox.unsaved}. The sandbox stays until it does, and Mitt tries again after its next turn.</p> : null}
              {there ? <p>{standingOf(there)}</p> : null}
              {work?.uncommitted ? <Uncommitted {...work} /> : null}
              {kind === "work" && last.sandbox ? <Branch {...last.sandbox.work} /> : null}
              <div className="work-actions">
                <button type="button" className="button small" onClick={onChanges}>
                  See the changes
                </button>
                {work?.commits ? commit : null}
                {step === "propose" && there!.unpushed > 0 ? push("Only push it") : null}
                {there?.pushed ? (
                  <a className="button small" href={there.pushed.url} target="_blank" rel="noreferrer">
                    See it on {there.where}
                  </a>
                ) : null}
              </div>
            </>
          )}
        </div>
      </Strip>
      {there ? <PullTray tray={pulling} repository={there} /> : null}
    </>
  );
}
