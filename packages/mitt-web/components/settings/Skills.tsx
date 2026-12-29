"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useUpdates, type Updates } from "@/lib/additions";
import { api } from "@/lib/api";
import { homePath } from "@/lib/describe";
import { useKits } from "@/lib/kits";
import type { AgentView, CommandView, Placed, Setup, SetupState, SkillView, WrittenKind } from "@/lib/setup";
import type { Project } from "@/lib/types";
import { emptyWritten, missingFrom, writtenFile, type WrittenDraft } from "@/lib/written";
import { Segmented } from "../motion";
import { Icon, Tile, type IconName, type TileKind } from "../ui/Icon";
import { Switch } from "../ui/Switch";
import { Tray, useAsItOpens, useTray, type TrayState } from "../ui/Tray";
import { From, LookForUpdates, UpdatePill, UpdateTray } from "./additions";
import { AddSkillsTray } from "./AddSkills";
import { Group, Nothing, Problem, useSaving } from "./parts";

interface KindInfo {
  readonly one: string;
  readonly many: string;
  readonly tile: TileKind;
  readonly icon: IconName;
  /** Before its name: how it is called. */
  readonly sign: "/" | "@";
  readonly about: string;
  readonly when: string;
  readonly example: Omit<WrittenDraft, "kind">;
}

const KINDS: Readonly<Record<WrittenKind, KindInfo>> = {
  skill: {
    one: "skill",
    many: "Skills",
    tile: "read",
    icon: "book",
    sign: "/",
    about: "Know-how Mitt reaches for by itself when the work calls for it, or when you type its name.",
    when: "When to use it",
    example: { name: "release-notes", description: "Writing release notes from the commits since the last tag", body: "1. List the commits since the last tag.\n2. Group them by what people will notice.\n3. Write one line for each, in plain words." },
  },
  command: {
    one: "command",
    many: "Commands",
    tile: "shell",
    icon: "slash",
    sign: "/",
    about: "A message you send often, kept under a short name.",
    when: "What it does",
    example: { name: "tidy", description: "Tidy the files changed in this branch", body: "Look at what this branch changes and tidy it: names, dead code, comments. $ARGUMENTS" },
  },
  agent: {
    one: "agent",
    many: "Agents",
    tile: "agent",
    icon: "subagent",
    sign: "@",
    about: "Helpers Mitt hands a piece of the work to, each with its own instructions.",
    when: "When to use it",
    example: { name: "reviewer", description: "Reading a change for mistakes before it is committed", body: "Read the change as someone who will have to maintain it. Report what is wrong, worst first." },
  },
};
const ORDER = ["skill", "command", "agent"] as const;

const DESCRIPTIONS = 160;

function WrittenRow({ item, kind, projectId, updates, onOpen, onUpdate, onChanged }: { item: Placed; kind: WrittenKind; projectId: string | null; updates: Updates; onOpen: (from: HTMLElement) => void; onUpdate: (from: HTMLElement) => void; onChanged: (setup: Setup) => void }) {
  const { sign, tile, icon } = KINDS[kind];
  const { problem, run } = useSaving();
  const hint = (item as SkillView).argumentHint;
  return (
    <li className="thing" data-off={item.on && !item.shadowed ? undefined : ""}>
      <div className="thing-line">
        <button type="button" className="thing-main" onClick={(event) => onOpen(event.currentTarget)}>
          <Tile kind={tile} icon={icon} />
          <span className="set-text">
            <span className="set-label">
              <span className="thing-name">
                {sign}
                {item.name}
              </span>
              {hint ? <span className="set-hint">{hint}</span> : null}
              {item.plugin ? <span className="pill">{item.plugin}</span> : (item as AgentView).builtIn ? <span className="pill">built in</span> : null}
              {item.shadowed ? <span className="pill" title="Another of the same name is used instead">hidden by another</span> : null}
            </span>
            <span className="set-note">{item.description.length > DESCRIPTIONS ? `${item.description.slice(0, DESCRIPTIONS)}…` : item.description || "No description"}</span>
          </span>
        </button>
        <UpdatePill item={item} updates={updates} onOpen={onUpdate} />
        <Switch on={item.on} label={`${item.on ? "Switch off" : "Switch on"} ${item.name}${projectId ? " in this project" : ""}`} onChange={(on) => void run(async () => onChanged(await api.toggle(projectId, item.id, on)))} />
      </div>
      <Problem>{problem}</Problem>
    </li>
  );
}

/** A skill, command or agent as it is written, to read or change. */
function ReadTray({ tray, item, kind, projectId, kitTitle, onChanged }: { tray: TrayState; item: Placed | undefined; kind: WrittenKind; projectId: string | null; kitTitle: (id: string) => string; onChanged: (setup: Setup) => void }) {
  const [text, setText] = useState<string>();
  const [kept, setKept] = useState<string>();
  const [moved, setMoved] = useState(false);
  const { busy, problem, setProblem, run } = useSaving();
  useEffect(() => {
    if (!tray.open || !item) return;
    let live = true;
    setText(undefined);
    setMoved(false);
    setProblem(undefined);
    api.readWritten(projectId, item.id).then(
      (written) => {
        if (!live) return;
        setText(written.text);
        setKept(written.text);
      },
      (cause: unknown) => live && setProblem(cause instanceof Error ? cause.message : String(cause)),
    );
    return () => {
      live = false;
    };
  }, [tray.open, item, projectId, setProblem]);
  if (!item) return null;
  const { builtIn } = item as AgentView;
  // `plugin:name` is how it is called; its file has the plain name.
  const plain = item.name.slice(item.name.lastIndexOf(":") + 1);
  const save = async () => {
    if (text === undefined) return;
    if (await run(async () => onChanged(await api.saveWritten(projectId, { kind, name: plain, text, replace: item.id })))) tray.close();
  };
  const remove = async () => {
    if (await run(async () => onChanged((await api.removeWritten(projectId, item.id)).setup))) tray.close();
  };
  return (
    <Tray tray={tray} title={`${KINDS[kind].sign}${item.name}`} width={620}>
      <div className="tray-pad form">
        {text === undefined && !problem ? <p className="form-note">Reading it…</p> : null}
        {text === undefined ? null : <textarea className="mono written" value={text} readOnly={!item.editable} onChange={(event) => setText(event.target.value)} spellCheck={false} aria-label={`The text of ${item.name}`} />}
        <p className="form-note">
          {builtIn ? null : <code>{homePath(item.path)}</code>}
          {item.source ? (
            <>
              . From <From source={item.source} />.
            </>
          ) : null}
          {item.editable
            ? null
            : builtIn
              ? "It comes with Mitt. You can switch it off, not change it."
              : item.plugin
                ? ` It comes with the plugin ${item.plugin}, so it can't be changed here.`
                : item.kit
                  ? ` It comes with the ${kitTitle(item.kit)} kit, so it can't be changed here.`
                  : " Change it in the project itself."}
        </p>
        <Problem>{problem}</Problem>
        {item.editable && text !== undefined ? (
          <div className="tray-actions">
            <button type="button" className="button quiet danger" disabled={busy} onClick={() => (moved ? void remove() : setMoved(true))} title="It is moved to a folder of removed things, not deleted">
              {moved ? "Remove it?" : "Remove"}
            </button>
            <span className="spacer" />
            <button type="button" className="button primary" disabled={busy || text === kept} onClick={() => void save()}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        ) : null}
      </div>
    </Tray>
  );
}

const KIND_SEGMENTS = ORDER.map((value) => ({ value, label: KINDS[value].one[0]!.toUpperCase() + KINDS[value].one.slice(1) }));

/** A new one, filled in as a form. */
function WriteTray({ tray, kind: asked, projectId, project, onSaved }: { tray: TrayState; kind: WrittenKind; projectId: string | null; project: string | undefined; onSaved: (setup: Setup, kind: WrittenKind) => void }) {
  const [draft, setDraft] = useState<WrittenDraft>(emptyWritten(asked));
  const { busy, problem, setProblem, run } = useSaving();
  useAsItOpens(tray, () => {
    setDraft(emptyWritten(asked));
    setProblem(undefined);
  });
  const change = (next: Partial<WrittenDraft>) => setDraft((was) => ({ ...was, ...next }));
  const { when, example, one } = KINDS[draft.kind];
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const missing = missingFrom(draft);
    if (missing) return setProblem(missing);
    if (await run(async () => onSaved(await api.saveWritten(projectId, { kind: draft.kind, name: draft.name, text: writtenFile(draft) }), draft.kind))) tray.close();
  };
  return (
    <Tray tray={tray} title={`Write a ${one === "agent" ? "new" : ""} ${one}`.replace(/\s+/g, " ").replace("a new agent", "an agent")} width={520}>
      <form className="tray-pad form" onSubmit={(event) => void save(event)}>
        <Segmented segments={KIND_SEGMENTS} value={draft.kind} onChange={(kind) => change({ kind })} label="What to write" className="wide" />
        <label className="field">
          <span>Name</span>
          <input data-autofocus value={draft.name} onChange={(event) => change({ name: event.target.value })} placeholder={example.name} spellCheck={false} />
        </label>
        <label className="field">
          <span>{when}</span>
          <input value={draft.description} onChange={(event) => change({ description: event.target.value })} placeholder={example.description} />
        </label>
        <label className="field">
          <span>What to do</span>
          <textarea rows={7} value={draft.body} onChange={(event) => change({ body: event.target.value })} placeholder={example.body} />
        </label>
        <p className="form-note">{project ? `Kept in ${project}, in its .mitt folder, so whoever works on it has it too.` : "Kept with your own settings, for every project."}</p>
        <Problem>{problem}</Problem>
        <div className="tray-actions">
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? "Saving…" : `Save the ${one}`}
          </button>
        </div>
      </form>
    </Tray>
  );
}

/** What Mitt knows how to do: the person's skills, commands and agents, and the project's. */
export function SkillsSection({ state, projectId, project }: { state: SetupState; projectId: string | null; project: Project | undefined }) {
  const { setup, put } = state;
  const [kind, setKind] = useState<WrittenKind>("skill");
  const [query, setQuery] = useState("");
  const [reading, setReading] = useState<Placed>();
  const readTray = useTray("read-written");
  const writeTray = useTray("write");
  const addTray = useTray("add-skill");
  const updateTray = useTray("update-skill");
  const [updating, setUpdating] = useState<Placed>();
  const updates = useUpdates(projectId);
  const { titleOf } = useKits(projectId);
  const all: Readonly<Record<WrittenKind, ReadonlyArray<SkillView | CommandView | AgentView>>> = useMemo(() => ({ skill: setup?.skills ?? [], command: setup?.commands ?? [], agent: setup?.agents ?? [] }), [setup]);
  const tabs = useMemo(
    () =>
      ORDER.map((value) => ({
        value,
        label: (
          <>
            {KINDS[value].many}
            <span className="tab-count">{all[value].length}</span>
          </>
        ),
      })),
    [all],
  );
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = all[kind].filter((item) => words.every((word) => `${item.name} ${item.description} ${item.plugin ?? ""}`.toLowerCase().includes(word)));
  const { many, about, one } = KINDS[kind];
  const open = (item: Placed, from: HTMLElement) => {
    setReading(item);
    readTray.show(from);
  };
  const update = (item: Placed, from: HTMLElement) => {
    setUpdating(item);
    updateTray.show(from);
  };
  const listOf = (items: ReadonlyArray<Placed>) => (
    <ul>
      {items.map((item) => (
        <WrittenRow key={item.id} item={item} kind={kind} projectId={projectId} updates={updates} onOpen={(from) => open(item, from)} onUpdate={(from) => update(item, from)} onChanged={put} />
      ))}
    </ul>
  );
  const own = shown.filter((item) => item.origin === "project" && !item.kit);
  const ofKit = shown.filter((item) => item.kit);
  const yours = shown.filter((item) => item.origin === "user" && !item.kit);
  const write = (
    <button type="button" className="button small primary" data-tray="write" onClick={(event) => writeTray.show(event.currentTarget)}>
      <Icon name="plus" />
      Write {one === "agent" ? "an" : "a"} {one}
    </button>
  );
  const add = (
    <button type="button" className="button small" data-tray="add-skill" onClick={(event) => addTray.show(event.currentTarget)}>
      <Icon name="download" />
      Add a skill
    </button>
  );
  const actions =
    kind === "skill" ? (
      <span className="updates">
        {add}
        {write}
      </span>
    ) : (
      write
    );
  return (
    <>
      <div className="set-tabs">
        <Segmented tabs segments={tabs} value={kind} onChange={setKind} label="Which kind" />
        {all[kind].length > 8 ? (
          <label className="tray-search">
            <Icon name="search" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Find ${one === "agent" ? "an" : "a"} ${one}`} aria-label={`Find ${one}s`} spellCheck={false} />
          </label>
        ) : null}
        <span className="spacer" />
        {all[kind].length ? actions : null}
      </div>
      <div className="lead-line">
        <p className="set-lead">{about}</p>
        {all[kind].some((item) => item.source) ? <LookForUpdates updates={updates} /> : null}
      </div>
      {all[kind].length === 0 ? (
        <Group>
          <Nothing mood="read" title={`No ${many.toLowerCase()} yet`} action={actions}>
            {about}
          </Nothing>
        </Group>
      ) : shown.length === 0 ? (
        <p className="set-empty">Nothing matches “{query}”.</p>
      ) : (
        <>
          {own.length ? <Group title={`${project?.name ?? "This project"}'s own`}>{listOf(own)}</Group> : null}
          {yours.length ? <Group {...(projectId || ofKit.length ? { title: "Yours", about: projectId ? "Switching one off here leaves it on in your other projects." : undefined } : {})}>{listOf(yours)}</Group> : null}
          {ofKit.length ? (
            <Group title={`From the ${titleOf(ofKit[0]!.kit!)} kit`} about="Here while the kit is in use.">
              {listOf(ofKit)}
            </Group>
          ) : null}
        </>
      )}
      <ReadTray tray={readTray} item={reading} kind={kind} projectId={projectId} kitTitle={titleOf} onChanged={put} />
      <AddSkillsTray
        tray={addTray}
        projectId={projectId}
        project={projectId ? project?.name : undefined}
        onAdded={(next) => {
          put(next);
          setQuery("");
        }}
      />
      <UpdateTray
        tray={updateTray}
        item={updating}
        projectId={projectId}
        onTaken={(next, id) => {
          put(next);
          updates.taken(id);
        }}
      />
      <WriteTray
        tray={writeTray}
        kind={kind}
        projectId={projectId}
        project={projectId ? project?.name : undefined}
        onSaved={(next, saved) => {
          put(next);
          setKind(saved);
          setQuery("");
        }}
      />
    </>
  );
}
