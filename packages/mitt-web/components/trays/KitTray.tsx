"use client";

import type { KitChoice } from "@/lib/choices";
import { lookOfKit, missingFrom, type KitView } from "@/lib/kits";
import { Problem, useSaving } from "../settings/parts";
import { Icon, Tile } from "../ui/Icon";
import { Tray, type TrayState } from "../ui/Tray";

/** What choosing one is for. */
const reachText = (reach: KitChoice["reach"], project: string | undefined): string => {
  if (reach === "session") return "For this session, from your next message on.";
  if (reach === "next") return "Only for the session you are about to start.";
  return `For new sessions in ${project ?? "this project"}. A session keeps the kit it began with.`;
};

/** What Mitt is set up for: here it is one press; the settings say what each kit brings. */
export function KitTray({ tray, choice: { kits, kit: worn, reach, problem: unmet, wear }, project, onManage }: { tray: TrayState; choice: KitChoice; /** Where new sessions start. */ project: string | undefined; onManage: () => void }) {
  const { busy, problem, run } = useSaving();
  const choose = async (kit: KitView) => {
    if (kit.id === worn?.id || (await run(() => wear(kit)))) tray.close();
  };
  return (
    <Tray tray={tray} title="Choose a kit" width={420}>
      <p className="tray-text">A kit sets Mitt up for one kind of work: how it goes about it, and the skills and tools for it.</p>
      <ul>
        {kits.map((kit) => {
          const missing = missingFrom(kit);
          return (
            <li key={kit.id}>
              <button type="button" className="choice" aria-current={kit.id === worn?.id ? "true" : undefined} disabled={busy || kit.problem !== undefined} onClick={() => void choose(kit)}>
                <Tile {...lookOfKit(kit)} size="large" />
                <span className="choice-text">
                  <span className="choice-name">{kit.title}</span>
                  <span className="choice-about">{kit.problem ?? (missing.length ? `Needs ${missing.map((need) => need.command).join(" and ")}, not found on this computer.` : kit.description)}</span>
                </span>
                {kit.id === worn?.id ? (
                  <span className="choice-mark">
                    <Icon name="check" />
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      <Problem>{problem ?? unmet}</Problem>
      <button type="button" className="choice choice-more" onClick={onManage}>
        <Icon name="sliders" />
        <span className="choice-text">What each kit brings</span>
        <Icon name="forward" />
      </button>
      <p className="tray-text tray-note">{reachText(reach, project)}</p>
    </Tray>
  );
}
