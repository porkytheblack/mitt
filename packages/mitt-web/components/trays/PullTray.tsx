"use client";

import { useRef, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { plural } from "@/lib/describe";
import type { PullDraft, SessionRepository } from "@/lib/repositories";
import { messageOf, Problem, useSaving } from "../settings/parts";
import { Icon } from "../ui/Icon";
import { Switch } from "../ui/Switch";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";

/** A pull request for a session's branch, already written from what its commits say. */
export function PullTray({ tray, repository: { threadId, id, where, branch, unpushed, uncommitted } }: { tray: TrayState; repository: SessionRepository }) {
  const [pull, setPull] = useState<PullDraft>();
  const [isDraft, setDraft] = useState(false);
  const { busy, problem, setProblem, run } = useSaving();
  const readings = useRef(0);
  useAsItOpens(tray, () => {
    const reading = ++readings.current;
    setPull(undefined);
    setProblem(undefined);
    api.draftPull(threadId).then(
      (written) => reading === readings.current && setPull(written),
      (error: unknown) => reading === readings.current && setProblem(messageOf(error)),
    );
  });
  const write = (change: Partial<PullDraft>) => setPull((now) => now && { ...now, ...change });
  const open = async (event: FormEvent) => {
    event.preventDefault();
    if (pull && (await run(() => api.proposePull(threadId, { title: pull.title, body: pull.body, draft: isDraft })))) tray.close();
  };
  return (
    <Tray tray={tray} title="Open a pull request" width={480}>
      <form className="form tray-pad" onSubmit={(event) => void open(event)}>
        <p className="pull-way" title={`${branch} into ${pull?.base ?? "…"}, in ${id}`}>
          <Icon name="branch" />
          <span className="pull-branch">{branch}</span>
          <Icon name="forward" />
          <span>{pull?.base ?? "…"}</span>
        </p>
        <label className="field">
          <span>Title</span>
          <input data-autofocus value={pull?.title ?? ""} placeholder={pull ? "What it does" : problem ? "" : "Reading the commits…"} readOnly={!pull} onChange={(event) => write({ title: event.target.value })} />
        </label>
        <label className="field">
          <span>Text</span>
          <textarea rows={6} value={pull?.body ?? ""} placeholder={pull ? "What whoever reviews it should know" : ""} readOnly={!pull} onChange={(event) => write({ body: event.target.value })} />
        </label>
        <div className="form-switch">
          <span>
            As a draft
            <span className="form-note">It isn&apos;t ready to be merged yet.</span>
          </span>
          <Switch on={isDraft} onChange={setDraft} label="As a draft" />
        </div>
        {uncommitted ? <p className="form-note">Some of the work isn&apos;t committed, so it won&apos;t be in it.</p> : null}
        <Problem>{problem}</Problem>
        <div className="tray-actions">
          {unpushed > 0 ? <span className="form-note pull-note">This also pushes {plural(unpushed, "commit")} to {where}.</span> : null}
          <button type="submit" className="button primary" disabled={busy || !pull?.title.trim()}>
            {busy ? "Opening…" : "Open it"}
          </button>
        </div>
      </form>
    </Tray>
  );
}
