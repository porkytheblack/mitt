"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import { homePath } from "@/lib/describe";
import { THINKING_LEVELS, type ConfigChange, type ConfigView, type ProviderView } from "@/lib/types";
import { answers, modelNamed, runsHere, useModelLists } from "@/lib/models";
import { ModelFacts, ModelList, ThinkingChoice } from "../trays/ModelTray";
import { Icon, NameTile } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import { Tray, useTray } from "../ui/Tray";
import { Abilities } from "./Abilities";
import { ChatGptRow } from "./ChatGpt";
import { EndpointForm, KeyForm, type ProviderChange } from "./Keys";
import { Group, Line, Problem, useSaving } from "./parts";
import { ChooseButton, isReady, newSessionsUse, type RowProps } from "./provider";
import { Tiers } from "./Tiers";

const withoutScheme = (url: string) => url.replace(/^https?:\/\//, "");

const NOT_READY = { "signed-out": "Not signed in", "not-allowed": "Not signed in", outdated: "Too old", missing: "Not installed" } as const;

/** Whose models such a program has. */
const MAKER: Readonly<Record<string, string>> = { "claude-code": "Claude", codex: "OpenAI" };

/** Claude Code and Codex have no key and no address here: signing in is done in a terminal, with their own programs. */
function SignedInRow({ signIn: { state, help }, ...row }: RowProps & { signIn: NonNullable<ProviderView["signIn"]> }) {
  const { id, name } = row.provider;
  const ready = state === "ready";
  return (
    <li className="provider" data-set={ready ? "" : undefined}>
      <NameTile name={name} />
      <div className="set-text">
        <span className="set-label">{name}</span>
        <span className="set-note">{!ready ? help : row.inUse ? newSessionsUse(row.inUse) : `${MAKER[id] ?? name}'s models, on your own sign-in`}</span>
      </div>
      <span className="pill" data-tone={ready ? "ok" : undefined}>
        {ready ? <Icon name="check" /> : null}
        {state === "ready" ? "Signed in" : NOT_READY[state]}
      </span>
      {ready ? <ChooseButton {...row} /> : null}
    </li>
  );
}

/** Whether a program on this computer that runs models answers; undefined until it was asked. */
type Running = boolean | undefined;

function RunsHere({ running, looking, onLook }: { running: Running; looking: boolean; onLook: () => void }) {
  if (running === undefined) return <span className="pill">No key needed</span>;
  if (running)
    return (
      <span className="pill" data-tone="ok">
        <Icon name="check" />
        Running
      </span>
    );
  return (
    <>
      <span className="pill">Not running</span>
      <button type="button" className="button small" disabled={looking} onClick={onLook}>
        {looking ? "Looking…" : "Look again"}
      </button>
    </>
  );
}

function ProviderRow({ onSave, running, looking, onLook, ...row }: RowProps & { onSave: (change: NonNullable<ConfigChange["provider"]>) => Promise<void>; running: Running; looking: boolean; onLook: () => void }) {
  const { provider } = row;
  const tray = useTray(`provider-${provider.id}`);
  const [form, setForm] = useState<"key" | "address">("key");
  const { busy, problem, setProblem, run } = useSaving();
  const save = async (change: ProviderChange) => {
    if (await run(() => onSave({ id: provider.id, ...change }))) tray.close();
  };
  const open = (which: typeof form, from?: HTMLElement) => {
    setForm(which);
    setProblem(undefined);
    tray.show(from);
  };
  const address = provider.baseURL ?? provider.defaultBaseURL;
  const items: MenuItem[] = [
    ...(provider.keySet ? [{ label: "Replace its key", icon: "key", run: () => open("key") } as const] : []),
    { label: "Change its address", icon: "link", run: () => open("address") },
    ...(provider.keySet && provider.keyField
      ? [{ label: "Forget its key", icon: "trash", danger: true, run: () => void run(() => onSave({ id: provider.id, ...(provider.keyField === "accessKeyId" ? { accessKeyId: null, secretAccessKey: null } : { apiKey: null }) })) } as const]
      : []),
  ];
  return (
    <li className="provider" data-set={provider.keySet || running ? "" : undefined}>
      <NameTile name={provider.name} />
      <div className="set-text">
        <span className="set-label">{provider.name}</span>
        <span className="set-note" title={provider.baseURL ? "Your address for it" : "The provider's own address"}>
          {row.inUse ? newSessionsUse(row.inUse) : [address ? withoutScheme(address) : undefined, provider.region].filter(Boolean).join(" · ") || "the provider's own address"}
        </span>
        <Problem>{tray.open ? undefined : problem}</Problem>
      </div>
      {provider.keyField === null ? (
        <RunsHere running={running} looking={looking} onLook={onLook} />
      ) : provider.keySet ? (
        <button type="button" className="pill pill-press" data-tone="ok" data-tray={`provider-${provider.id}`} title="Replace the key" onClick={(event) => open("key", event.currentTarget)}>
          <Icon name="check" />
          Key set
        </button>
      ) : (
        <button type="button" className="button small" data-tray={`provider-${provider.id}`} onClick={(event) => open("key", event.currentTarget)}>
          Add key
        </button>
      )}
      {(isReady(provider) || running) && !provider.media ? <ChooseButton {...row} /> : null}
      <Menu label={`More for ${provider.name}`} items={items} width={220} />
      <Tray tray={tray} title={form === "key" ? `${provider.name} key` : `${provider.name}'s address`} width={380}>
        <div className="tray-pad">
          {form === "key" ? <KeyForm provider={provider} busy={busy} onSave={(change) => void save(change)} /> : <EndpointForm provider={provider} busy={busy} onSave={(change) => void save(change)} />}
          <Problem>{problem}</Problem>
        </div>
      </Tray>
    </li>
  );
}

/** What is ready comes first, then ChatGPT, which takes a sign-in and no key to be found somewhere. */
const placeOf = (provider: ProviderView, running: Running) => (isReady(provider) || running ? 2 : provider.accounts ? 1 : 0);

/** The one clear place for models: the main one, those its agent can choose from, those that do what it can't, and the providers' keys. */
export function ModelSection({ config, onConfig }: { config: ConfigView; onConfig: (config: ConfigView) => void }) {
  const tray = useTray("default-model");
  const { lists, refreshing, refresh } = useModelLists(true, config.providers.filter(isReady).map(({ id, accounts }) => `${id} ${accounts?.find(({ active }) => active)?.id ?? ""}`).join());
  /** Whose models the tray shows. */
  const [from, setFrom] = useState<string>();
  const choose = (provider: string | undefined, button: HTMLElement) => {
    setFrom(provider);
    tray.show(button);
  };
  const { problem, run } = useSaving();
  const known = useMemo(() => new Map((lists ?? []).flatMap((group) => group.models).map((model) => [model.id, model])), [lists]);
  const change = async (next: ConfigChange) => onConfig(await api.setConfig(next));
  const running = (item: ProviderView): Running => (runsHere(item) ? answers(item.id, lists) : undefined);
  const providers = [...config.providers].sort((a, b) => placeOf(b, running(b)) - placeOf(a, running(a)));
  const chosen = config.chosen?.slice(0, config.chosen.indexOf("/"));
  const provider = config.providers.find(({ id }) => id === chosen)?.name ?? chosen;
  const model = modelNamed(config.chosen, lists);
  const main = config.chosen ? known.get(config.chosen) : undefined;
  const signedIn = config.providers.filter((item) => item.signIn?.state === "ready").map(({ name }) => `${name}'s`);
  const rowOf = (item: ProviderView): RowProps => ({ provider: item, inUse: item.id === chosen ? model : undefined, onChoose: (button) => choose(item.id, button) });
  const about = config.chosen
    ? (config.problem ?? (config.model ? `from ${provider}` : `from ${provider}, the first provider with a key`))
    : config.providers.some((item) => item.keySet)
      ? config.problem
      : signedIn.length
        ? `Choose one of ${signedIn.join(" or ")} models, or add a key to one of the providers below.`
        : "Sign in with ChatGPT or add a key to one of the providers below, or choose a model that runs on this computer.";
  const rows = (media: boolean) =>
    providers
      .filter((item) => (item.media ?? false) === media)
      .map((item) =>
        item.accounts ? (
          <ChatGptRow key={item.id} {...rowOf(item)} accounts={item.accounts} onConfig={onConfig} />
        ) : item.signIn ? (
          <SignedInRow key={item.id} {...rowOf(item)} signIn={item.signIn} />
        ) : (
          <ProviderRow key={item.id} {...rowOf(item)} running={running(item)} looking={refreshing} onLook={refresh} onSave={(next) => change({ provider: next })} />
        ),
      );
  const media = rows(true);
  return (
    <>
      <Group title="Main model" about="What new sessions and your agent think with, unless you choose another for them.">
        <Line label={model ?? "No model yet"} about={config.problem || !main ? about : <ModelFacts model={main} />}>
          <button type="button" className="button small" data-tray="default-model" onClick={(event) => choose(undefined, event.currentTarget)}>
            {config.chosen ? "Change" : "Choose a model"}
          </button>
        </Line>
        <Line label="Thinking" about="How much it reasons before it answers. A model that takes no level ignores it.">
          <ThinkingChoice levels={THINKING_LEVELS} value={config.thinking} onChange={(level) => void run(() => change({ thinking: level === "auto" ? null : level }))} />
        </Line>
        <Problem>{problem}</Problem>
      </Group>
      {config.tiers ? <Tiers config={config} known={known} change={change} /> : null}
      {config.abilities ? <Abilities config={config} main={main} change={change} /> : null}
      <Group title="Providers" about="With your own keys, on your ChatGPT plan, or with Claude Code or Codex as you are signed in to them on this computer.">
        <ul>{rows(false)}</ul>
      </Group>
      {media.length ? (
        <Group title="Providers of pictures, video and sound" about="Their models don't chat, so none of them can be the main one.">
          <ul>{media}</ul>
        </Group>
      ) : null}
      <p className="set-file">
        Kept in <code>{homePath(config.file)}</code>
      </p>
      <Tray tray={tray} title="The main model" width={440}>
        <ModelList
          key={from}
          current={config.chosen}
          from={from}
          onChoose={async (model) => {
            await change({ model });
            tray.close();
          }}
        />
      </Tray>
    </>
  );
}
