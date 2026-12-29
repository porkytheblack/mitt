"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import { homePath } from "@/lib/describe";
import { useWhileLooking } from "@/lib/looking";
import { useDirection } from "@/lib/motion";
import type { Repository } from "@/lib/repositories";
import { choiceOf, listedFor, NEW_FOLDER, type ProjectChoice, type Start } from "@/lib/start";
import { Icon, NameTile, Tile } from "../ui/Icon";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";
import { Folders } from "./Folders";
import { Repositories, SignIn } from "./Repositories";

/** With more projects than this, a box to find one. */
const SEARCH_AFTER = 6;

const STEPS = ["projects", "sign-in", "repositories", "folders"] as const;
type Step = (typeof STEPS)[number];

const TITLES: Readonly<Record<Step, string>> = { projects: "Work in", "sign-in": "A repository on GitHub", repositories: "A repository on GitHub", folders: "Choose a folder" };

function Projects({
  start: { projects, choice, inNewFolder },
  hasRepositories,
  onChoose,
  onStep,
}: {
  start: Start;
  hasRepositories: boolean;
  onChoose: (choice: ProjectChoice | typeof NEW_FOLDER) => void;
  onStep: (step: Step) => void;
}) {
  const [query, setQuery] = useState("");
  const chosen = choice?.root;
  const shown = useMemo(() => listedFor(projects, query, chosen), [projects, query, chosen]);
  return (
    <>
      {projects.length > SEARCH_AFTER ? (
        <label className="tray-search">
          <Icon name="search" />
          <input data-autofocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a project" aria-label="Find a project" spellCheck={false} />
        </label>
      ) : null}
      <ul>
        {query ? null : (
          <li>
            <button type="button" className="choice" aria-current={inNewFolder ? "true" : undefined} onClick={() => onChoose(NEW_FOLDER)}>
              <Tile kind="quiet" icon="plus" />
              <span className="choice-text">
                <span className="choice-name">A new folder</span>
                <span className="choice-about">Made for this session, and called after it</span>
              </span>
              {inNewFolder ? (
                <span className="choice-mark">
                  <Icon name="check" />
                </span>
              ) : null}
            </button>
          </li>
        )}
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
      {query && shown.length === 0 ? <p className="tray-text">No project matches “{query}”.</p> : null}
      {hasRepositories ? (
        <button type="button" className="choice choice-more" onClick={() => onStep("repositories")}>
          <Icon name="globe" />
          <span className="choice-text">{TITLES.repositories}</span>
          <Icon name="forward" />
        </button>
      ) : null}
      <button type="button" className="choice choice-more" onClick={() => onStep("folders")}>
        <Icon name="folder" />
        <span className="choice-text">{shown.length ? "Another folder" : "A folder of yours"}</span>
        <Icon name="forward" />
      </button>
    </>
  );
}

/** Where a new session works: a folder made for it, one of the daemon's projects, a repository that a host has, or any folder. */
export function ProjectTray({
  tray,
  start,
  hasRepositories,
  onChoose,
  onRepository,
}: {
  tray: TrayState;
  start: Start;
  /** An older daemon knows of none. */
  hasRepositories: boolean;
  onChoose: (choice: ProjectChoice | typeof NEW_FOLDER) => void;
  onRepository: (repository: Repository) => void;
}) {
  // Asked as the tray opens, so that it is mostly known by the time somebody wants a repository.
  const hosts = useWhileLooking(tray.open && hasRepositories, api.repositoryHosts);
  const host = hosts?.find(({ account }) => account) ?? hosts?.[0];
  const [asked, setStep] = useState<Step>("projects");
  const step = asked === "repositories" && host && !host.account ? "sign-in" : asked;
  const direction = useDirection(step, STEPS);
  useAsItOpens(tray, () => setStep("projects"));
  return (
    <Tray tray={tray} title={TITLES[step]} step={step} direction={direction} width={step === "repositories" ? 440 : 400} onBack={step !== "projects" ? () => setStep("projects") : undefined}>
      {step === "projects" ? (
        <Projects start={start} hasRepositories={hasRepositories} onChoose={onChoose} onStep={setStep} />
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
