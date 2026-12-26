"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { isOpen, REMOTE_NAME, type RemoteView } from "@/lib/drivers";
import type { ConfigView } from "@/lib/types";
import { Unfold } from "../motion";
import { Switch } from "../ui/Switch";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";
import { KeyNote, Problem, useSaving } from "./parts";

interface Draft {
  readonly url: string;
  readonly name: string;
  readonly token: string;
  readonly approve: boolean;
}

const EMPTY: Draft = { url: "", name: "", token: "", approve: false };

/** What to call a computer from its address, until the person says. */
function nameFrom(url: string): string {
  try {
    const { hostname } = new URL(url);
    if (/^[\d.[\]:]+$/.test(hostname)) return "sandbox";
    return hostname.split(".")[0]!.replace(/[^a-z0-9-]/gi, "-");
  } catch {
    return "";
  }
}

/** Adds another computer Mitt runs on, or changes one. */
export function RemoteTray({ tray, editing, taken, onSaved }: { tray: TrayState; editing: RemoteView | undefined; taken: ReadonlyArray<string>; onSaved: (config: ConfigView) => void }) {
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const { busy, problem, setProblem, run } = useSaving();
  useAsItOpens(tray, () => {
    setDraft(editing ? { url: editing.url, name: editing.name, token: "", approve: editing.approve } : EMPTY);
    setProblem(undefined);
  });
  const change = (next: Partial<Draft>) => setDraft((was) => ({ ...was, ...next }));

  const url = draft.url.trim();
  const name = draft.name.trim() || nameFrom(url);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!/^https?:\/\/[^/]/.test(url)) return setProblem("Its address starts with https:// or http://, such as https://sandbox.example.com.");
    if (!REMOTE_NAME.test(name)) return setProblem("A name starts with a letter, then letters, digits and dashes.");
    if (name !== editing?.name && taken.includes(name)) return setProblem(`There is a computer called ${name} already.`);
    if (!editing?.tokenSet && !draft.token) return setProblem("It needs the server token from that computer's config.");
    const definition = { url, approve: draft.approve, ...(draft.token ? { token: draft.token } : {}) };
    const renamed = editing && editing.name !== name;
    if (renamed && !draft.token) return setProblem("Give its token again to change its name.");
    const saved = await run(async () => onSaved(await api.setConfig({ remotes: { [name]: definition, ...(renamed ? { [editing.name]: null } : {}) } })));
    if (saved) tray.close();
  };

  return (
    <Tray tray={tray} title={editing ? `Change ${editing.name}` : "Add a computer"} width={440}>
      <form className="form tray-pad" onSubmit={(event) => void save(event)} autoComplete="off">
        <label className="field">
          <span>Its address</span>
          <input className="mono" value={draft.url} onChange={(event) => change({ url: event.target.value })} placeholder="https://sandbox.example.com" data-autofocus spellCheck={false} />
        </label>
        <Unfold open={isOpen(url)}>
          <p className="form-note form-warning">Over plain http, anyone on the way can read the token. Put https in front of it, or reach it through an SSH tunnel.</p>
        </Unfold>
        <label className="field">
          <span>Name</span>
          <input value={draft.name} onChange={(event) => change({ name: event.target.value })} placeholder={nameFrom(url) || "sandbox"} spellCheck={false} />
        </label>
        <label className="field">
          <span>Server token</span>
          <input type="password" autoComplete="off" value={draft.token} onChange={(event) => change({ token: event.target.value })} placeholder={editing?.tokenSet ? "kept as it is" : ""} spellCheck={false} />
        </label>
        <div className="form-switch">
          <span>
            Whoever drives it may answer its approvals
            <span className="form-note">Right for a sandbox with nothing to lose. Otherwise they wait for you.</span>
          </span>
          <Switch on={draft.approve} label="Whoever drives it may answer its approvals" onChange={(approve) => change({ approve })} />
        </div>
        <KeyNote>It goes to your config file, readable only by you.</KeyNote>
        <Problem>{problem}</Problem>
        <div className="tray-actions">
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? "Saving…" : editing ? "Save changes" : "Add and connect"}
          </button>
        </div>
      </form>
    </Tray>
  );
}
