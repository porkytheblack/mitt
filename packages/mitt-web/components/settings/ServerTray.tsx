"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { useDirection } from "@/lib/motion";
import { definitionOf, draftFrom, EMPTY_DRAFT, readServer, type Pair, type ServerDraft } from "@/lib/servers";
import type { ServerView, Setup } from "@/lib/setup";
import { Segmented, Unfold } from "../motion";
import { Icon } from "../ui/Icon";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";
import { KeyNote, Problem, useSaving } from "./parts";

const STEPS = ["paste", "fields"] as const;
type Step = (typeof STEPS)[number];

const KINDS = [
  { value: "program", label: "A program here" },
  { value: "web", label: "A web address" },
] as const;

const EXAMPLES: ReadonlyArray<readonly [what: string, example: string]> = [
  ["A command", "npx -y @playwright/mcp@latest"],
  ["A web address", "https://mcp.example.com/mcp"],
  ["Its JSON", '{ "mcpServers": { … } }'],
];

/** What it needs to be given: keys and settings of a program, headers of a web address. */
function Pairs({ pairs, web, onChange }: { pairs: ReadonlyArray<Pair>; web: boolean; onChange: (pairs: ReadonlyArray<Pair>) => void }) {
  const change = (index: number, next: Partial<Pair>) => onChange(pairs.map((pair, at) => (at === index ? { ...pair, ...next } : pair)));
  const word = web ? "header" : "variable";
  return (
    <div className="field">
      <span>{web ? "Headers" : "Environment"}</span>
      {pairs.map((pair, index) => (
        <div className="pair" key={index}>
          <input value={pair.name} onChange={(event) => change(index, { name: event.target.value })} placeholder={web ? "Authorization" : "API_TOKEN"} aria-label={`Name of ${word} ${index + 1}`} spellCheck={false} readOnly={pair.kept} />
          <input
            type="password"
            autoComplete="off"
            value={pair.value}
            onChange={(event) => change(index, { value: event.target.value })}
            placeholder={pair.kept ? "kept as it is" : "value"}
            aria-label={`Value of ${pair.name || `${word} ${index + 1}`}`}
            spellCheck={false}
          />
          <button type="button" className="icon-button" aria-label={`Remove ${pair.name || word}`} onClick={() => onChange(pairs.filter((_, at) => at !== index))}>
            <Icon name="close" />
          </button>
        </div>
      ))}
      <button type="button" className="link add-pair" onClick={() => onChange([...pairs, { name: "", value: "" }])}>
        Add a {word}
      </button>
    </div>
  );
}

/** Adds a server from whatever its docs give, or changes one that is there. */
export function ServerTray({ tray, editing, projectId, project, onSaved }: { tray: TrayState; editing: ServerView | undefined; projectId: string | null; project: string | undefined; onSaved: (setup: Setup, name: string) => void }) {
  const [step, setStep] = useState<Step>("paste");
  const direction = useDirection(step, STEPS);
  const [pasted, setPasted] = useState("");
  const [draft, setDraft] = useState<ServerDraft>(EMPTY_DRAFT);
  const { busy, problem, setProblem, run } = useSaving();
  useAsItOpens(tray, () => {
    setStep(editing ? "fields" : "paste");
    setPasted("");
    setDraft(editing ? draftFrom(editing) : EMPTY_DRAFT);
    setProblem(undefined);
  });

  const change = (next: Partial<ServerDraft>) => setDraft((was) => ({ ...was, ...next }));
  const read = (text: string) => {
    const found = readServer(text);
    if (!found) return setProblem(/^\s*["{]/.test(text) ? "That isn't whole JSON yet, or has no server in it." : "Paste one command, one web address, or its JSON.");
    setProblem(undefined);
    setDraft(found);
    setStep("fields");
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const definition = definitionOf(draft);
    if ("missing" in definition) return setProblem(definition.missing);
    const saved = await run(async () => onSaved(await api.saveServer(projectId, draft.name, definition, editing?.name), draft.name));
    if (saved) tray.close();
  };
  const web = draft.kind === "web";

  return (
    <Tray tray={tray} title={editing ? `Change ${editing.name}` : "Add an MCP server"} step={step} direction={direction} width={460} {...(step === "fields" && !editing ? { onBack: () => setStep("paste") } : {})}>
      <div className="tray-pad">
        {step === "paste" ? (
          <form
            className="form"
            onSubmit={(event) => {
              event.preventDefault();
              read(pasted);
            }}
          >
            <label className="field">
              <span>Paste what its docs give you</span>
              <textarea
                className="mono"
                rows={4}
                data-autofocus
                value={pasted}
                spellCheck={false}
                onChange={(event) => setPasted(event.target.value)}
                onPaste={(event) => {
                  // Whole things are read at once; anything else stays in the box to finish.
                  const text = event.clipboardData.getData("text");
                  if (pasted || !readServer(text)) return;
                  event.preventDefault();
                  setPasted(text);
                  read(text);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.shiftKey || /^\s*["{]/.test(pasted)) return;
                  event.preventDefault();
                  read(pasted);
                }}
              />
            </label>
            <ul className="examples">
              {EXAMPLES.map(([what, example]) => (
                <li key={what}>
                  <span>{what}</span>
                  <code>{example}</code>
                </li>
              ))}
            </ul>
            <Problem>{problem}</Problem>
            <div className="tray-actions">
              <button
                type="button"
                className="button quiet"
                onClick={() => {
                  setProblem(undefined);
                  setDraft(EMPTY_DRAFT);
                  setStep("fields");
                }}
              >
                Fill it in myself
              </button>
              <button type="submit" className="button primary" disabled={!pasted.trim()}>
                Next
              </button>
            </div>
          </form>
        ) : (
          <form className="form" onSubmit={(event) => void save(event)} autoComplete="off">
            <Segmented segments={KINDS} value={draft.kind} onChange={(kind) => change({ kind, pairs: [] })} label="What it is" className="wide" />
            <label className="field">
              <span>{web ? "Address" : "Command"}</span>
              <input className="mono" value={draft.target} onChange={(event) => change({ target: event.target.value })} placeholder={web ? "https://mcp.example.com/mcp" : "npx -y @playwright/mcp@latest"} spellCheck={false} />
            </label>
            <label className="field">
              <span>Name</span>
              <input value={draft.name} onChange={(event) => change({ name: event.target.value })} placeholder="playwright" spellCheck={false} />
            </label>
            <Pairs pairs={draft.pairs} web={web} onChange={(pairs) => change({ pairs })} />
            <Unfold open={!web}>
              <label className="field">
                <span>Folder to run it in</span>
                <input className="mono" value={draft.cwd} onChange={(event) => change({ cwd: event.target.value })} placeholder="the project's own" spellCheck={false} />
              </label>
            </Unfold>
            <KeyNote>
              {project ? `Only for ${project}. ` : "For every project. "}
              It goes to your config file with its secrets, readable only by you.
            </KeyNote>
            <Problem>{problem}</Problem>
            <div className="tray-actions">
              <button type="submit" className="button primary" disabled={busy}>
                {busy ? "Saving…" : editing ? "Save changes" : "Add and connect"}
              </button>
            </div>
          </form>
        )}
      </div>
    </Tray>
  );
}
