"use client";

import { api } from "@/lib/api";
import type { Sandbox } from "@/lib/sandbox";
import { Problem, useSaving } from "../settings/parts";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";

/** Asks before a sandbox is removed, and again, more plainly, when work in it would be lost. */
export function RemoveSandboxTray({ tray, sandbox }: { tray: TrayState; sandbox: Sandbox }) {
  const { busy, problem, setProblem, run } = useSaving();
  useAsItOpens(tray, () => setProblem(undefined));
  // It was tried once: its code can't be brought home.
  const isLosing = problem !== undefined && sandbox.unsaved !== undefined;
  const remove = async () => {
    if (await run(() => api.removeSandbox(sandbox.threadId, isLosing))) tray.close();
  };
  return (
    <Tray tray={tray} title={isLosing ? "Remove it and lose work?" : "Remove this sandbox?"} width={400}>
      <p className="tray-text">
        {isLosing
          ? "The code Mitt wrote in there since it was last brought home goes with it."
          : "What Mitt did to the code stays on its branch. Everything else in there goes: installed packages, build output, files that git ignores. The session stays, and gets a new sandbox when it needs one."}
      </p>
      <Problem>{problem}</Problem>
      <div className="tray-actions">
        <button type="button" className="button" disabled={busy} onClick={tray.close}>
          Keep it
        </button>
        <button type="button" className="button primary" data-autofocus disabled={busy} onClick={() => void remove()}>
          {busy ? "Removing…" : isLosing ? "Remove it anyway" : "Remove"}
        </button>
      </div>
    </Tray>
  );
}
