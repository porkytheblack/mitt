"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { bareModel } from "@/lib/models";
import { useDirection } from "@/lib/motion";
import type { AbilityChoice, AbilityChoices, AbilityId, AbilityView, ConfigChange, ConfigView, ModelInfo } from "@/lib/types";
import { Segmented } from "../motion";
import { Icon, Tile, type IconName, type TileKind } from "../ui/Icon";
import { Switch } from "../ui/Switch";
import { Tray, useTray } from "../ui/Tray";
import { KeyForm } from "./Keys";
import { Group, Line, Problem, messageOf, useSaving } from "./parts";

const LOOKS: Readonly<Record<AbilityId, { readonly kind: TileKind; readonly icon: IconName }>> = {
  vision: { kind: "search", icon: "eye" },
  images: { kind: "image", icon: "image" },
  video: { kind: "agent", icon: "film" },
  speech: { kind: "check", icon: "sound" },
  transcription: { kind: "read", icon: "mic" },
};

/** What it is without a model for it. */
const WITHOUT: Readonly<Record<AbilityId, string>> = {
  vision: "Looks at pictures and screenshots for a main model that can't see.",
  images: "Lets Mitt make pictures.",
  video: "Lets Mitt make short videos.",
  speech: "Lets Mitt read a text aloud into a sound file.",
  transcription: "Lets Mitt write down what is said in a recording.",
};
const WITH: Readonly<Record<AbilityId, string>> = {
  vision: "Looks at pictures and screenshots for Mitt.",
  images: "Makes Mitt's pictures.",
  video: "Makes Mitt's videos.",
  speech: "Reads aloud for Mitt.",
  transcription: "Writes down recordings for Mitt.",
};

/** A few dozen are looked through; the rest are found by typing. */
const AT_ONCE = 60;

const matching = (choice: AbilityChoice, words: ReadonlyArray<string>): boolean => {
  const text = `${choice.id} ${choice.name ?? ""} ${choice.about ?? ""}`.toLowerCase();
  return words.every((word) => text.includes(word));
};

/** What one provider has for an ability, to search and choose from. A model that it doesn't list can be named. */
function Choices({ ability, provider, onChoose }: { ability: AbilityView; provider: string; onChoose: (model: string) => Promise<void> }) {
  const [found, setFound] = useState<AbilityChoices>();
  const [query, setQuery] = useState("");
  const { busy, problem, setProblem, run } = useSaving();
  useEffect(() => {
    let gone = false;
    api.modelsFor(ability.id, provider).then(
      (choices) => !gone && setFound(choices),
      (cause: unknown) => !gone && setProblem(messageOf(cause)),
    );
    return () => {
      gone = true;
    };
  }, [ability.id, provider, setProblem]);
  const models = useMemo(() => (found?.models ?? []).filter((choice) => matching(choice, query.toLowerCase().split(/\s+/).filter(Boolean))), [found, query]);
  const typed = query.trim().replace(new RegExp(`^${provider}/`), "");
  const byHand = typed && !/\s/.test(typed) && !found?.models.some(({ id }) => id === `${provider}/${typed}`) ? `${provider}/${typed}` : undefined;
  const row = (id: string, name: string, about: string | undefined) => (
    <li key={id}>
      <button type="button" className="choice model" disabled={busy} aria-current={id === ability.model ? "true" : undefined} onClick={() => void run(() => onChoose(id))}>
        <span className="choice-text">
          <span className="choice-name">{name}</span>
          {about ? <span className="choice-about">{about}</span> : null}
        </span>
        {id === ability.model ? (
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
          <input data-autofocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={found && !found.models.length ? "Type a model's name" : "Find a model, or type its name"} aria-label="Find a model" spellCheck={false} />
        </label>
      </div>
      <Problem>{problem}</Problem>
      {found || problem ? null : <p className="tray-text">Reading the list…</p>}
      {found?.problem ? <p className="tray-text">{found.problem}</p> : null}
      <ul className="model-list">
        {models.slice(0, AT_ONCE).map(({ id, name, about }) => row(id, name ?? bareModel(id)!, name && about ? about : name ? bareModel(id) : about))}
        {byHand ? row(byHand, typed, `Use this name with ${found?.name ?? provider}`) : null}
      </ul>
      {models.length > AT_ONCE ? <p className="tray-text">And {models.length - AT_ONCE} more: type to find one.</p> : null}
    </>
  );
}

/** Whose voice reads aloud: one of the model's where its provider lists them, or one the person names. */
function Voice({ ability, onVoice }: { ability: AbilityView; onVoice: (voice: string | null) => void }) {
  const [voices, setVoices] = useState<AbilityChoice["voices"]>();
  const [text, setText] = useState(ability.voice ?? "");
  const { model = "" } = ability;
  useEffect(() => {
    let gone = false;
    setVoices(undefined);
    api.modelsFor("speech", model.slice(0, model.indexOf("/"))).then(
      ({ models }) => !gone && setVoices(models.find(({ id }) => id === model)?.voices),
      // It can be typed.
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [model]);
  useEffect(() => setText(ability.voice ?? ""), [ability.voice]);
  const save = () => {
    if (text.trim() !== (ability.voice ?? "")) onVoice(text.trim() || null);
  };
  return (
    <Line label="Voice">
      {voices?.length ? (
        <select aria-label="Voice" value={ability.voice ?? ""} onChange={(event) => onVoice(event.target.value || null)}>
          <option value="">Its usual one</option>
          {ability.voice && !voices.some(({ id }) => id === ability.voice) ? <option value={ability.voice}>{ability.voice}</option> : null}
          {voices.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      ) : (
        <input className="set-input" aria-label="Voice" value={text} placeholder="Its usual one" spellCheck={false} onChange={(event) => setText(event.target.value)} onBlur={save} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
      )}
    </Line>
  );
}

const STEPS = ["ability", "models"] as const;
type Step = (typeof STEPS)[number];

/** Models that see, draw, film, speak and listen where the main one can't: each comes to Mitt as a tool, from whichever provider. */
export function Abilities({ config, main, change }: { config: ConfigView; main: ModelInfo | undefined; change: (change: ConfigChange) => Promise<void> }) {
  const { abilities = [], providers } = config;
  const tray = useTray("ability");
  const [id, setId] = useState<AbilityId>("vision");
  const [step, setStep] = useState<Step>("ability");
  const [chosen, setChosen] = useState<string>();
  const direction = useDirection(step, STEPS);
  const { busy, problem, setProblem, run } = useSaving();
  const ability = abilities.find((one) => one.id === id);
  const own = ability?.model?.slice(0, ability.model.indexOf("/"));
  // Where nearly any provider will do, it is one of the person's own.
  const mine = (which: string) => providers.some((item) => item.id === which && (item.keySet || item.keyField === null));
  const from = (ability?.providers ?? []).filter((which) => id !== "vision" || mine(which));
  const provider = chosen ?? own ?? from.find(mine) ?? from[0];
  const its = providers.find((item) => item.id === provider);
  const nameOf = (which: string) => providers.find((item) => item.id === which)?.name ?? which;
  const open = (which: AbilityView, from: HTMLElement) => {
    setId(which.id);
    setStep(which.model ? "ability" : "models");
    setChosen(undefined);
    setProblem(undefined);
    tray.show(from);
  };
  const save = (settings: NonNullable<ConfigChange["abilities"]>[AbilityId]) => run(() => change({ abilities: { [id]: settings } }));
  const among = from.join(" ");
  const segments = useMemo(() => among.split(" ").filter(Boolean).map((value) => ({ value, label: providers.find((item) => item.id === value)?.name ?? value })), [among, providers]);
  return (
    <Group title="What the main model can't do" about="Choose a model for any of these, from any provider, and Mitt has it as a tool, in sessions and for your agent.">
      <ul>
        {abilities.map((one) => {
          const seesItself = one.id === "vision" && main?.images;
          return (
            <li key={one.id} className="set-line role-line" data-set={one.model ? "" : undefined}>
              <Tile {...LOOKS[one.id]} />
              <div className="set-text">
                <span className="set-label">{one.name}</span>
                <span className="set-note">{seesItself ? "Your main model sees by itself. One chosen here is for models that don't." : one.model ? `${WITH[one.id]}${one.ask ? " You are asked before each." : ""}` : WITHOUT[one.id]}</span>
                <Problem>{one.problem}</Problem>
              </div>
              <button type="button" className={one.model ? "role-model" : "button small"} data-tray={`ability-${one.id}`} aria-label={one.model ? `${one.name}: ${bareModel(one.model)}. Change` : `Choose a model for ${one.name}`} onClick={(event) => open(one, event.currentTarget)}>
                {one.model ? (
                  <>
                    <span className="role-name">{bareModel(one.model)}</span>
                    <span className="role-price">from {nameOf(one.model.slice(0, one.model.indexOf("/")))}</span>
                  </>
                ) : (
                  "Choose a model"
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <Tray tray={tray} title={ability?.name ?? ""} step={step} direction={direction} width={440} {...(step === "models" && ability?.model ? { onBack: () => setStep("ability") } : {})}>
        {!ability ? null : step === "models" ? (
          <>
            {segments.length > 1 ? (
              <div className="role-from">
                <Segmented segments={segments} value={provider ?? ""} onChange={setChosen} label="Provider" />
              </div>
            ) : null}
            {!provider || !its ? (
              <p className="tray-text">Add a key to one of the providers first. Any whose models see can do this.</p>
            ) : its.keySet || its.keyField === null ? (
              <Choices
                key={`${id} ${provider}`}
                ability={ability}
                provider={provider}
                onChoose={async (model) => {
                  await change({ abilities: { [id]: { model } } });
                  setChosen(undefined);
                  setStep("ability");
                }}
              />
            ) : (
              <div className="tray-pad">
                <p className="form-note role-key">{its.name} has no key yet. With one, its models are here to choose from.</p>
                <KeyForm provider={its} busy={busy} onSave={(key) => void run(() => change({ provider: { id: its.id, ...key } }))} />
                <Problem>{problem}</Problem>
              </div>
            )}
          </>
        ) : (
          <>
            <button type="button" className="choice model-now" onClick={() => setStep("models")}>
              <span className="choice-text">
                <span className="choice-name">{bareModel(ability.model)}</span>
                <span className="choice-about">{ability.problem ?? `from ${nameOf(own ?? "")}`}</span>
              </span>
              <span className="model-change">Change</span>
              <Icon name="forward" />
            </button>
            {id === "speech" ? <Voice ability={ability} onVoice={(voice) => void save({ voice })} /> : null}
            {ability.ask === undefined ? null : (
              <Line label="Ask me before each" about="These are paid for by the piece.">
                <Switch on={ability.ask} label="Ask me before each" onChange={(ask) => void save({ ask })} />
              </Line>
            )}
            <Problem>{problem}</Problem>
            <div className="tray-actions">
              <button
                type="button"
                className="button danger"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await change({ abilities: { [id]: null } });
                    tray.close();
                  })
                }
              >
                Do without it
              </button>
            </div>
          </>
        )}
      </Tray>
    </Group>
  );
}
