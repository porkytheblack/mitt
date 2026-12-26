import type { ReactNode } from "react";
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

export const PanelEmpty = ({ children }: { children: ReactNode }) => <p className="panel-empty">{children}</p>;
