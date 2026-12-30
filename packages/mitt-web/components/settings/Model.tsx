"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import { homePath } from "@/lib/describe";
import { THINKING_LEVELS, type ConfigChange, type ConfigView, type ProviderView } from "@/lib/types";
import { bareModel, useModelLists } from "@/lib/models";
import { ModelFacts, ModelList, ThinkingChoice } from "../trays/ModelTray";
import { Icon, NameTile } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import { Tray, useTray } from "../ui/Tray";
import { Abilities } from "./Abilities";
import { EndpointForm, KeyForm, type ProviderChange } from "./Keys";
import { Group, Line, Problem, useSaving } from "./parts";
import { Tiers } from "./Tiers";

const withoutScheme = (url: string) => url.replace(/^https?:\/\//, "");

function ProviderRow({ provider, onSave }: { provider: ProviderView; onSave: (change: NonNullable<ConfigChange["provider"]>) => Promise<void> }) {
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
    { label: "Change its address", icon: "link", run: () => open("address") },
    ...(provider.keySet && provider.keyField
      ? [{ label: "Forget its key", icon: "trash", danger: true, run: () => void run(() => onSave({ id: provider.id, ...(provider.keyField === "accessKeyId" ? { accessKeyId: null, secretAccessKey: null } : { apiKey: null }) })) } as const]
      : []),
  ];
  return (
    <li className="provider" data-set={provider.keySet || provider.keyField === null ? "" : undefined}>
      <NameTile name={provider.name} />
      <div className="set-text">
        <span className="set-label">{provider.name}</span>
        <span className="set-note" title={provider.baseURL ? "Your address for it" : "The provider's own address"}>
          {[address ? withoutScheme(address) : undefined, provider.region].filter(Boolean).join(" · ") || "the provider's own address"}
        </span>
        <Problem>{tray.open ? undefined : problem}</Problem>
      </div>
      {provider.keyField === null ? (
        <span className="pill">No key needed</span>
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

/** The one clear place for models: the main one, those its agent can choose from, those that do what it can't, and the providers' keys. */
export function ModelSection({ config, onConfig }: { config: ConfigView; onConfig: (config: ConfigView) => void }) {
  const tray = useTray("default-model");
  const { problem, run } = useSaving();
  const { lists } = useModelLists(true);
  const known = useMemo(() => new Map((lists ?? []).flatMap((group) => group.models).map((model) => [model.id, model])), [lists]);
  const change = async (next: ConfigChange) => onConfig(await api.setConfig(next));
  const providers = [...config.providers].sort((a, b) => Number(b.keySet) - Number(a.keySet));
  const provider = config.chosen?.slice(0, config.chosen.indexOf("/"));
  const main = config.chosen ? known.get(config.chosen) : undefined;
  const about = config.chosen
    ? (config.problem ?? (config.model ? `from ${provider}` : `from ${provider}, the first provider with a key`))
    : config.providers.some((item) => item.keySet)
      ? config.problem
      : "Add a key to one of the providers below, or choose a model that runs on this computer.";
  const rows = (media: boolean) =>
    providers.filter((item) => (item.media ?? false) === media).map((item) => <ProviderRow key={item.id} provider={item} onSave={(next) => change({ provider: next })} />);
  const media = rows(true);
  return (
    <>
      <Group title="Main model" about="What new sessions and your agent think with, unless you choose another for them.">
        <Line label={main?.name ?? bareModel(config.chosen) ?? "No model yet"} about={config.problem || !main ? about : <ModelFacts model={main} />}>
          <button type="button" className="button small" data-tray="default-model" onClick={(event) => tray.show(event.currentTarget)}>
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
      <Group title="Providers" about="Mitt talks to these directly, with your own keys.">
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
          current={config.chosen}
          onChoose={async (model) => {
            await change({ model });
            tray.close();
          }}
        />
      </Tray>
    </>
  );
}
