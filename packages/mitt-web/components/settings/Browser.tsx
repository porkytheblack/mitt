"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import type { ConfigChange, ConfigView, SearchProvider } from "@/lib/types";
import { Unfold } from "../motion";
import { Icon } from "../ui/Icon";
import { Switch } from "../ui/Switch";
import { Tray, useTray } from "../ui/Tray";
import { Group, KeyNote, Line, Problem, useSaving } from "./parts";

const SEARCH: Readonly<Record<SearchProvider, { readonly name: string; readonly about: string }>> = {
  brave: { name: "Brave Search", about: "With an API key" },
  tavily: { name: "Tavily", about: "With an API key" },
  searxng: { name: "SearXNG", about: "One you run yourself" },
};

const IDLE = [5, 15, 30, 60, 120];
const minutes = (count: number) => (count < 60 ? `${count} minutes` : count === 60 ? "1 hour" : `${count / 60} hours`);

function SearchForm({ provider, busy, problem, onSave }: { provider: SearchProvider; busy: boolean; problem: string | undefined; onSave: (value: string) => void }) {
  const own = provider === "searxng";
  return (
    <form
      className="form"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        const value = String(new FormData(event.currentTarget).get("value") ?? "").trim();
        if (value) onSave(value);
      }}
    >
      <label className="field">
        <span>{own ? "Its address" : "API key"}</span>
        <input name="value" type={own ? "url" : "password"} placeholder={own ? "http://localhost:8888" : ""} data-autofocus spellCheck={false} />
      </label>
      {own ? <p className="form-note">With its JSON format switched on.</p> : <KeyNote>It goes to your config file, readable only by you.</KeyNote>}
      <Problem>{problem}</Problem>
      <div className="tray-actions">
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? "Saving…" : `Search with ${SEARCH[provider].name}`}
        </button>
      </div>
    </form>
  );
}

/** Saves a change of the config, and keeps what went wrong for the group it was made in. */
function useConfigChange(onConfig: (config: ConfigView) => void) {
  const { run, ...saving } = useSaving();
  return { ...saving, save: (change: ConfigChange) => run(async () => onConfig(await api.setConfig(change))) };
}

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
        <Line label="Close it after" about="Without a turn in its session.">
          <select value={browser.idleMinutes} onChange={(event) => void save({ browser: { idleMinutes: Number(event.target.value) } })} aria-label="Close the browser after">
            {[...new Set([...IDLE, browser.idleMinutes])].sort((a, b) => a - b).map((count) => (
              <option key={count} value={count}>
                {minutes(count)}
              </option>
            ))}
          </select>
        </Line>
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
  const [host, setHost] = useState("");
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const next = host.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (next && (await save({ web: { hosts: [...new Set([...hosts, next])] } }))) setHost("");
  };
  return (
    <Group title="Reading the web" about="Sites Mitt may read without asking. It asks before any other.">
      <div className="set-pad">
        {hosts.length ? (
          <div className="kinds">
            {hosts.map((name) => (
              <span key={name} className="kind kind-own">
                {name}
                <button type="button" aria-label={`Ask before reading ${name}`} onClick={() => void save({ web: { hosts: hosts.filter((item) => item !== name) } })}>
                  <Icon name="close" />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <form className="add-line" onSubmit={(event) => void add(event)}>
          <input className="mono" value={host} onChange={(event) => setHost(event.target.value)} placeholder="docs.python.org or *.mozilla.org" aria-label="A site Mitt may read without asking" spellCheck={false} />
          <button type="submit" className="button small" disabled={!host.trim()}>
            Add
          </button>
        </form>
      </div>
      <Problem>{problem}</Problem>
    </Group>
  );
}

function SearchGroup({ value: { search }, onConfig }: GroupProps<NonNullable<ConfigView["web"]>>) {
  const { busy, problem, setProblem, save } = useConfigChange(onConfig);
  const [provider, setProvider] = useState<SearchProvider>();
  const tray = useTray("search");
  return (
    <Group title="Searching the web" about={search ? undefined : "Without one of these, Mitt can read pages but not search for them."}>
      <ul>
        {(Object.keys(SEARCH) as SearchProvider[]).map((id) => {
          const used = search?.provider === id;
          return (
            <li key={id}>
              <Line label={SEARCH[id].name} about={used && search.url ? search.url : SEARCH[id].about}>
                {used ? (
                  <>
                    <span className="pill" data-tone="ok">
                      In use
                    </span>
                    <button type="button" className="button small quiet" disabled={busy} onClick={() => void save({ web: { search: null } })}>
                      Stop using it
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="button small"
                    onClick={(event) => {
                      setProvider(id);
                      setProblem(undefined);
                      tray.show(event.currentTarget);
                    }}
                  >
                    Use it
                  </button>
                )}
              </Line>
            </li>
          );
        })}
      </ul>
      {tray.open ? null : <Problem>{problem}</Problem>}
      <Tray tray={tray} title={provider ? SEARCH[provider].name : ""} width={380}>
        <div className="tray-pad">
          {provider ? (
            <SearchForm
              provider={provider}
              busy={busy}
              problem={problem}
              onSave={(value) =>
                void save({ web: { search: provider === "searxng" ? { provider, url: value } : { provider, apiKey: value } } }).then((saved) => {
                  if (saved) tray.close();
                })
              }
            />
          ) : null}
        </div>
      </Tray>
    </Group>
  );
}

/** The browser the agent drives, and what of the web it reads. */
export function BrowserSection({ config: { browser, web }, onConfig }: { config: ConfigView; onConfig: (config: ConfigView) => void }) {
  if (!browser || !web) return <p className="set-empty">This daemon is from before these settings. Restart it to have them: mitt daemon stop, then mitt daemon start.</p>;
  return (
    <>
      <BrowserGroup value={browser} onConfig={onConfig} />
      <ReadingGroup value={web} onConfig={onConfig} />
      <SearchGroup value={web} onConfig={onConfig} />
    </>
  );
}
