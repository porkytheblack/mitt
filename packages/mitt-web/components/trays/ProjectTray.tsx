"use client";

import { useMemo, useState } from "react";
import { homePath } from "@/lib/describe";
import { useDirection } from "@/lib/motion";
import { choiceOf, type ProjectChoice } from "@/lib/start";
import type { Project } from "@/lib/types";
import { Icon, NameTile } from "../ui/Icon";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";
import { Folders } from "./Folders";

/** With more projects than this, a box to find one. */
const SEARCH_AFTER = 6;

const STEPS = ["projects", "folders"] as const;
type Step = (typeof STEPS)[number];

function Projects({ projects, chosen, onChoose, onBrowse }: { projects: ReadonlyArray<Project>; chosen: string | undefined; onChoose: (choice: ProjectChoice) => void; onBrowse: () => void }) {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return projects.filter((project) => words.every((word) => project.root.toLowerCase().includes(word)));
  }, [projects, query]);
  return (
    <>
      {projects.length > SEARCH_AFTER ? (
        <label className="tray-search">
          <Icon name="search" />
          <input data-autofocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a project" aria-label="Find a project" spellCheck={false} />
        </label>
      ) : null}
      {projects.length === 0 ? <p className="tray-text">No projects yet. Choose the folder of one to begin.</p> : null}
      <ul>
        {shown.map((project) => (
          <li key={project.id}>
            <button type="button" className="choice" aria-current={project.root === chosen ? "true" : undefined} onClick={() => onChoose(choiceOf(project))}>
              <NameTile name={project.name} />
              <span className="choice-text">
                <span className="choice-name">{project.name}</span>
                <span className="choice-about">{homePath(project.root)}</span>
              </span>
              {project.root === chosen ? (
                <span className="choice-mark">
                  <Icon name="check" />
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
      {projects.length && shown.length === 0 ? <p className="tray-text">No project matches “{query}”.</p> : null}
      <button type="button" className="choice choice-more" onClick={onBrowse}>
        <Icon name="folder" />
        <span className="choice-text">Another folder</span>
        <Icon name="forward" />
      </button>
    </>
  );
}

/** Where a new session works: one of the daemon's projects, or any folder. */
export function ProjectTray({ tray, projects, chosen, onChoose }: { tray: TrayState; projects: ReadonlyArray<Project>; chosen: string | undefined; onChoose: (choice: ProjectChoice) => void }) {
  const [step, setStep] = useState<Step>("projects");
  const direction = useDirection(step, STEPS);
  useAsItOpens(tray, () => setStep(projects.length ? "projects" : "folders"));
  return (
    <Tray
      tray={tray}
      title={step === "projects" ? "Work in" : "Choose a folder"}
      step={step}
      direction={direction}
      width={400}
      {...(step === "folders" && projects.length ? { onBack: () => setStep("projects") } : {})}
    >
      {step === "projects" ? <Projects projects={projects} chosen={chosen} onChoose={onChoose} onBrowse={() => setStep("folders")} /> : <Folders onChoose={(root, name) => onChoose({ root, name })} />}
    </Tray>
  );
}
