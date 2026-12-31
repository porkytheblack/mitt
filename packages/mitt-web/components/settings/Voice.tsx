"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { bareModel } from "@/lib/models";
import type { ConfigChange, ConfigView, ProviderView, VoiceServiceView } from "@/lib/types";
import type { VoiceChoice, VoiceChoices } from "@/lib/voice/calls";
import { ModelList } from "../trays/ModelTray";
import { Icon, NameTile } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import { Tray, useTray } from "../ui/Tray";
import { KeyForm, type ProviderChange } from "./Keys";
import { LanguageLine, listensFor } from "./Language";
import { Behind, Group, Problem, messageOf, useConfigChange, useSaving } from "./parts";

/** While the person still types, nothing is asked for. */
const TYPED_MS = 250;

/** A service that carries calls. Its key is its provider's, the same that its models go by. */
function ServiceRow({ service, provider, inUse, onUse, onKey }: { service: VoiceServiceView; provider: ProviderView; inUse: boolean; onUse: () => void; onKey: (change: ProviderChange) => Promise<void> }) {
  const tray = useTray(`voice-${service.id}`);
  const { busy, problem, setProblem, run } = useSaving();
  const { name, hasKey } = service;
  const open = (from?: HTMLElement) => {
    setProblem(undefined);
    tray.show(from);
  };
  const save = async (change: ProviderChange) => {
    if (await run(() => onKey(change))) tray.close();
  };
  const items: MenuItem[] = [
    { label: "Replace the key", icon: "key", run: () => open() },
    { label: "Forget the key", icon: "trash", danger: true, run: () => void run(() => onKey({ apiKey: null })) },
  ];
  return (
    <li className="provider voice-service" data-set={hasKey ? "" : undefined}>
      <NameTile name={name} />
      <div className="set-text">
        <span className="set-label">{name}</span>
        <span className="set-note">{service.about}</span>
        {hasKey ? <span className="set-note voice-key">Uses your {name} key</span> : null}
        <Problem>{tray.open ? undefined : problem}</Problem>
      </div>
      {!hasKey ? (
        <button type="button" className="button small" data-tray={`voice-${service.id}`} aria-label={`Add your ${name} key`} onClick={(event) => open(event.currentTarget)}>
          Add key
        </button>
      ) : inUse ? (
        <span className="pill" data-tone="ok">
          <Icon name="check" />
          In use
        </span>
      ) : (
        <button type="button" className="button small" aria-label={`Use ${name} for calls`} onClick={onUse}>
          Use
        </button>
      )}
      {hasKey ? <Menu label={`More for ${name}`} items={items} width={200} /> : null}
      <Tray tray={tray} title={`${name} key`} width={380}>
        <div className="tray-pad">
          <KeyForm provider={provider} busy={busy} onSave={(change) => void save(change)} />
          <Problem>{problem}</Problem>
        </div>
      </Tray>
    </li>
  );
}

/** The voices of a service: the first ones, and the rest by their name. */
function Voices({ service, onChoose }: { service: VoiceServiceView; onChoose: (voice: VoiceChoice | null) => Promise<void> }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<VoiceChoices>();
  const { busy, problem, setProblem, run } = useSaving();
  const { id, name, voice } = service;
  useEffect(() => {
    let gone = false;
    const words = query.trim();
    const timer = setTimeout(
      () =>
        api.voices(id, words || undefined).then(
          (choices) => {
            if (gone) return;
            setProblem(undefined);
            setFound(choices);
          },
          (cause: unknown) => !gone && setProblem(messageOf(cause)),
        ),
      words ? TYPED_MS : 0,
    );
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [id, query, setProblem]);
  const row = (choice: VoiceChoice | null, title: string, about: string | undefined, chosen: boolean) => (
    <li key={choice?.id ?? ""}>
      <button type="button" className="choice model" disabled={busy} aria-current={chosen ? "true" : undefined} onClick={() => void run(() => onChoose(choice))}>
        <span className="choice-text">
          <span className="choice-name">{title}</span>
          {about ? <span className="choice-about">{about}</span> : null}
        </span>
        {chosen ? (
          <span className="choice-mark">
            <Icon name="check" />
          </span>
        ) : null}
      </button>
    </li>
  );
  return (
    <>
      <div className="model-find">
        <label className="tray-search">
          <Icon name="search" />
          <input data-autofocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Find one of ${name}'s voices`} aria-label="Find a voice" spellCheck={false} />
        </label>
      </div>
      <Problem>{problem}</Problem>
      {found || problem ? null : <p className="tray-text">Reading the list…</p>}
      <ul className="model-list">
        {query.trim() ? null : row(null, "Its usual voice", undefined, voice === undefined)}
        {found?.voices.map((choice) => row(choice, choice.name, choice.about, choice.id === voice))}
      </ul>
      {found && !found.voices.length ? <p className="tray-text">{query.trim() ? "No voice by that name." : `${name} lists no voices.`}</p> : null}
      {found?.more ? <p className="tray-text">There are more than these. Type to find one.</p> : null}
    </>
  );
}

/** What the chosen voice is called: the config has only its id. */
function useVoiceName({ id, voice }: VoiceServiceView): [name: string, named: (choice: VoiceChoice | null) => void] {
  const [known, setKnown] = useState<{ readonly id: string; readonly name: string }>();
  useEffect(() => {
    if (!voice || known?.id === voice) return;
    let gone = false;
    // The list has the chosen one in it, or it goes by its id.
    api.voices(id).then(
      ({ voices }) => {
        const its = voices.find((choice) => choice.id === voice);
        if (!gone && its) setKnown({ id: its.id, name: its.name });
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [id, voice, known]);
  return [voice ? (known?.id === voice ? known.name : voice) : "Its usual one", (choice) => setKnown(choice ?? undefined)];
}

/** What can be chosen about the service that calls go through. */
function OnACall({ service, config, change, onConfig }: { service: VoiceServiceView; config: ConfigView; change: (change: ConfigChange) => Promise<void>; onConfig: (config: ConfigView) => void }) {
  const voices = useTray("voices");
  const models = useTray("voice-model");
  const [voiceName, named] = useVoiceName(service);
  const { model, modelProblem, languageProblem } = config.voice ?? {};
  const { problem, save } = useConfigChange(onConfig);
  return (
    <Group title="On a call" about="Call your agent with the receiver beside the box you write to it in, or with ⌘⇧K.">
      <div className="set-line role-line" data-set="">
        <div className="set-text">
          <span className="set-label">Voice</span>
          <span className="set-note">One of {service.name}&apos;s.</span>
        </div>
        <button type="button" className="role-model" data-tray="voices" aria-label={`Voice: ${voiceName}. Change`} onClick={(event) => voices.show(event.currentTarget)}>
          <span className="role-name">{voiceName}</span>
        </button>
      </div>
      {config.language ? <LanguageLine language={config.language} about={service.id === "elevenlabs" ? listensFor(config.language) : undefined} save={save} /> : null}
      <Problem>{problem ?? languageProblem}</Problem>
      {service.thinks === "mitt" ? (
        <div className="set-line role-line" data-set="">
          <div className="set-text">
            <span className="set-label">Model that thinks</span>
            <span className="set-note">{service.name} hears and speaks; this model decides what to say. A quick one keeps the talk going: your agent does the real work.</span>
            <Problem>{modelProblem}</Problem>
          </div>
          <button type="button" className={model ? "role-model" : "button small"} data-tray="voice-model" aria-label={model ? `Model that thinks: ${bareModel(model)}. Change` : "Choose the model that thinks"} onClick={(event) => models.show(event.currentTarget)}>
            {model ? <span className="role-name">{bareModel(model)}</span> : "Choose a model"}
          </button>
        </div>
      ) : null}
      <Tray tray={voices} title="Voice" width={440}>
        <Voices
          service={service}
          onChoose={async (choice) => {
            await change({ voice: { voices: { [service.id]: choice?.id ?? null } } });
            named(choice);
            voices.close();
          }}
        />
      </Tray>
      <Tray tray={models} title="The model that thinks on a call" width={440}>
        <ModelList
          current={model}
          onChoose={async (next) => {
            await change({ voice: { model: next } });
            models.close();
          }}
        />
      </Tray>
    </Group>
  );
}

/** Talking with the person's own agent: what carries the call, and how it sounds. */
export function VoiceSection({ config, onConfig }: { config: ConfigView; onConfig: (config: ConfigView) => void }) {
  const { problem, save } = useConfigChange(onConfig);
  const { voice, providers } = config;
  if (!voice) return <Behind error="it can't hold a call yet" />;
  const change = async (next: ConfigChange) => onConfig(await api.setConfig(next));
  const inUse = voice.services.find(({ id, hasKey }) => hasKey && id === voice.use);
  return (
    <>
      <Group title="What carries the call" about="Any of these will do. You talk with a voice that answers at once and passes the real work on to your agent.">
        <ul>
          {voice.services.map((service) => (
            <ServiceRow
              key={service.id}
              service={service}
              provider={providers.find(({ id }) => id === service.id) ?? { id: service.id, name: service.name, keySet: service.hasKey, keyField: "apiKey" }}
              inUse={service.id === inUse?.id}
              onUse={() => void save({ voice: { use: service.id } })}
              onKey={(its) => change({ provider: { id: service.id, ...its } })}
            />
          ))}
        </ul>
        <Problem>{problem}</Problem>
      </Group>
      {inUse ? <OnACall key={inUse.id} service={inUse} config={config} change={change} onConfig={onConfig} /> : null}
      <p className="set-empty voice-apart">&ldquo;Speaking&rdquo; and &ldquo;Listening&rdquo; under Models are something else: they make sound files and write down recordings.</p>
    </>
  );
}
