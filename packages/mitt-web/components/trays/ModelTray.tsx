"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ModelChoice } from "@/lib/choices";
import { CHATGPT_USAGE, THINKING_LABEL, isOnChatGpt, modelNamed, priceText, shortTokens, useModelLists, windowShare } from "@/lib/models";
import { useDirection } from "@/lib/motion";
import type { ModelInfo, Thinking } from "@/lib/types";
import { Segmented } from "../motion";
import { ChatGptLogo, Icon } from "../ui/Icon";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";

/** The row that stands for "no choice of its own": the session follows the person's default. */
const FOLLOW = "default";
const STEPS = ["now", "models"] as const;
type Step = (typeof STEPS)[number];

function matches(model: ModelInfo, words: ReadonlyArray<string>, provider: string): boolean {
  const text = `${model.id} ${model.name ?? ""} ${provider} ${model.contextWindow ? shortTokens(model.contextWindow) : ""} ${model.thinking ? "thinks thinking" : ""} ${model.images ? "images vision" : ""}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

const priceSource = (model: ModelInfo) =>
  `Dollars per million tokens${model.pricingSource === "openrouter" ? ", OpenRouter's list price for the same model" : model.pricingSource === "config" ? ", from your config" : ""}`;

/** A model's window as a gauge (log scale, so 200k and 1M read apart), its output limit and its price. */
export function ModelFacts({ model }: { model: ModelInfo }) {
  return (
    <span className="model-facts">
      {model.contextWindow ? (
        <span className="model-window" title={`${model.contextWindow.toLocaleString()} tokens of context`}>
          <span className="model-gauge" aria-hidden>
            <span style={{ width: `${windowShare(model.contextWindow) * 100}%` }} />
          </span>
          {shortTokens(model.contextWindow)}
        </span>
      ) : (
        <span className="model-window" title="The provider doesn't say how much context it takes">
          window ?
        </span>
      )}
      {model.maxOutput ? <span title="Most tokens it writes in one reply">{shortTokens(model.maxOutput)} out</span> : null}
      {model.pricing ? <span title={priceSource(model)}>{priceText(model.pricing)}</span> : null}
    </span>
  );
}

/** Every model the config's providers list, to search and choose from. */
export function ModelList({
  current,
  fallback,
  following = false,
  from,
  onChoose,
}: {
  /** `provider/model` in use now. */
  current: string | undefined;
  /** Offers "Your default" first, naming it. */
  fallback?: string | undefined;
  /** The default is what's in use. */
  following?: boolean;
  /** The provider whose models are shown first, instead of everyone's. */
  from?: string | undefined;
  /** `null` follows the default. */
  onChoose: (model: string | null) => Promise<void>;
}) {
  const { lists, error, refreshing, refresh } = useModelLists(true);
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState(from);
  const [active, setActive] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const list = useRef<HTMLUListElement>(null);

  const groups = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (lists ?? [])
      .filter(({ provider }) => !only || provider === only)
      .map((group) => ({ ...group, models: group.models.filter((model) => matches(model, words, group.name)) }))
      .filter((group) => group.models.length || (!words.length && group.problem));
  }, [lists, query, only]);
  const follows = fallback !== undefined && !query && !only;
  const rows = useMemo(() => [...(follows ? [FOLLOW] : []), ...groups.flatMap((group) => group.models.map((model) => model.id))], [groups, follows]);

  // The highlight starts on the model in use, and stays on a row the search keeps.
  useEffect(() => {
    setActive((was) => (was && rows.includes(was) ? was : following && follows ? FOLLOW : current && rows.includes(current) ? current : rows[0]));
  }, [rows, current, following, follows]);
  useEffect(() => {
    list.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = async (id: string) => {
    setBusy(true);
    setFailure(undefined);
    try {
      await onChoose(id === FOLLOW ? null : id);
    } catch (problem) {
      setFailure(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const at = active ? rows.indexOf(active) : -1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(rows[event.key === "ArrowDown" ? Math.min(rows.length - 1, at + 1) : Math.max(0, at - 1)]);
    } else if (event.key === "Enter" && active && !busy) {
      event.preventDefault();
      void choose(active);
    }
  };
  const row = (id: string, name: string, inUse: boolean, model?: ModelInfo, about?: string) => (
    <li key={id}>
      <button
        type="button"
        className="choice model"
        role="option"
        aria-selected={id === active}
        aria-current={inUse ? "true" : undefined}
        data-active={id === active ? "" : undefined}
        disabled={busy}
        onMouseMove={() => id !== active && setActive(id)}
        onClick={() => void choose(id)}
      >
        <span className="choice-text">
          <span className="choice-name">
            {name}
            {model?.thinking ? <span className="tag">thinks</span> : null}
            {model?.images ? <span className="tag">sees images</span> : null}
          </span>
          {model ? <ModelFacts model={model} /> : <span className="choice-about">{about}</span>}
        </span>
        {inUse ? (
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
          <input
            data-autofocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Find a model: sonnet, 1M, thinks…"
            aria-label="Find a model"
            aria-controls="model-list"
            spellCheck={false}
          />
        </label>
        <button type="button" className="icon-button" data-busy={refreshing ? "" : undefined} disabled={refreshing} onClick={refresh} aria-label="Read the providers' lists again" title="Read the providers' lists again">
          <Icon name="refresh" />
        </button>
      </div>
      {lists && lists.length > 1 ? (
        <div className="model-from" role="group" aria-label="Whose models">
          {[{ provider: undefined, name: "All" }, ...lists].map(({ provider, name }) => (
            <button key={name} type="button" className="chip" aria-pressed={provider === only} onClick={() => setOnly(provider)}>
              {name}
            </button>
          ))}
        </div>
      ) : null}
      {failure ? (
        <p className="problem" role="alert">
          {failure}
        </p>
      ) : null}
      {!lists && !error ? <p className="tray-text">Reading the providers&apos; lists…</p> : null}
      {error ? <p className="problem">Couldn&apos;t read the lists: {error}</p> : null}
      <ul className="model-list" id="model-list" role="listbox" aria-label="Models" ref={list}>
        {follows ? row(FOLLOW, "Your default", following, undefined, modelNamed(fallback, lists)) : null}
        {groups.map((group) => (
          <li key={group.provider} role="presentation">
            {only ? null : <div className="palette-group">{group.name}</div>}
            {group.problem && !group.models.length ? <p className="tray-text">{group.problem}</p> : null}
            <ul role="presentation">{group.models.map((model) => row(model.id, model.name ?? model.model, !following && model.id === current, model))}</ul>
          </li>
        ))}
      </ul>
      {lists && rows.length === 0 && query ? <p className="tray-text">No model matches “{query}”.</p> : null}
    </>
  );
}

/** How hard a model thinks before it answers, among the levels it takes. */
export function ThinkingChoice({ levels, value, onChange }: { levels: ReadonlyArray<Thinking>; value: Thinking; onChange: (level: Thinking) => void }) {
  const segments = useMemo(() => levels.map((level) => ({ value: level, label: THINKING_LABEL[level] })), [levels]);
  return <Segmented segments={segments} value={value} onChange={onChange} label="Thinking" />;
}

/** What the session runs on, and how hard it thinks; the list of models is a step in. */
export function ModelTray({
  tray,
  choice,
  fallback,
  own,
  onSettings,
}: {
  tray: TrayState;
  choice: ModelChoice;
  /** The person's default, `provider/model`. */
  fallback: string | undefined;
  /** It chooses for a session that is there, not for the next one. */
  own: boolean;
  onSettings: () => void;
}) {
  const [step, setStep] = useState<Step>("now");
  const direction = useDirection(step, STEPS);
  const [failure, setFailure] = useState<string>();
  useAsItOpens(tray, () => {
    setStep(choice.model ? "now" : "models");
    setFailure(undefined);
  });
  const { lists } = useModelLists(tray.open);
  const model = choice.info?.info ?? lists?.flatMap((group) => group.models).find((item) => item.id === choice.model);
  const provider = choice.model?.slice(0, choice.model.indexOf("/"));
  const levels = choice.info?.levels ?? model?.levels ?? ["auto"];

  return (
    <Tray
      tray={tray}
      title={step === "models" ? "Choose a model" : own ? "This session's model" : "The new session's model"}
      step={step}
      direction={direction}
      width={step === "models" ? 440 : 400}
      {...(step === "models" && choice.model ? { onBack: () => setStep("now") } : {})}
    >
      {step === "models" ? (
        <ModelList
          current={choice.model}
          fallback={fallback}
          following={choice.following}
          onChoose={async (next) => {
            await choice.choose(next);
            setStep("now");
          }}
        />
      ) : (
        <>
          <button type="button" className="choice model-now" onClick={() => setStep("models")}>
            <span className="choice-text">
              <span className="choice-name">{model?.name ?? choice.name ?? "No model"}</span>
              {model ? <ModelFacts model={model} /> : <span className="choice-about">{choice.problem ?? provider}</span>}
            </span>
            <span className="model-change">Change</span>
            <Icon name="forward" />
          </button>
          <div className="tray-row">
            <span className="tray-label" title="How much it reasons before it answers. Auto leaves it to the provider.">
              Thinking
            </span>
            {levels.length > 1 ? (
              <ThinkingChoice
                levels={levels}
                value={choice.thinking}
                onChange={(level) => {
                  setFailure(undefined);
                  choice.think(level).catch((problem: unknown) => setFailure(problem instanceof Error ? problem.message : String(problem)));
                }}
              />
            ) : (
              <span className="tray-note">This model takes no level.</span>
            )}
          </div>
          {failure ? (
            <p className="problem" role="alert">
              {failure}
            </p>
          ) : null}
          {isOnChatGpt(choice.model) ? (
            <p className="on-plan">
              <ChatGptLogo />
              <span>Using ChatGPT plan</span>
              <a className="link" href={CHATGPT_USAGE} target="_blank" rel="noreferrer">
                Manage usage
              </a>
            </p>
          ) : null}
          <p className="tray-text tray-foot">
            {choice.following ? "This is your default. " : "Chosen here only. "}
            <button type="button" className="link" onClick={onSettings}>
              Defaults and keys
            </button>
          </p>
        </>
      )}
    </Tray>
  );
}
