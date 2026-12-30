"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { homePath } from "@/lib/describe";
import { THINKING_LEVELS, type ConfigChange, type ConfigView, type ProviderView } from "@/lib/types";
import { modelNamed, useModelLists } from "@/lib/models";
import { ModelList, ThinkingChoice } from "../trays/ModelTray";
import { Icon, NameTile } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import { Tray, useTray } from "../ui/Tray";
import { Group, KeyNote, Line, Problem, useSaving } from "./parts";

type ProviderChange = Omit<NonNullable<ConfigChange["provider"]>, "id">;

/** The one form a provider's tray holds: its key, or where it is reached. */
function KeyForm({ provider, busy, onSave }: { provider: ProviderView; busy: boolean; onSave: (change: ProviderChange) => void }) {
  const [missing, setMissing] = useState<string>();
  const pair = provider.keyField === "accessKeyId";
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "").trim();
    if (pair) {
      if (!field("accessKeyId") || !field("secretAccessKey")) return setMissing("Both the access key id and the secret are needed.");
      onSave({ accessKeyId: field("accessKeyId"), secretAccessKey: field("secretAccessKey"), ...(field("region") ? { region: field("region") } : {}) });
    } else {
      if (!field("apiKey")) return setMissing("Paste the key first.");
      onSave({ apiKey: field("apiKey") });
    }
  };
  return (
    <form className="form" onSubmit={submit} autoComplete="off">
      {pair ? (
        <>
          <label className="field">
            <span>Access key id</span>
            <input name="accessKeyId" type="password" data-autofocus spellCheck={false} />
          </label>
          <label className="field">
            <span>Secret access key</span>
            <input name="secretAccessKey" type="password" spellCheck={false} />
          </label>
          <label className="field">
            <span>Region</span>
            <input name="region" placeholder={provider.region ?? "us-east-1"} spellCheck={false} />
          </label>
        </>
      ) : (
        <label className="field">
          <span>API key</span>
          <input name="apiKey" type="password" data-autofocus spellCheck={false} />
        </label>
      )}
      <KeyNote>It goes to your config file, readable only by you. This page can&apos;t read it back.</KeyNote>
      <Problem>{missing}</Problem>
      <div className="tray-actions">
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? "Saving…" : "Save key"}
        </button>
      </div>
    </form>
  );
}

function EndpointForm({ provider, busy, onSave }: { provider: ProviderView; busy: boolean; onSave: (change: ProviderChange) => void }) {
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ baseURL: String(new FormData(event.currentTarget).get("baseURL") ?? "").trim() || null });
      }}
    >
      <label className="field">
        <span>Address</span>
        <input name="baseURL" type="url" data-autofocus defaultValue={provider.baseURL ?? ""} placeholder={provider.defaultBaseURL ?? "https://…/v1"} spellCheck={false} />
      </label>
      <p className="form-note">Left empty, it is the provider&apos;s own.</p>
      <div className="tray-actions">
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? "Saving…" : "Save address"}
        </button>
      </div>
    </form>
  );
}

const withoutScheme = (url: string) => url.replace(/^https?:\/\//, "");

interface RowProps {
  provider: ProviderView;
  /** The model of this provider's that new sessions run on, by name. */
  inUse: string | undefined;
  /** Opens the provider's models, from the button pressed. */
  onChoose: (from: HTMLElement) => void;
}

/** Its key is set, or the person is signed in to it. */
const isReady = ({ keySet, signIn }: ProviderView) => keySet || signIn?.state === "ready";

const newSessionsUse = (model: string) => `New sessions use ${model}`;

function ChooseButton({ provider, inUse, onChoose }: RowProps) {
  return (
    <button type="button" className="button small" aria-label={`Choose one of ${provider.name}'s models`} onClick={(event) => onChoose(event.currentTarget)}>
      {inUse ? "Change model" : "Use"}
    </button>
  );
}

/** Claude Code has no key and no address here: signing in is done in a terminal, with its own program. */
function SignedInRow({ signIn: { state, help }, ...row }: RowProps & { signIn: NonNullable<ProviderView["signIn"]> }) {
  const { name } = row.provider;
  const ready = state === "ready";
  return (
    <li className="provider" data-set={ready ? "" : undefined}>
      <NameTile name={name} />
      <div className="set-text">
        <span className="set-label">{name}</span>
        <span className="set-note">{row.inUse ? newSessionsUse(row.inUse) : ready ? "Claude's models, on your own sign-in" : help}</span>
      </div>
      <span className="pill" data-tone={ready ? "ok" : undefined}>
        {ready ? <Icon name="check" /> : null}
        {ready ? "Signed in" : state === "missing" ? "Not installed" : "Not signed in"}
      </span>
      {ready ? <ChooseButton {...row} /> : null}
    </li>
  );
}

function ProviderRow({ onSave, ...row }: RowProps & { onSave: (change: NonNullable<ConfigChange["provider"]>) => Promise<void> }) {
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
    <li className="provider" data-set={provider.keySet || provider.keyField === null ? "" : undefined}>
      <NameTile name={provider.name} />
      <div className="set-text">
        <span className="set-label">{provider.name}</span>
        <span className="set-note" title={provider.baseURL ? "Your address for it" : "The provider's own address"}>
          {row.inUse ? newSessionsUse(row.inUse) : [address ? withoutScheme(address) : undefined, provider.region].filter(Boolean).join(" · ") || "the provider's own address"}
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
      {isReady(provider) ? <ChooseButton {...row} /> : null}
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

/** What new sessions think with, and each provider's key and address. */
export function ModelSection({ config, onConfig }: { config: ConfigView; onConfig: (config: ConfigView) => void }) {
  const tray = useTray("default-model");
  const { lists } = useModelLists(true);
  /** Whose models the tray shows. */
  const [from, setFrom] = useState<string>();
  const choose = (provider: string | undefined, button: HTMLElement) => {
    setFrom(provider);
    tray.show(button);
  };
  const { problem, run } = useSaving();
  const change = async (next: ConfigChange) => onConfig(await api.setConfig(next));
  const providers = [...config.providers].sort((a, b) => Number(isReady(b)) - Number(isReady(a)));
  const chosen = config.chosen?.slice(0, config.chosen.indexOf("/"));
  const provider = config.providers.find(({ id }) => id === chosen)?.name ?? chosen;
  const model = modelNamed(config.chosen, lists);
  const rowOf = (item: ProviderView): RowProps => ({ provider: item, inUse: item.id === chosen ? model : undefined, onChoose: (button) => choose(item.id, button) });
  const about = config.chosen
    ? (config.problem ?? (config.model ? `from ${provider}` : `from ${provider}, the first provider with a key`))
    : config.providers.some((item) => item.keySet)
      ? config.problem
      : config.providers.some((item) => item.signIn?.state === "ready")
        ? "Choose one of Claude Code's models, or add a key to one of the providers below."
        : "Add a key to one of the providers below, or choose a model that runs on this computer.";
  return (
    <>
      <Group title="New sessions">
        <Line label={model ?? "No model yet"} about={about}>
          <button type="button" className="button small" data-tray="default-model" onClick={(event) => choose(undefined, event.currentTarget)}>
            {config.chosen ? "Change" : "Choose a model"}
          </button>
        </Line>
        <Line label="Thinking" about="How much it reasons before it answers. A model that takes no level ignores it.">
          <ThinkingChoice levels={THINKING_LEVELS} value={config.thinking} onChange={(level) => void run(() => change({ thinking: level === "auto" ? null : level }))} />
        </Line>
        <Problem>{problem}</Problem>
      </Group>
      <Group title="Providers" about="With your own keys, or with Claude Code as you are signed in to it on this computer.">
        <ul>
          {providers.map((item) =>
            item.signIn ? <SignedInRow key={item.id} {...rowOf(item)} signIn={item.signIn} /> : <ProviderRow key={item.id} {...rowOf(item)} onSave={(next) => change({ provider: next })} />,
          )}
        </ul>
      </Group>
      <p className="set-file">
        Kept in <code>{homePath(config.file)}</code>
      </p>
      <Tray tray={tray} title="Model for new sessions" width={440}>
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
