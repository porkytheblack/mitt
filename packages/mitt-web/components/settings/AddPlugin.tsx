"use client";

import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { matching, type PluginDetails, type PluginLook } from "@/lib/additions";
import { useDirection } from "@/lib/motion";
import type { Setup } from "@/lib/setup";
import { Folders } from "../trays/Folders";
import { Icon } from "../ui/Icon";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";
import { From, RunsList, someOf, WhereForm } from "./additions";
import { listed, Problem, useSaving } from "./parts";

const STEPS = ["where", "folder", "choose", "plugin"] as const;
type Step = (typeof STEPS)[number];

const EXAMPLES: ReadonlyArray<readonly [what: string, example: string]> = [
  ["From GitHub", "owner/repo"],
  ["A marketplace", "/plugin marketplace add owner/repo"],
  ["Any address", "https://github.com/owner/repo/tree/main/plugins/name"],
];

/** What a plugin's part is called within it. */
const plain = (name: string): string => name.slice(name.indexOf(":") + 1);

function Parts({ title, parts, sign }: { title: string; parts: PluginDetails["skills"]; sign: string }) {
  return parts.length ? (
    <div className="field">
      <span>{title}</span>
      <ul className="parts">
        {parts.map(({ name, description }) => (
          <li key={name} title={description}>
            {sign}
            {plain(name)}
          </li>
        ))}
      </ul>
    </div>
  ) : null;
}

/** All that a plugin brings, and what would run because of it. */
function Details({ plugin }: { plugin: PluginDetails }) {
  const runs = plugin.hooks.length + plugin.servers.length > 0;
  return (
    <>
      {plugin.description ? <p>{plugin.description}</p> : null}
      <p className="form-note">
        <From source={plugin.source} />
        {plugin.version ? <>, version {plugin.version}</> : null}
        {plugin.author ? <>, by {plugin.author}</> : null}.
      </p>
      {runs ? (
        <div className="field">
          <span>What would run</span>
          <RunsList hooks={plugin.hooks} servers={plugin.servers} />
        </div>
      ) : (
        <p className="form-note">It runs nothing by itself.</p>
      )}
      <Parts title="Skills" parts={plugin.skills} sign="/" />
      <Parts title="Commands" parts={plugin.commands} sign="/" />
      <Parts title="Agents" parts={plugin.agents} sign="@" />
      {plugin.scripts.length ? <p className="form-note">Scripts the agent may run: {someOf(plugin.scripts)}.</p> : null}
      {plugin.needs.length ? <p className="form-note form-warning">It says it needs other plugins: {listed(plugin.needs)}.</p> : null}
      {plugin.unused.length ? <p className="form-note">It also has {listed(plugin.unused)}, which Mitt makes no use of.</p> : null}
      {plugin.problems.map((problem) => (
        <p className="form-note form-warning" key={problem}>
          {problem}
        </p>
      ))}
    </>
  );
}

/** A plugin from a marketplace, a repository or a folder: which there are, and all that one would bring before it is added. */
export function AddPluginTray({ tray, onAdded }: { tray: TrayState; onAdded: (setup: Setup) => void }) {
  const [step, setStep] = useState<Step>("where");
  const direction = useDirection(step, STEPS);
  const [text, setText] = useState("");
  const [look, setLook] = useState<PluginLook>();
  const [query, setQuery] = useState("");
  const [plugin, setPlugin] = useState<{ readonly name: string; readonly details?: PluginDetails }>();
  const { busy, problem, setProblem, run } = useSaving();
  /** What was asked for last: an answer to anything before it comes too late. */
  const asked = useRef(0);
  useAsItOpens(tray, () => {
    asked.current++;
    setStep("where");
    setText("");
    setLook(undefined);
    setQuery("");
    setProblem(undefined);
  });

  const addFolder = async (path: string) => {
    if (await run(async () => onAdded(await api.addPlugin(path)))) tray.close();
  };
  const open = (from: PluginLook, name: string) => {
    const ask = ++asked.current;
    setPlugin({ name });
    setStep("plugin");
    void run(async () => {
      const details = await api.openPlugin(from.from, name);
      if (ask === asked.current) setPlugin({ name, details });
    });
  };
  const find = async (where: string) => {
    const ask = ++asked.current;
    let found: PluginLook | { readonly folder: string } | undefined;
    if (!(await run(async () => void (found = await api.lookForPlugins(where)))) || !found || ask !== asked.current) return;
    if ("folder" in found) return addFolder(found.folder);
    setLook(found);
    const one = found.asked.length === 1 ? found.asked[0] : found.plugins.length === 1 ? found.plugins[0]!.name : undefined;
    if (one !== undefined) open(found, one);
    else setStep("choose");
  };
  const add = async () => {
    const details = plugin?.details;
    if (look && details && (await run(async () => onAdded(await api.addPluginFrom(look.from, plugin.name, details.at.commit))))) tray.close();
  };
  const back = () => {
    asked.current++;
    setProblem(undefined);
    setStep(step === "plugin" && look && look.plugins.length > 1 ? "choose" : "where");
  };

  const titles: Readonly<Record<Step, string>> = { where: "Add a plugin", folder: "Choose the plugin's folder", choose: look?.marketplace?.name ?? "Choose a plugin", plugin: plugin?.details?.name ?? plugin?.name ?? "" };
  const details = plugin?.details;
  return (
    <Tray tray={tray} title={titles[step]} step={step} direction={direction} width={step === "folder" ? 420 : 540} {...(step === "where" ? {} : { onBack: back })}>
      {step === "where" ? (
        <WhereForm examples={EXAMPLES} busy={busy} problem={problem} text={text} onText={setText} onLook={(where) => void find(where)}>
          <button
            type="button"
            className="button quiet"
            onClick={() => {
              setProblem(undefined);
              setStep("folder");
            }}
          >
            Choose a folder
          </button>
        </WhereForm>
      ) : null}
      {step === "folder" ? (
        <>
          <Folders busy={busy} onChoose={(path) => void addFolder(path)} />
          <Problem>{problem}</Problem>
        </>
      ) : null}
      {step === "choose" && look ? (
        <>
          <div className="tray-pad offers-head">
            <p className="form-note">
              {look.source ? <From source={look.source} /> : null}
              {look.marketplace?.owner ? <>, by {look.marketplace.owner}</> : null}
              {look.missing.length ? <>. There is no {listed(look.missing)} there</> : null}.
            </p>
          </div>
          {look.plugins.length > 8 ? (
            <label className="tray-search">
              <Icon name="search" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Find one of ${look.plugins.length}`} aria-label="Find a plugin" spellCheck={false} />
            </label>
          ) : null}
          <ul className="offers">
            {matching(look.plugins, query).map((offer) => (
              <li key={offer.name} className="offer" data-off={offer.problem ? "" : undefined}>
                <button type="button" className="offer-main" disabled={offer.problem !== undefined} onClick={() => open(look, offer.name)}>
                  <span className="offer-text">
                    <span className="offer-name">
                      {offer.title ?? offer.name}
                      {offer.repository ? <span className="set-hint">{offer.repository}</span> : null}
                    </span>
                    <span className="offer-about">{offer.problem ?? (offer.description || "No description")}</span>
                  </span>
                  {offer.problem ? null : <Icon name="forward" />}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {step === "plugin" ? (
        <div className="tray-pad form">
          {details ? <Details plugin={details} /> : problem ? null : <p className="form-note">Fetching it to see what it brings…</p>}
          <Problem>{problem ?? details?.problem}</Problem>
          {details && !details.problem ? (
            <div className="tray-actions">
              <span className="spacer" />
              <button type="button" className="button primary" disabled={busy} onClick={() => void add()}>
                {busy ? "Adding…" : "Add it"}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </Tray>
  );
}
