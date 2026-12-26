"use client";

import { useState, type CSSProperties } from "react";
import { homePath } from "@/lib/describe";
import { colourOf, lookOfKit, PLAIN_KIT, threadOf, useKits, type KitNeed, type KitView } from "@/lib/kits";
import type { Project } from "@/lib/types";
import { Mitt } from "../mitt/Mitt";
import { Folders } from "../trays/Folders";
import { Icon, Tile } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { Tray, useAsItOpens, useTray } from "../ui/Tray";
import { Behind, brings, listed, Problem, useSaving } from "./parts";

/** What each group of tools is called on the page, for the ones a kit leaves out. */
const TOOLS: Readonly<Record<string, string>> = {
  shell: "the shell",
  checks: "the project's checks",
  lsp: "language servers",
  web: "the web",
  browser: "the browser",
  vision: "looking at pictures",
  explorer: "the explorer",
};

/** "Brings 3 skills. Does without the shell." */
function sumUp({ has, off }: KitView): string {
  const what = brings(has);
  return [what ? `Brings ${what}.` : "", off.length ? `Does without ${listed(off.map((group) => TOOLS[group] ?? group))}.` : `Uses every tool Mitt has: ${listed(Object.values(TOOLS))}.`].filter(Boolean).join(" ");
}

function Need({ need: { command, for: use, optional, found, install } }: { need: KitNeed }) {
  return (
    <li className="kit-need" data-found={found ? "" : undefined} data-optional={optional ? "" : undefined}>
      <Icon name={found ? "check" : optional ? "plus" : "close"} />
      <span>
        <code>{command}</code> <span className="set-note">{found ? use : `${use}. ${optional ? "Optional, and not here" : "Not found on this computer"}.`}</span>{" "}
        {!found && install ? (
          <a className="link" href={install} target="_blank" rel="noreferrer">
            Get it
          </a>
        ) : null}
      </span>
    </li>
  );
}

/** A kit as a card, with the glove in it. */
function KitCard({ kit, used, onUse, onRemove }: { kit: KitView; used: boolean; onUse: () => Promise<void>; onRemove: () => Promise<void> }) {
  const { busy, problem, run } = useSaving();
  const [near, setNear] = useState(false);
  const { title, description, origin, path, needs } = kit;
  const thread = threadOf(kit);
  return (
    <li className="kit" data-used={used ? "" : undefined} style={{ "--kit": colourOf(kit) ?? "var(--sun)" } as CSSProperties} onPointerEnter={() => setNear(true)} onPointerLeave={() => setNear(false)}>
      <div className="kit-shelf" aria-hidden>
        <Tile {...lookOfKit(kit)} size="large" />
        <Mitt mood={kit.problem ? "sleep" : near ? "hello" : used ? "idle" : "watch"} scale={2} {...(thread ? { thread } : {})} />
      </div>
      <div className="kit-text">
        <h3 title={homePath(path)}>{title}</h3>
        <p>{description}</p>
        <p className="set-note">{sumUp(kit)}</p>
        {needs.length ? (
          <ul className="kit-needs" aria-label="What it needs on this computer">
            {needs.map((need) => (
              <Need key={need.command} need={need} />
            ))}
          </ul>
        ) : null}
        <Problem>{kit.problem ?? problem}</Problem>
      </div>
      <div className="kit-foot">
        {used ? (
          <span className="pill" data-tone="ok">
            <Icon name="check" />
            In use
          </span>
        ) : (
          <button type="button" className="button small" disabled={busy || kit.problem !== undefined} onClick={() => void run(onUse)}>
            Use it
          </button>
        )}
        <span className="spacer" />
        {origin === "user" ? <Menu label={`More for ${title}`} items={[{ label: "Remove it", icon: "trash", danger: true, run: () => void run(onRemove) }]} /> : null}
      </div>
    </li>
  );
}

/** The last card: a kit of the person's own, which Mitt writes. */
function MakeCard({ onMake }: { onMake: () => void }) {
  const [near, setNear] = useState(false);
  return (
    <li className="kit kit-own" onPointerEnter={() => setNear(true)} onPointerLeave={() => setNear(false)}>
      <div className="kit-shelf" aria-hidden>
        <Tile kind="agent" icon="spark" size="large" />
        <Mitt mood={near ? "edit" : "think"} scale={2} />
      </div>
      <div className="kit-text">
        <h3>One of your own</h3>
        <p>Say what Mitt should be good at, and it writes the kit: how to go about the work, and the skills and commands for it.</p>
        <p className="set-note">You add it here once it is written.</p>
      </div>
      <div className="kit-foot">
        <button type="button" className="button small" onClick={onMake}>
          Make a kit
        </button>
      </div>
    </li>
  );
}

const HOW: Readonly<Record<string, string>> = {
  here: "Chosen for this project.",
  "mitt.json": "Named in the project's mitt.json.",
  config: "Your choice for every project.",
  default: "What Mitt is when you haven't chosen.",
};

/** What Mitt is set up for, everywhere or in one project, and every kit there is. */
export function KitsSection({ projectId, project, onChanged, onMake }: { projectId: string | null; project: Project | undefined; /** Its skills, commands and servers come and go with a kit. */ onChanged: () => void; onMake: () => void }) {
  const kits = useKits(projectId);
  const tray = useTray("add-kit");
  const { busy, problem, run } = useSaving();
  const adding = useSaving();
  useAsItOpens(tray, () => adding.setProblem(undefined));
  const { list } = kits;
  if (!list) return kits.error ? <Behind error={kits.error} /> : null;
  const current = kits.current?.title ?? list.current;
  const use = async (kit: string | null) => {
    await kits.use(kit);
    onChanged();
  };
  return (
    <section className="set-group">
      <header className="set-head">
        <div>
          <h2 className="set-title">{projectId ? `${current} in ${project?.name ?? "this project"}` : `${current}, unless a project says otherwise`}</h2>
          <p className="set-about">
            {HOW[list.set]}{" "}
            {(projectId ? list.set === "here" : list.set === "config" && list.current !== PLAIN_KIT) ? (
              <button type="button" className="link" disabled={busy} onClick={() => void run(() => use(null))}>
                {projectId ? "Use your default instead" : "Go back to coding"}
              </button>
            ) : null}
          </p>
        </div>
        <button type="button" className="button small primary" data-tray="add-kit" onClick={(event) => tray.show(event.currentTarget)}>
          <Icon name="plus" />
          Add a kit
        </button>
      </header>
      <Problem>{problem ?? list.problem}</Problem>
      <ul className="kits">
        {list.kits.map((kit) => (
          <KitCard key={kit.id} kit={kit} used={kit.id === list.current} onUse={() => use(kit.id)} onRemove={() => kits.remove(kit.id).then(onChanged)} />
        ))}
        <MakeCard onMake={onMake} />
      </ul>
      <p className="set-lead kits-note">
        A session keeps the kit it began with. A kit is a folder: <code>kit.json</code> says what it is for, <code>ROLE.md</code> how to go about it, and its skills, commands, agents and servers are there only while it is in use.
      </p>
      <Tray tray={tray} title="Choose the kit's folder" width={420}>
        <Folders
          busy={adding.busy}
          onChoose={(path) =>
            void adding.run(() => kits.add(path)).then((added) => {
              if (added) tray.close();
            })
          }
        />
        <Problem>{adding.problem}</Problem>
      </Tray>
    </section>
  );
}
