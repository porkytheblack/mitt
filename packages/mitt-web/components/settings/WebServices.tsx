"use client";

import { useState, type FormEvent } from "react";
import type { ConfigView, ResearchLevel, ServiceChange, WebServiceId, WebServiceView } from "@/lib/types";
import { Unfold } from "../motion";
import { Icon } from "../ui/Icon";
import { Switch } from "../ui/Switch";
import { Tray, useTray } from "../ui/Tray";
import { Choice, Group, KeyNote, Line, Pick, Problem, useConfigChange } from "./parts";

/** What a service is set up with, in the words of its line and its tray. */
const TAKES = {
  key: { first: "API key", next: "New API key", add: "Add key", set: "Key set", save: "Save key" },
  token: { first: "Bearer token", next: "New bearer token", add: "Add token", set: "Token set", save: "Save token" },
  address: { first: "Its address", next: "New address", add: "Add address", set: "Address set", save: "Save address" },
} as const;

interface ServiceInfo {
  readonly name: string;
  readonly about: string;
  /** A key, by the name the service has for it, or the address of one the person runs. */
  readonly takes: keyof typeof TAKES;
  /** Where to get a key. */
  readonly keys?: string;
  /** It finds pages: Mitt can search with it. */
  readonly searches: boolean;
}

const SERVICES: Readonly<Record<WebServiceId, ServiceInfo>> = {
  exa: { name: "Exa", about: "Finds pages by what they are about", takes: "key", keys: "https://dashboard.exa.ai/api-keys", searches: true },
  parallel: { name: "Parallel", about: "Searches, and researches longer questions", takes: "key", keys: "https://platform.parallel.ai", searches: true },
  brave: { name: "Brave Search", about: "Finds pages by keywords", takes: "key", searches: true },
  tavily: { name: "Tavily", about: "Searches, with an extract from each page", takes: "key", searches: true },
  searxng: { name: "SearXNG", about: "Searches with one you run yourself", takes: "address", searches: true },
  x: { name: "X", about: "Reads posts. It can't post or see messages", takes: "token", keys: "https://console.x.com", searches: false },
};
const IDS = Object.keys(SERVICES) as WebServiceId[];

const DEPTHS: ReadonlyArray<readonly [ResearchLevel, string]> = [
  ["core", "Quick: up to 5 minutes"],
  ["pro", "Thorough: up to 10 minutes"],
  ["ultra", "Deep: up to 25 minutes"],
  ["ultra8x", "Deepest: up to 2 hours"],
];
const NO_RESEARCH = "off";
const POSTS = [10, 20, 50, 100];

type Web = NonNullable<ConfigView["web"]>;

/** What one service's tray holds: a field for its key or address, and the way to take it away again. */
function ServiceForm({ id, set, busy, problem, onSave }: { id: WebServiceId; set: boolean; busy: boolean; problem: string | undefined; onSave: (change: ServiceChange | null) => void }) {
  const { name, takes, keys } = SERVICES[id];
  const own = takes === "address";
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("value") ?? "").trim();
    if (value) onSave(own ? { url: value } : { apiKey: value });
  };
  return (
    <form className="form" autoComplete="off" onSubmit={submit}>
      <label className="field">
        <span>{set ? TAKES[takes].next : TAKES[takes].first}</span>
        <input name="value" type={own ? "url" : "password"} placeholder={own ? "http://localhost:8888" : ""} data-autofocus spellCheck={false} />
      </label>
      {own ? <p className="form-note">With its JSON format switched on.</p> : <KeyNote>It goes to your config file, readable only by you. This page can&apos;t read it back.</KeyNote>}
      {keys ? (
        <p className="form-note">
          {id === "x" ? "An app of yours on X has one. X charges your account for each post Mitt reads." : `${name} charges your account there for what Mitt asks.`}{" "}
          <a className="link" href={keys} target="_blank" rel="noreferrer">
            Get one
          </a>
        </p>
      ) : null}
      <Problem>{problem}</Problem>
      <div className="tray-actions">
        {set ? (
          <button type="button" className="button quiet" disabled={busy} onClick={() => onSave(null)}>
            Remove {name}
          </button>
        ) : null}
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? "Saving…" : TAKES[takes].save}
        </button>
      </div>
    </form>
  );
}

/** The services Mitt asks about the web, each with a key of the person's own. */
export function WebServices({ value, services, onConfig }: { value: Web; services: ReadonlyArray<WebServiceView>; onConfig: (config: ConfigView) => void }) {
  const { busy, problem, setProblem, save } = useConfigChange(onConfig);
  const [chosen, setChosen] = useState<WebServiceId>();
  const tray = useTray("web-service");
  const setUp = (id: WebServiceId) => services.find((service) => service.id === id);
  const searchers = services.filter(({ id }) => SERVICES[id].searches);
  const parallel = setUp("parallel");
  const x = setUp("x");
  const change = (id: WebServiceId, settings: ServiceChange | null) => save({ web: { services: { [id]: settings } } });
  return (
    <>
      <Group title="Searching and research" about={services.length ? "Set up as many as you like. Mitt picks the one that suits the question." : "Without one of these, Mitt can read pages but not search for them."}>
        <ul>
          {IDS.map((id) => {
            const service = setUp(id);
            const words = TAKES[SERVICES[id].takes];
            const show = (button: HTMLElement) => {
              setChosen(id);
              setProblem(undefined);
              tray.show(button);
            };
            return (
              <li key={id}>
                <Line label={SERVICES[id].name} about={service?.url ?? SERVICES[id].about}>
                  {service ? (
                    <button type="button" className="pill pill-press" data-tone="ok" title={`Change or remove ${SERVICES[id].name}`} onClick={(event) => show(event.currentTarget)}>
                      <Icon name="check" />
                      {words.set}
                    </button>
                  ) : (
                    <button type="button" className="button small" aria-label={`Set up ${SERVICES[id].name}`} onClick={(event) => show(event.currentTarget)}>
                      {words.add}
                    </button>
                  )}
                </Line>
              </li>
            );
          })}
        </ul>
        <Unfold open={searchers.length > 1}>
          <Choice
            label="Search first with"
            about="Mitt asks another when this one finds nothing useful or refuses."
            value={value.search ?? ""}
            choices={searchers.map(({ id }) => [id, SERVICES[id].name] as const)}
            onPick={(search) => void save({ web: { search: search as WebServiceId } })}
          />
        </Unfold>
        {tray.open ? null : <Problem>{problem}</Problem>}
      </Group>
      {parallel ? (
        <Group title="Longer research" about="Parallel reads many pages for a question and writes a report with its sources, while Mitt goes on working.">
          <Choice
            label="How deep"
            about="Deeper takes longer and costs more, each time."
            value={parallel.research || NO_RESEARCH}
            choices={[[NO_RESEARCH, "No longer research"], ...DEPTHS, ...(parallel.research && !DEPTHS.some(([level]) => level === parallel.research) ? [[parallel.research, parallel.research] as const] : [])]}
            onPick={(level) => void change("parallel", { research: level === NO_RESEARCH ? false : (level as ResearchLevel) })}
          />
          <Unfold open={parallel.research !== false}>
            <Line label="Ask before each one" about="One that has started can't be called back, and is charged for when it finishes.">
              <Switch on={parallel.ask !== false} label="Ask before each longer research" onChange={(ask) => void change("parallel", { ask })} />
            </Line>
          </Unfold>
        </Group>
      ) : null}
      {x ? (
        <Group title="Posts on X" about="Mitt searches the last seven days, and reads posts, answers and people's latest. X charges for each post.">
          <Pick label="At most, each time" value={x.posts} choices={POSTS} say={(count) => `${count} posts`} onPick={(posts) => void change("x", { posts })} />
        </Group>
      ) : null}
      <Tray tray={tray} title={chosen ? SERVICES[chosen].name : ""} width={380}>
        <div className="tray-pad">
          {chosen ? (
            <ServiceForm
              key={chosen}
              id={chosen}
              set={setUp(chosen) !== undefined}
              busy={busy}
              problem={problem}
              onSave={(settings) =>
                void change(chosen, settings).then((saved) => {
                  if (saved) tray.close();
                })
              }
            />
          ) : null}
        </div>
      </Tray>
    </>
  );
}
