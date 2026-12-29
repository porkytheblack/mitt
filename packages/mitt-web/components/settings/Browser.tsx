"use client";

import type { ConfigView } from "@/lib/types";
import { Unfold } from "../motion";
import { Switch } from "../ui/Switch";
import { Group, Hosts, Line, minutes, Pick, Problem, useConfigChange } from "./parts";
import { WebServices } from "./WebServices";

const IDLE = [5, 15, 30, 60, 120];

interface GroupProps<Part> {
  readonly value: Part;
  readonly onConfig: (config: ConfigView) => void;
}

function BrowserGroup({ value: browser, onConfig }: GroupProps<NonNullable<ConfigView["browser"]>>) {
  const { problem, save } = useConfigChange(onConfig);
  return (
    <Group title="Browser" about="A browser of its own, away from yours: its own profile, one for each session.">
      <Line label="Let Mitt drive a browser" about="To look at what it builds, and to work through pages you ask about.">
        <Switch on={browser.on} label="Let Mitt drive a browser" onChange={(on) => void save({ browser: { on } })} />
      </Line>
      <Unfold open={browser.on}>
        <Line label="Show its window" about="Otherwise it works out of sight, and you see it in the pictures it takes.">
          <Switch on={!browser.headless} label="Show its window" onChange={(shown) => void save({ browser: { headless: !shown } })} />
        </Line>
        <Pick label="Close it after" about="Without a turn in its session." value={browser.idleMinutes} choices={IDLE} say={minutes} onPick={(idleMinutes) => void save({ browser: { idleMinutes } })} />
        <Line label="Which browser" about={browser.executable ? "The one you chose." : browser.found ? "The first one found on this computer." : "None was found on this computer."} stacked>
          <form
            className="add-line"
            key={browser.executable ?? browser.found}
            onSubmit={(event) => {
              event.preventDefault();
              const path = String(new FormData(event.currentTarget).get("executable") ?? "").trim();
              void save({ browser: { executable: path && path !== browser.found ? path : null } });
            }}
          >
            <input className="mono" name="executable" defaultValue={browser.executable ?? ""} placeholder={browser.found ?? "/path/to/chrome"} aria-label="The browser's program" spellCheck={false} />
            <button type="submit" className="button small">
              Use it
            </button>
          </form>
        </Line>
      </Unfold>
      <Problem>{problem}</Problem>
    </Group>
  );
}

function ReadingGroup({ value: { hosts }, onConfig }: GroupProps<NonNullable<ConfigView["web"]>>) {
  const { problem, save } = useConfigChange(onConfig);
  return (
    <Group title="Reading the web" about="Sites Mitt may read without asking. It asks before any other.">
      <div className="set-pad">
        <Hosts
          hosts={hosts}
          label="A site Mitt may read without asking"
          placeholder="docs.python.org or *.mozilla.org"
          takingOff={(name) => `Ask before reading ${name}`}
          onChange={(next) => save({ web: { hosts: next } })}
        />
      </div>
      <Problem>{problem}</Problem>
    </Group>
  );
}

const OLDER = "This daemon is from before these settings. Restart it to have them: mitt daemon stop, then mitt daemon start.";

/** The browser the agent drives, what of the web it reads, and who it asks about the rest. */
export function BrowserSection({ config: { browser, web }, onConfig }: { config: ConfigView; onConfig: (config: ConfigView) => void }) {
  if (!browser || !web) return <p className="set-empty">{OLDER}</p>;
  return (
    <>
      <BrowserGroup value={browser} onConfig={onConfig} />
      <ReadingGroup value={web} onConfig={onConfig} />
      {web.services ? (
        <WebServices value={web} services={web.services} onConfig={onConfig} />
      ) : (
        <Group title="Searching and research">
          <p className="set-empty">{OLDER}</p>
        </Group>
      )}
    </>
  );
}
