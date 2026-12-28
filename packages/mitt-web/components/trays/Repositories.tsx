"use client";

import { useState } from "react";
import { useRepositories, type Repository, type RepositoryHost } from "@/lib/repositories";
import { shortName } from "@/lib/start";
import { ago, useNow } from "@/lib/time";
import { Problem } from "../settings/parts";
import { Icon, NameTile } from "../ui/Icon";
import { RunThis } from "../ui/RunThis";

/** Nobody is signed in at the host yet: what to run for that. */
export function SignIn({ host: { title, whyNot, command } }: { host: RepositoryHost }) {
  return (
    <div className="tray-pad sign-in">
      <p>{whyNot}</p>
      {command ? (
        <>
          <p>To change that, run this in a terminal and come back. Your repositories on {title} are here then.</p>
          <RunThis command={command} />
        </>
      ) : null}
    </div>
  );
}

function RepositoryRow({ repository, now, onChoose }: { repository: Repository; now: number; onChoose: () => void }) {
  const { id, description, isPrivate, isReadOnly, pushedAt, root } = repository;
  return (
    <li>
      <button type="button" className="choice" onClick={onChoose} title={description}>
        <NameTile name={shortName(id)} />
        <span className="choice-text">
          <span className="choice-name">
            {id}
            {isPrivate ? <span className="tag">private</span> : null}
            {isReadOnly ? <span className="tag">read only</span> : null}
          </span>
          <span className="choice-about">{description || (pushedAt ? `Last pushed ${ago(pushedAt, now)}` : "No description")}</span>
        </span>
        {root ? <span className="pill">on this computer</span> : null}
      </button>
    </li>
  );
}

/** The person's repositories at a host such as GitHub: the latest first, or what fits what they write. `host` is undefined until it is known who is signed in. */
export function Repositories({ host, onChoose }: { host: RepositoryHost | undefined; onChoose: (repository: Repository) => void }) {
  const [text, setText] = useState("");
  const { repositories, isLooking, problem } = useRepositories(host?.name, text.trim());
  const now = useNow(60_000);
  return (
    <>
      <label className="tray-search">
        <Icon name="search" />
        <input
          data-autofocus
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Find a repository, or paste its address"
          aria-label="Find a repository"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
        />
      </label>
      {repositories?.length ? (
        <ul className="repository-list">
          {repositories.map((repository) => (
            <RepositoryRow key={repository.id} repository={repository} now={now} onChoose={() => onChoose(repository)} />
          ))}
        </ul>
      ) : null}
      {problem ? (
        <Problem>{problem}</Problem>
      ) : isLooking ? (
        <p className="tray-text" role="status">
          {repositories?.length ? "Looking for more…" : "Looking through your repositories…"}
        </p>
      ) : repositories?.length ? null : (
        <p className="tray-text">{text ? `Nothing of yours matches “${text.trim()}”. Someone else's is found by its whole name, such as acme/shop, or its address.` : "You have no repositories there yet."}</p>
      )}
    </>
  );
}
