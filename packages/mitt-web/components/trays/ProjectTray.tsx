"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import { homePath } from "@/lib/describe";
import { useWhileLooking } from "@/lib/looking";
import { useDirection } from "@/lib/motion";
import type { Repository } from "@/lib/repositories";
import { choiceOf, type ProjectChoice } from "@/lib/start";
import type { Project } from "@/lib/types";
import { Icon, NameTile } from "../ui/Icon";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";
import { Folders } from "./Folders";
import { Repositories, SignIn } from "./Repositories";

/** With more projects than this, a box to find one. */
const SEARCH_AFTER = 6;

const STEPS = ["projects", "sign-in", "repositories", "folders"] as const;
type Step = (typeof STEPS)[number];

const TITLES: Readonly<Record<Step, string>> = { projects: "Work in", "sign-in": "A repository on GitHub", repositories: "A repository on GitHub", folders: "Choose a folder" };

function Projects({
  projects,
  chosen,
  hasRepositories,
  onChoose,
  onStep,
}: {
  projects: ReadonlyArray<Project>;
  chosen: string | undefined;
  hasRepositories: boolean;
  onChoose: (choice: ProjectChoice) => void;
  onStep: (step: Step) => void;
}) {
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
      {projects.length === 0 ? <p className="tray-text">No projects yet. Choose one to begin.</p> : null}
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
      {hasRepositories ? (
        <button type="button" className="choice choice-more" onClick={() => onStep("repositories")}>
          <Icon name="globe" />
          <span className="choice-text">{TITLES.repositories}</span>
          <Icon name="forward" />
        </button>
      ) : null}
      <button type="button" className="choice choice-more" onClick={() => onStep("folders")}>
        <Icon name="folder" />
        <span className="choice-text">{projects.length ? "Another folder" : "A folder"}</span>
        <Icon name="forward" />
      </button>
    </>
  );
}

/** Where a new session works: one of the daemon's projects, a repository that a host has, or any folder. */
export function ProjectTray({
  tray,
  projects,
  chosen,
  hasRepositories,
  onChoose,
  onRepository,
}: {
  tray: TrayState;
  projects: ReadonlyArray<Project>;
  chosen: string | undefined;
  /** An older daemon knows of none. */
  hasRepositories: boolean;
  onChoose: (choice: ProjectChoice) => void;
  onRepository: (repository: Repository) => void;
}) {
  // Asked as the tray opens, so that it is mostly known by the time somebody wants a repository.
  const hosts = useWhileLooking(tray.open && hasRepositories, api.repositoryHosts);
  const host = hosts?.find(({ account }) => account) ?? hosts?.[0];
  const [asked, setStep] = useState<Step>("projects");
  const step = asked === "repositories" && host && !host.account ? "sign-in" : asked;
  const direction = useDirection(step, STEPS);
  const canGoBack = projects.length > 0 || hasRepositories;
  useAsItOpens(tray, () => setStep(canGoBack ? "projects" : "folders"));
  return (
    <Tray tray={tray} title={TITLES[step]} step={step} direction={direction} width={step === "repositories" ? 440 : 400} onBack={step !== "projects" && canGoBack ? () => setStep("projects") : undefined}>
      {step === "projects" ? (
        <Projects projects={projects} chosen={chosen} hasRepositories={hasRepositories} onChoose={onChoose} onStep={setStep} />
      ) : step === "sign-in" ? (
        <SignIn host={host!} />
      ) : step === "repositories" ? (
        <Repositories host={host} onChoose={onRepository} />
      ) : (
        <Folders onChoose={(root, name) => onChoose({ root, name })} />
      )}
    </Tray>
  );
}
