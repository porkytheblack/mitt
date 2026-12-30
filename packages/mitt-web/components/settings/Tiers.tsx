"use client";

import { useState, type FormEvent } from "react";
import { bareModel, priceText } from "@/lib/models";
import { useDirection } from "@/lib/motion";
import { THINKING_LEVELS, type ConfigChange, type ConfigView, type ModelInfo, type TierView } from "@/lib/types";
import { ModelFacts, ModelList, ThinkingChoice } from "../trays/ModelTray";
import { Icon } from "../ui/Icon";
import { Tray, useTray } from "../ui/Tray";
import { Group, Problem, useSaving } from "./parts";

const STEPS = ["name", "tier", "models"] as const;
type Step = (typeof STEPS)[number];

/** The most there can be (mitt/src/project/model-roles.ts). */
const MOST = 8;

/** A name as the config takes it: one short word in small letters. */
const nameFrom = (text: string): string =>
  text.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 24);

const shown = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

/** A tier of the person's own: what it is called. */
function NameTier({ taken, onName }: { taken: ReadonlySet<string>; onName: (name: string) => void }) {
  const [text, setText] = useState("");
  const name = nameFrom(text);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name && !taken.has(name)) onName(name);
  };
  return (
    <form className="form tray-pad" onSubmit={submit} autoComplete="off">
      <label className="field">
        <span>Its name</span>
        <input data-autofocus value={text} maxLength={24} placeholder="long-reads" spellCheck={false} onChange={(event) => setText(event.target.value)} />
      </label>
      <p className="form-note">One short word. You can ask your agent for it by name.</p>
      <Problem>{taken.has(name) ? `There is a tier called ${name}.` : undefined}</Problem>
      <div className="tray-actions">
        <button type="submit" className="button primary" disabled={!name || taken.has(name)}>
          Choose its model
        </button>
      </div>
    </form>
  );
}

/** What work a tier is for, in the person's words. */
function About({ tier, usual, busy, onSave }: { tier: TierView; usual: string | undefined; busy: boolean; onSave: (about: string | null) => void }) {
  const [text, setText] = useState(tier.about);
  const next = text.trim();
  return (
    <form
      className="form tray-pad"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(next && next !== usual ? next : null);
      }}
    >
      <label className="field">
        <span>What work it is for</span>
        <textarea rows={2} maxLength={200} value={text} onChange={(event) => setText(event.target.value)} placeholder={usual ?? "reading long documents and finding what matters in them"} />
      </label>
      {next !== tier.about ? (
        <div className="tray-actions">
          <button type="submit" className="button small primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      ) : null}
    </form>
  );
}

/** The models that the person's agent chooses from when it gives work to a session or a helper, by what the work is worth. */
export function Tiers({ config, known, change }: { config: ConfigView; known: ReadonlyMap<string, ModelInfo>; change: (change: ConfigChange) => Promise<void> }) {
  const { tiers = [], usualTiers = {} } = config;
  const tray = useTray("tier");
  const [name, setName] = useState("");
  const [step, setStep] = useState<Step>("tier");
  const direction = useDirection(step, STEPS);
  const { busy, problem, setProblem, run } = useSaving();
  const from = (model: string) => {
    const id = model.slice(0, model.indexOf("/"));
    return `from ${config.providers.find((provider) => provider.id === id)?.name ?? id}`;
  };
  const names = [...Object.keys(usualTiers), ...tiers.map((tier) => tier.name).filter((one) => !(one in usualTiers))];
  const find = (which: string) => tiers.find((tier) => tier.name === which);
  const tier = find(name);
  const open = (which: string, from: HTMLElement) => {
    setName(which);
    setStep(which ? (find(which) ? "tier" : "models") : "name");
    setProblem(undefined);
    tray.show(from);
  };
  const save = (settings: NonNullable<ConfigChange["tiers"]>[string]) => run(() => change({ tiers: { [name]: settings } }));
  const model = tier && known.get(tier.model);
  return (
    <Group
      title="Tiers"
      about="When your agent starts a session or sends out a helper, it looks at these and their prices, and takes the cheapest that is up to the work."
      action={
        tiers.length < MOST ? (
          <button type="button" className="button small" data-tray="tier" onClick={(event) => open("", event.currentTarget)}>
            <Icon name="plus" />
            Another tier
          </button>
        ) : undefined
      }
    >
      <ul>
        {names.map((one) => {
          const its = find(one);
          const info = its && known.get(its.model);
          return (
            <li key={one} className="set-line role-line" data-set={its ? "" : undefined}>
              <div className="set-text">
                <span className="set-label">{shown(one)}</span>
                <span className="set-note">For {its?.about ?? usualTiers[one]}.</span>
                <Problem>{its?.problem}</Problem>
              </div>
              <button type="button" className={its ? "role-model" : "button small"} data-tray={`tier-${one}`} aria-label={its ? `${shown(one)}: ${bareModel(its.model)}. Change` : `Choose a model for ${one}`} onClick={(event) => open(one, event.currentTarget)}>
                {its ? (
                  <>
                    <span className="role-name">{info?.name ?? bareModel(its.model)}</span>
                    <span className="role-price">{info?.pricing ? priceText(info.pricing) : from(its.model)}</span>
                  </>
                ) : (
                  "Choose a model"
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {tiers.length ? null : <p className="set-empty">With none chosen, all of its work runs on the main model.</p>}
      <Tray
        tray={tray}
        title={step === "name" ? "Another tier" : step === "models" ? `The model for ${name}` : shown(name)}
        step={step}
        direction={direction}
        width={step === "models" ? 440 : 400}
        {...(step === "models" && tier ? { onBack: () => setStep("tier") } : {})}
      >
        {step === "name" ? (
          <NameTier
            taken={new Set(names)}
            onName={(next) => {
              setName(next);
              setStep("models");
            }}
          />
        ) : step === "models" ? (
          <ModelList
            current={tier?.model}
            onChoose={async (next) => {
              if (!next) return;
              await change({ tiers: { [name]: { model: next } } });
              setStep("tier");
            }}
          />
        ) : tier ? (
          <>
            <button type="button" className="choice model-now" onClick={() => setStep("models")}>
              <span className="choice-text">
                <span className="choice-name">{model?.name ?? bareModel(tier.model)}</span>
                {model ? <ModelFacts model={model} /> : <span className="choice-about">{tier.problem ?? from(tier.model)}</span>}
              </span>
              <span className="model-change">Change</span>
              <Icon name="forward" />
            </button>
            <div className="tray-row">
              <span className="tray-label">Thinking</span>
              <ThinkingChoice levels={THINKING_LEVELS} value={tier.thinking ?? config.thinking} onChange={(level) => void save({ thinking: level })} />
            </div>
            {tier.thinking ? (
              <p className="tray-text">
                For this tier only.{" "}
                <button type="button" className="link" onClick={() => void save({ thinking: null })}>
                  Use the same as new sessions
                </button>
              </p>
            ) : null}
            <About key={`${name} ${tier.about}`} tier={tier} usual={usualTiers[name]} busy={busy} onSave={(about) => void save({ about })} />
            <Problem>{problem}</Problem>
            <div className="tray-actions">
              <button
                type="button"
                className="button danger"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await change({ tiers: { [name]: null } });
                    tray.close();
                  })
                }
              >
                Do without it
              </button>
            </div>
          </>
        ) : null}
      </Tray>
    </Group>
  );
}
