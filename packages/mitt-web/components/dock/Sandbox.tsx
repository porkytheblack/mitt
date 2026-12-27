"use client";

import { useState } from "react";
import { hasWork, sizeOf, waitOf, type SessionSandbox } from "@/lib/sandbox";
import { CopyButton } from "../chat/Code";
import { Swap, Unfold } from "../motion";
import { Icon } from "../ui/Icon";
import { Elapsed } from "./Status";

type Line = { readonly kind: "wait" | "kept" | "work"; readonly label: string };

/** What there is to say of a session's sandbox: what the session waits for, or, once its work has ended, what came of it. */
function lineOf({ sandbox, work }: SessionSandbox, running: boolean): Line | undefined {
  if (running) {
    const wait = waitOf(sandbox);
    return wait ? { kind: "wait", label: wait } : undefined;
  }
  if (sandbox.unsaved) return { kind: "kept", label: "Not all of the work came out of the sandbox" };
  if (!hasWork(work)) return undefined;
  return { kind: "work", label: work.commits ? work.branch : "Nothing committed yet" };
}

/** The branch the work is on: what isn't on it yet, and how to take it. */
function Branch({ work: { branch, revision, commits, uncommitted, behind } }: Pick<SessionSandbox, "work">) {
  const command = `git merge ${revision}`;
  return (
    <>
      {behind ? <p>{behind}, so Mitt left it as it is there.</p> : null}
      {uncommitted ? <p>{commits ? "Some of it isn't committed, so it isn't on the branch." : `Once it is, it comes to ${branch} in your project.`} Ask Mitt to commit it.</p> : null}
      {commits > 0 ? (
        <>
          <p>{revision === branch ? "It is a branch of your project. This takes it into the one you are on:" : "This takes all of its commits into the branch you are on:"}</p>
          <div className="sandbox-command">
            <code>{command}</code>
            <CopyButton text={command} />
          </div>
        </>
      ) : null}
    </>
  );
}

/**
 * A session's sandbox, over the message box: what it is at while it gets
 * ready, and between turns the branch with what Mitt did. While Mitt works in
 * it there is nothing to say, and the strip folds away.
 */
export function SandboxStrip({ known, running, onChanges, onSettings }: { known: SessionSandbox | undefined; running: boolean; onChanges: () => void; onSettings: () => void }) {
  const [open, setOpen] = useState(false);
  const line = known && lineOf(known, running);
  const [since, setSince] = useState<string>();
  if ((line?.kind === "wait") !== (since !== undefined)) setSince(line?.kind === "wait" ? new Date().toISOString() : undefined);
  // Kept while the strip folds away.
  const [last, setLast] = useState<{ readonly known: SessionSandbox; readonly line: Line }>();
  if (known && line && (last?.known !== known || last.line.label !== line.label)) setLast({ known, line });
  if (!last) return null;

  const { kind, label } = last.line;
  const { sandbox, work } = last.known;
  return (
    <Unfold open={line !== undefined}>
      <section className="strip" aria-label="Sandbox" data-open={open ? "" : undefined}>
        <button type="button" className="strip-line" aria-expanded={open} onClick={() => setOpen(!open)}>
          {kind === "wait" ? <span className="dot dot-live" data-tone="ok" aria-hidden /> : <Icon name={kind === "kept" ? "sandbox" : "branch"} />}
          <span className="strip-label" role="status">
            <Swap>{label}</Swap>
          </span>
          {kind === "wait" && since ? <Elapsed since={since} /> : null}
          {kind === "work" ? (
            <span className="strip-count sandbox-size">
              <span>{sizeOf(work)}</span>
              {work.added ? <span className="count-added">+{work.added}</span> : null}
              {work.removed ? <span className="count-removed">−{work.removed}</span> : null}
            </span>
          ) : null}
          <span className="chevron" aria-hidden />
        </button>
        <Unfold open={open}>
          <div className="sandbox-more">
            {kind === "work" ? (
              <Branch work={work} />
            ) : kind === "kept" ? (
              <p>{sandbox.unsaved}. The sandbox stays until it does, and Mitt tries again after its next turn.</p>
            ) : sandbox.state === "waiting" ? (
              <p>As many as may be awake are at work. This session goes on as soon as one of them is done.</p>
            ) : (
              <p>A container gets a copy of the project, from its last commit. Next time it only has to wake up.</p>
            )}
            <div className="sandbox-actions">
              {kind === "wait" ? (
                <button type="button" className="button small" onClick={onSettings}>
                  Change how many
                </button>
              ) : (
                <button type="button" className="button small" onClick={onChanges}>
                  See the changes
                </button>
              )}
            </div>
          </div>
        </Unfold>
      </section>
    </Unfold>
  );
}
