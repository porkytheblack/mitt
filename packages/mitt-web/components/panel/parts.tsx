import type { ReactNode } from "react";
import { pullWord, standingOf, type SessionRepository } from "@/lib/repositories";
import { Icon, type IconName } from "../ui/Icon";

// What the panel's apps are built from.

/** A line of a list: an icon, a few words, more under them. */
export function PanelRow({ icon, children, sub, title, end }: { icon: IconName; children: ReactNode; sub?: ReactNode; title?: string; end?: ReactNode }) {
  return (
    <li className="panel-row" title={title}>
      <Icon name={icon} />
      <span className="panel-text">
        {children}
        {sub ? <span className="panel-sub">{sub}</span> : null}
      </span>
      {end ? <span className="panel-end">{end}</span> : null}
    </li>
  );
}

/** Where the session's branch goes, and how much of it is there. */
export function RepositoryRow({ repository }: { repository: SessionRepository }) {
  const { id, where, commits, pushed, pull } = repository;
  const page = pull?.url ?? pushed?.url;
  return (
    <PanelRow
      icon="globe"
      sub={commits > 0 ? standingOf(repository) : `Mitt sends nothing to ${where} by itself`}
      end={
        page ? (
          <a className="panel-link" href={page} target="_blank" rel="noreferrer">
            {pull ? pullWord(pull) : "See it"}
          </a>
        ) : null
      }
    >
      {id} on {where}
    </PanelRow>
  );
}

export const PanelEmpty = ({ children }: { children: ReactNode }) => <p className="panel-empty">{children}</p>;
