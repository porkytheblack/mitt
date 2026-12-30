"use client";

import type { Place, SettingsPlace } from "@/lib/routes";
import type { Setup } from "@/lib/setup";
import { MittMark } from "../mitt/Mitt";
import { Icon, Tile } from "../ui/Icon";
import { countOf, needsLook, SECTION, SECTION_GROUPS } from "./sections";

/** The settings' sections, in the sidebar's place. */
export function SettingsNav({ place, setup, hasProfiles, onGo, onBack }: { place: SettingsPlace; setup: Setup | undefined; /** Without any, there is nothing to say of them. */ hasProfiles: boolean; onGo: (place: Place) => void; onBack: () => void }) {
  return (
    <div className="set-nav">
      <div className="side-head">
        <button type="button" className="side-back" onClick={onBack} title="Back (esc)">
          <Icon name="back" />
          Settings
        </button>
        <MittMark />
      </div>
      <nav className="sessions" aria-label="Settings">
        {SECTION_GROUPS.map(([name, sections]) => (
          <div className="session-group" key={name}>
            <h2 className="group-label">{name}</h2>
            {sections.filter((section) => section !== "profiles" || hasProfiles).map((section) => {
              const { label, kind, icon } = SECTION[section];
              const count = countOf(section, setup);
              return (
                <button key={section} type="button" className="set-link" aria-current={section === place.section ? "page" : undefined} onClick={() => onGo({ ...place, section })}>
                  <Tile kind={kind} icon={icon} />
                  <span>{label}</span>
                  {needsLook(section, setup) ? <span className="dot" data-tone="sun" title="Something here needs you" /> : null}
                  {count ? <span className="set-count">{count}</span> : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );
}
